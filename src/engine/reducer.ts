import { produce } from 'immer';
import { reportError } from '../report';
import { validAction } from './valid';
import type { Action } from './actions';
import type { CardInstance, GameState, HandReveal, TurnUse, PlayerId } from './types';
import { TAPPABLE_ZONES, banishedTokens, cardsInZone, drawCards, nextSharedZoneIndex, nextZoneIndex, payFor, playerName, pushLog, sendToDustrealm, setApplying, topZoneIndex, tallyOf } from './boardOps';
import { seededShuffle, rollDie } from './rng';
import { arrivesReady, isAscended } from './keywords';
import { canConcentrate, quietAction } from './concentrate';
import { isLeylineCard, isSeated } from './leylineStep';
import { channelOf, outOfActions } from './options';
import { applyPending, doer, settle, startOfTurn } from './pending';
import { awakenDraw, beginLeylineStep, endTurn, finishLeylineStep, passAction, readyAll, firstToAct } from './turn';
import { gameDecided, hasSubmitted, isResplitOf, matchWinner, otherPlayer, sideboarding, winsOf } from './match';

/** Is any player still choosing their opening hand? */
export function mulliganPending(state: GameState): boolean {
  return Object.values(state.players).some((pl) => pl.mulligan === 'pending');
}

/** Once the last opening hand is settled, turn 1's Awaken draw and Leyline step. */
function afterMulligan(draft: GameState, by: Action['player']) {
  if (mulliganPending(draft)) return;
  awakenDraw(draft, by);
  beginLeylineStep(draft, by);
}

export function reduce(state: GameState, action: Action): GameState {
  setApplying(action);
  try {
    const next = noteActionsLeft(
      state,
      action,
      settle(state, noteUse(state, action, pruneAttachments(pruneTurnTriggers(pruneHandReveal(produceFor(state, action))))), doer(state, action), action, action.id),
    );
    if (next === state || quietAction(state, action)) return next;
    // Online, a pass is empty unless its player did something while they
    // held the Action — the other player resolving what they just did, or
    // answering it, doesn't count. Goldfish has one player doing everything.
    const counts = state.mode === 'goldfish' || action.player === state.actionHolder;
    if (next.actedSincePass || !counts) return next;
    return produce(next, (draft) => {
      // Doing anything between passes keeps the next pass from being empty,
      // and answers the other player's empty pass: they get the Action
      // back, to respond, the next time it's passed.
      draft.actedSincePass = true;
      delete draft.passedOut;
    });
  } finally {
    setApplying(null);
  }
}

/**
 * Keeps GameState.turnUse: what each player has used up this turn, read off
 * what they do on the board (options.ts decides from it whether they have
 * anything left). What goes into paying for a card is payFor's.
 */
function noteUse(state: GameState, action: Action, next: GameState): GameState {
  if (next === state || state.concentrate || next.concentrate) return next;
  const mine = (p: PlayerId) => state.mode === 'goldfish' || (action.player === p && state.actionHolder === p);
  const edit = (p: PlayerId, change: (use: TurnUse) => void) =>
    produce(next, (draft) => {
      change(((draft.turnUse ??= {})[p] ??= {}));
    });
  switch (action.type) {
    case 'TAP_CARD': {
      const card = state.cards[action.cardId];
      if (!card || card.exhausted === action.exhausted) return next;
      const channeled = channelOf(state, card);
      const use = next.turnUse?.[card.owner];
      if (action.exhausted) {
        if (channeled) return edit(card.owner, (u) => void (u.channeled = (u.channeled ?? 0) + channeled));
      } else if (channeled && use?.channeled) {
        return edit(card.owner, (u) => void (u.channeled = Math.max(0, u.channeled! - channeled)));
      }
      return next;
    }
    case 'ADJUST_PLAYER_COUNTER':
    case 'SET_PLAYER_COUNTER': {
      const p = action.targetPlayer;
      const delta = next.players[p][action.counter] - state.players[p][action.counter];
      if (action.counter === 'health' && delta > 0) return edit(p, (u) => void (u.healed = (u.healed ?? 0) + delta));
      if (action.counter !== 'focus' || !mine(p)) return next;
      if (delta < 0) {
        return edit(p, (u) => {
          u.focus = (u.focus ?? 0) - delta;
          u.focusRun = (u.focusRun ?? 0) - delta;
        });
      }
      // Straight back up: a click too many, not Focus gained.
      const back = Math.min(delta, next.turnUse?.[p]?.focusRun ?? 0);
      if (!back) return next;
      return edit(p, (u) => {
        u.focus = Math.max(0, (u.focus ?? 0) - back);
        u.focusRun = u.focusRun! - back;
      });
    }
    case 'CHAT':
      return next;
    default:
      // Anything else they do ends the run of clicks.
      return next.turnUse?.[action.player]?.focusRun ? edit(action.player, (u) => void delete u.focusRun) : next;
  }
}

/**
 * Keeps GameState.noActions. A player is first called out of actions by a
 * pass — their own, with nothing left, or one that would only have handed
 * them the Action for nothing (PASS_ACTION) — never in the middle of things,
 * so it gives away no more about their hand than passing back would. Once
 * they have something to do again (a card drawn, a creature readied, Focus
 * gained), they're off the list.
 */
function noteActionsLeft(state: GameState, action: Action, next: GameState): GameState {
  if (next === state || next.concentrate || next.leylineStep) return next;
  if (action.type === 'PASS_ACTION') {
    const passer = state.actionHolder;
    if (next.actionHolder === passer || next.noActions?.includes(passer) || !isSeated(next, passer) || !outOfActions(next, passer)) return next;
    return produce(next, (draft) => {
      (draft.noActions ??= []).push(passer);
      pushLog(draft, action.player, `${playerName(draft, passer)} has no actions left this turn`);
    });
  }
  if (!next.noActions?.length) return next;
  const kept = next.noActions.filter((p) => outOfActions(next, p));
  if (kept.length === next.noActions.length) return next;
  return produce(next, (draft) => {
    if (kept.length) draft.noActions = kept;
    else delete draft.noActions;
  });
}

/**
 * The cards of a hand reveal that are still revealed: still in the
 * revealer's hand and still shown to the other player. One that left the
 * hand (played, discarded, put on the deck…) lost its reveal on the way out
 * and stays hidden even if it comes back.
 */
export function liveRevealIds(reveal: HandReveal, cards: GameState['cards']): string[] {
  return reveal.cardIds.filter((id) => {
    const c = cards[id];
    return !!c && c.owner === reveal.from && c.zone === 'hand' && c.revealedTo.includes(reveal.to);
  });
}

/** A queued start-of-turn trigger whose card no longer exists (a token that
 * died or was banished) can't be shown or clicked, so it leaves the queue —
 * otherwise it would hold up the Action Phase for good. */
function pruneTurnTriggers(state: GameState): GameState {
  const queue = state.turnTriggers;
  if (!queue?.length || queue.every((t) => state.cards[t.cardId])) return state;
  return produce(state, (draft) => {
    const kept = queue.filter((t) => draft.cards[t.cardId]);
    if (kept.length) draft.turnTriggers = kept;
    else delete draft.turnTriggers;
  });
}

/** A card attached to a host that has left play falls off it (staying on the
 * field, for its owner to deal with), and one riding a host that changed
 * sides goes with it — otherwise neither would be drawn anywhere. */
function pruneAttachments(state: GameState): GameState {
  // In a real game what was attached is put right with everything else
  // (rules/checks.ts), and stays its own controller's wherever it goes.
  if (!state.scripted) return state;
  const loose = (c: CardInstance) => {
    const host = c.attachedTo ? state.cards[c.attachedTo] : undefined;
    if (!c.attachedTo) return false;
    return !host || c.zone !== 'field' || (host.zone !== 'field' && host.zone !== 'nexusLord') || host.owner !== c.owner;
  };
  if (!Object.values(state.cards).some(loose)) return state;
  return produce(state, (draft) => {
    Object.values(draft.cards).forEach((c) => {
      if (!loose(c)) return;
      const host = draft.cards[c.attachedTo!];
      if (host && c.zone === 'field' && (host.zone === 'field' || host.zone === 'nexusLord')) c.owner = host.owner;
      else c.attachedTo = undefined;
    });
  });
}

/** After every action: a hand reveal keeps only its live cards, and ends when none are left. */
function pruneHandReveal(state: GameState): GameState {
  const reveal = state.handReveal;
  if (!reveal) return state;
  const ids = liveRevealIds(reveal, state.cards);
  if (ids.length === reveal.cardIds.length) return state;
  return produce(state, (draft) => {
    if (ids.length > 0) draft.handReveal!.cardIds = ids;
    else delete draft.handReveal;
  });
}

function produceFor(state: GameState, action: Action): GameState {
  return produce(state, (draft) => {
    switch (action.type) {
      case 'MOVE_CARD': {
        const card = draft.cards[action.cardId];
        if (!card) return;
        // Tokens don't occupy the dustrealm or banished zone — like paper
        // play, they simply cease to exist instead of sitting there face-up.
        if (card.type === 'Token' && (action.toZone === 'dustrealm' || action.toZone === 'banished')) {
          pushLog(draft, action.player, `${card.name} token disappears`);
          if (action.toZone === 'banished') banishedTokens.add(card.id);
          delete draft.cards[action.cardId];
          break;
        }
        const fromZone = card.zone;
        const fromOwner = card.owner;
        card.zone = action.toZone;
        // A card is face-down purely because it's sitting in a deck (hidden
        // from both players) — every other zone-entering action (DRAW,
        // MILL, MOVE_TO_DECK, CREATE_TOKEN) already sets this to match its
        // destination zone. MOVE_CARD is the general "move to any zone"
        // action (used by dragging a card out of a peek overlay into hand,
        // among other things) and was the one path that left a card that
        // had been face-down in the deck stuck face-down forever once moved
        // anywhere else.
        card.faceDown = action.toZone === 'deck';
        // A revealed hand card is only known while it stays in the hand.
        if (fromZone === 'hand' && action.toZone !== 'hand') card.revealedTo = [];
        if (!TAPPABLE_ZONES.has(action.toZone)) {
          card.exhausted = false;
          card.resonanceLocked = false;
        }
        // Chants is shared — the card keeps its original controller instead of
        // being reassigned to whichever drop-target owner string was parsed.
        card.owner = action.toZone === 'chants' ? card.owner : action.toOwner;
        card.zoneIndex =
          action.toIndex ??
          (action.toZone === 'chants'
            ? nextSharedZoneIndex(draft, action.toZone)
            : action.toZone === 'deck' || action.toZone === 'dustrealm' || action.toZone === 'banished'
              ? topZoneIndex(draft, action.toOwner, action.toZone)
              : nextZoneIndex(draft, action.toOwner, action.toZone));
        if (action.position) card.position = action.position;
        // Moved anywhere, even along the field, it's off whatever it was
        // attached to (attaching is ATTACH_CARD).
        card.attachedTo = undefined;
        if (action.toZone !== 'field') delete card.arrivedTurn;
        else if (fromZone !== 'field' || fromOwner !== card.owner) card.arrivedTurn = draft.turn;
        if (fromZone !== action.toZone) {
          // Creatures enter exhausted by default when summoned to the field
          // from hand — unless they have Rush or Prepared ("This enters ready…").
          if (action.toZone === 'field' && fromZone === 'hand' && card.type !== 'Enchantment' && card.type !== 'Ancient Enchantment' && card.type !== 'Relic') {
            card.exhausted = !arrivesReady(card.rulesText, isAscended(draft, card.owner));
          }
          if (action.toZone === 'leylineRow') {
            // Most Leylines enter ready; some print "This enters the field
            // exhausted." (entersReady: false on the template). Those can't
            // be auto-tapped or counted toward a spell's cost this same
            // turn — resonanceLocked marks that until it becomes ready
            // again (see TAP_CARD/READY_ALL/NEW_TURN below).
            card.exhausted = card.entersReady === false;
            card.resonanceLocked = card.entersReady === false;
          }
        }
        pushLog(draft, action.player, `${playerName(draft, action.player)} moves ${card.name} to ${zoneLabel(action.toZone)}`);
        if (fromZone === 'hand' && (action.toZone === 'field' || action.toZone === 'chants')) {
          payFor(draft, card, action.toZone === 'chants' ? card.owner : action.toOwner, action.player);
        }
        // Playing a Leyline is that player's go in the Leyline step.
        if (fromZone === 'hand' && action.toZone === 'leylineRow' && isLeylineCard(card)) {
          (draft.leylinePlayed ??= {})[fromOwner] ??= card.id;
          finishLeylineStep(draft, fromOwner, action.player);
        } else if (action.toZone === 'hand' && draft.leylinePlayed?.[fromOwner] === card.id) {
          // Taken back into the hand: it's still to play.
          delete draft.leylinePlayed[fromOwner];
        }
        break;
      }
      case 'TAP_CARD': {
        const card = draft.cards[action.cardId];
        if (!card || !TAPPABLE_ZONES.has(card.zone)) return;
        const wasExhausted = card.exhausted;
        card.exhausted = action.exhausted;
        // Readying (by any means) clears the "entered exhausted" lock —
        // once it's genuinely ready again, tapping it back down is real
        // Resonance, not the free entry-tap.
        if (!action.exhausted) card.resonanceLocked = false;
        pushLog(draft, action.player, `${playerName(draft, action.player)} ${action.exhausted ? 'exhausts' : 'readies'} ${card.name}`);
        // In the Concentrate phase, exhausting a Leyline that can Concentrate
        // gives its owner 1 Focus; readying it again takes that Focus back.
        const conc = draft.concentrate;
        if (conc) {
          const owner = draft.players[card.owner];
          const at = conc.tapped.indexOf(card.id);
          if (action.exhausted && !wasExhausted && at < 0 && owner && canConcentrate(draft, card)) {
            conc.tapped.push(card.id);
            owner.focus += 1;
            pushLog(draft, action.player, `${owner.name} Concentrates with ${card.name}: +1 Focus (${owner.focus})`);
          } else if (!action.exhausted && at >= 0) {
            conc.tapped.splice(at, 1);
            if (owner) {
              owner.focus = Math.max(0, owner.focus - 1);
              pushLog(draft, action.player, `${owner.name} takes back the Focus from ${card.name} (${owner.focus})`);
            }
          }
        }
        break;
      }
      case 'FLIP_CARD': {
        const card = draft.cards[action.cardId];
        if (!card) return;
        if (action.faceDown !== undefined) card.faceDown = action.faceDown;
        const wasFlipped = card.isFlipped;
        if (action.isFlipped !== undefined) card.isFlipped = action.isFlipped;
        // A Nexus Lord's back is its ascended side.
        if (card.type === 'NexusLord' && card.isFlipped !== wasFlipped) {
          // Turned over by hand: its Ultimate still waits for the next turn.
          if (card.isFlipped) ((draft.lords ??= {})[card.owner] ??= {}).ascendedTurn = draft.turn;
          if (draft.pending) {
            draft.pending = draft.pending.filter((p) => p.cardId !== card.id || p.ability !== 'front.ascend');
            if (!draft.pending.length) delete draft.pending;
          }
          pushLog(draft, action.player, card.isFlipped ? `${card.name} ascends!` : `${card.name} returns to its unascended side`);
        } else {
          pushLog(draft, action.player, `${playerName(draft, action.player)} flips ${card.name}`);
        }
        break;
      }
      case 'ADJUST_PLAYER_COUNTER': {
        const p = draft.players[action.targetPlayer];
        p[action.counter] = Math.max(0, p[action.counter] + action.delta);
        pushLog(draft, action.player, `${playerName(draft, action.targetPlayer)} ${action.counter} ${action.delta >= 0 ? '+' : ''}${action.delta} (${p[action.counter]})`);
        break;
      }
      case 'SET_PLAYER_COUNTER': {
        const p = draft.players[action.targetPlayer];
        p[action.counter] = Math.max(0, action.value);
        pushLog(draft, action.player, `${playerName(draft, action.targetPlayer)} ${action.counter} set to ${p[action.counter]}`);
        break;
      }
      case 'ADJUST_CARD_COUNTER': {
        const card = draft.cards[action.cardId];
        if (!card) return;
        const cur = card.counters[action.counter] ?? 0;
        const next = cur + action.delta;
        if (next <= 0) delete card.counters[action.counter];
        else card.counters[action.counter] = next;
        pushLog(draft, action.player, `${playerName(draft, action.player)} ${action.delta >= 0 ? 'adds' : 'removes'} ${action.counter} on ${card.name}`);
        break;
      }
      case 'SET_CARD_COUNTER': {
        const card = draft.cards[action.cardId];
        if (!card) return;
        if (action.value <= 0) delete card.counters[action.counter];
        else card.counters[action.counter] = action.value;
        break;
      }
      case 'REVEAL_CARD': {
        const card = draft.cards[action.cardId];
        if (!card) return;
        if (!card.revealedTo.includes(action.toPlayer)) card.revealedTo.push(action.toPlayer);
        pushLog(draft, action.player, `${playerName(draft, action.player)} reveals ${card.name}`);
        break;
      }
      case 'ATTACH_CARD': {
        const card = draft.cards[action.cardId];
        // Dropped on another attachment, it joins that one's host.
        const dropped = draft.cards[action.toCardId];
        const target = dropped?.attachedTo ? draft.cards[dropped.attachedTo] : dropped;
        if (!card || !target || target.id === card.id) return;
        if (target.zone !== 'field' && target.zone !== 'nexusLord') return;
        const fromZone = card.zone;
        if (fromZone === 'hand') card.revealedTo = [];
        card.attachedTo = target.id;
        // On a Nexus Lord it's still a card on its controller's field — the
        // Lord's slot holds only the Lord.
        card.zone = 'field';
        const wearer = draft.scripted ? target.owner : card.owner;
        card.owner = wearer;
        card.faceDown = false;
        if (fromZone !== 'field') card.zoneIndex = nextZoneIndex(draft, wearer, 'field');
        // Whatever was attached to it goes along to the new host.
        Object.values(draft.cards).forEach((c) => {
          if (c.attachedTo === card.id) c.attachedTo = target.id;
        });
        // Cast from the hand straight onto its host, it's paid for like any spell.
        if (fromZone === 'hand') payFor(draft, card, wearer, action.player);
        pushLog(draft, action.player, `${playerName(draft, action.player)} attaches ${card.name} to ${target.name}`);
        break;
      }
      case 'DETACH_CARD': {
        const card = draft.cards[action.cardId];
        if (!card) return;
        card.attachedTo = undefined;
        pushLog(draft, action.player, `${playerName(draft, action.player)} detaches ${card.name}`);
        break;
      }
      case 'DRAW': {
        const n = drawCards(draft, action.targetPlayer, action.count);
        pushLog(draft, action.player, `${playerName(draft, action.targetPlayer)} draws ${n}`);
        break;
      }
      case 'SHUFFLE_DECK': {
        const deck = cardsInZone(draft, action.targetPlayer, 'deck');
        const inDeck = new Set(deck.map((c) => c.id));
        const top = (action.keepTop ?? []).filter((id) => inDeck.has(id));
        const bottom = (action.keepBottom ?? []).filter((id) => inDeck.has(id) && !top.includes(id));
        const kept = new Set([...top, ...bottom]);
        const { result, nextSeed } = seededShuffle(
          deck.filter((c) => !kept.has(c.id)).map((c) => c.id),
          draft.rngState,
        );
        draft.rngState = nextSeed;
        [...top, ...result, ...bottom].forEach((id, i) => {
          draft.cards[id].zoneIndex = i;
          // A shuffled deck keeps no secrets shown.
          if (!kept.has(id)) draft.cards[id].revealedTo = [];
        });
        const keeps = [
          top.length && `${top.length} card${top.length === 1 ? '' : 's'} on top`,
          bottom.length && `${bottom.length} on the bottom`,
        ].filter(Boolean);
        pushLog(
          draft,
          action.player,
          `${playerName(draft, action.targetPlayer)} shuffles their deck${keeps.length ? `, leaving ${keeps.join(' and ')}` : ''}`,
        );
        break;
      }
      case 'MILL': {
        const deck = cardsInZone(draft, action.targetPlayer, 'deck');
        const toMill = deck.slice(0, action.count);
        toMill.forEach((c) => {
          const card = draft.cards[c.id];
          // On top, the last one milled uppermost.
          card.zoneIndex = topZoneIndex(draft, action.targetPlayer, 'dustrealm');
          card.zone = 'dustrealm';
          card.faceDown = false;
          card.exhausted = false;
        });
        pushLog(draft, action.player, `${playerName(draft, action.targetPlayer)} mills ${toMill.length}`);
        break;
      }
      case 'CREATE_TOKEN': {
        // Derived from the action's own id (fixed at dispatch time, part of
        // the log) rather than Date.now() — state is recomputed by replaying
        // the whole log from scratch on every dispatch (see store.ts
        // recompute()), so a reducer that isn't a pure function of
        // (state, action) silently mints a new card id on every replay,
        // orphaning any earlier action that referenced the old one.
        const id = `token_${action.id}`;
        draft.cards[id] = {
          id,
          name: action.name,
          type: action.cardType,
          owner: action.targetPlayer,
          zone: action.zone,
          position: action.position ?? { x: 50, y: 50 },
          zoneIndex: nextZoneIndex(draft, action.targetPlayer, action.zone),
          exhausted: action.zone === 'field' && !action.ready && !arrivesReady(action.rulesText, isAscended(draft, action.targetPlayer)),
          faceDown: false,
          revealedTo: [],
          isFlipped: false,
          counters: {},
          power: action.power,
          toughness: action.toughness,
          affinity: action.affinity,
          imageUrl: action.imageUrl,
          rulesText: action.rulesText,
          ...(action.zone === 'field' ? { arrivedTurn: draft.turn } : {}),
        };
        pushLog(draft, action.player, `${playerName(draft, action.player)} conjures ${action.name}`);
        break;
      }
      case 'SET_TURN': {
        draft.turn = action.turn;
        pushLog(draft, action.player, `Turn set to ${action.turn}`);
        break;
      }
      case 'PASS_ACTION': {
        // Both players pressing Pass at once would otherwise pass it there
        // and straight back. `from` is who held it when this was pressed;
        // if it has already moved on, this press is stale — drop it.
        if (action.from && draft.actionHolder !== action.from) return;
        // The game hasn't begun while an opening hand is still being chosen,
        // and the Action Phase waits for the Leyline step.
        if (mulliganPending(draft) || draft.leylineStep) return;
        // Nor can it move on with an ability still resolving (pending.ts).
        if (draft.pending?.length || draft.combat || draft.ending || draft.turnTriggers?.length) return;
        // Online, only the player who has the Action can pass it.
        if (draft.online && action.player !== draft.actionHolder) return;
        passAction(draft, action.player, action.id);
        break;
      }
      case 'CONCENTRATE_BACK': {
        const c = draft.concentrate;
        if (!c) return;
        // Pressed in an earlier phase, arriving after it ended and a new one began.
        if (action.phase !== undefined && c.id !== undefined && action.phase !== c.id) return;
        // Undo the phase: its Leylines ready again and give back their Focus,
        // and whoever passed into it has the Action again. The other
        // player's pass (passedOut) still stands.
        c.tapped.forEach((id) => {
          const card = draft.cards[id];
          if (!card) return;
          if (card.zone === 'leylineRow') card.exhausted = false;
          const p = draft.players[card.owner];
          if (p) p.focus = Math.max(0, p.focus - 1);
        });
        draft.actionHolder = c.resume;
        delete draft.concentrate;
        draft.actedSincePass = false;
        pushLog(
          draft,
          action.player,
          `${playerName(draft, action.player)} backs up out of Concentrate${c.tapped.length ? ` (${c.tapped.length} Focus returned)` : ''} — ${playerName(draft, c.resume)} has the Action`,
        );
        break;
      }
      case 'STILL_ACTING': {
        if (action.turn !== undefined && action.turn !== draft.turn) return;
        const p = action.player;
        if (!draft.noActions?.includes(p)) return;
        draft.noActions = draft.noActions.filter((x) => x !== p);
        if (!draft.noActions.length) delete draft.noActions;
        const use = ((draft.turnUse ??= {})[p] ??= {});
        // The pass that left them out should have been theirs: if nothing
        // has happened since, they take the Action now.
        const theirs = !!use.skipped && !draft.actedSincePass && !draft.concentrate;
        delete use.skipped;
        use.stillActing = true;
        if (theirs) draft.actionHolder = p;
        pushLog(draft, p, theirs ? `${playerName(draft, p)} can still act — ${playerName(draft, p)} now has the Action` : `${playerName(draft, p)} can still act this turn`);
        break;
      }
      case 'CHAT': {
        pushLog(draft, action.player, action.text, 'chat');
        break;
      }
      case 'SETUP_GAME': {
        pushLog(draft, action.player, `New ${action.mode} game started`);
        break;
      }
      case 'READY_ALL': {
        readyAll(draft);
        Object.values(draft.turnUse ?? {}).forEach((use) => {
          delete use.channeled;
        });
        pushLog(draft, action.player, `All permanents ready`);
        break;
      }
      case 'NEW_TURN': {
        // Same race as PASS_ACTION: two New Turn presses for the same turn
        // advance it once, not twice.
        if (action.fromTurn !== undefined && draft.turn !== action.fromTurn) return;
        // Not while an opening hand is still being chosen: turn 1's draw
        // comes once the last hand is kept (afterMulligan), and an Awaken
        // draw now would put a card in a hand mid-mulligan and then draw again.
        if (mulliganPending(draft) || draft.pending?.length || draft.combat || draft.ending) return;
        // In Concentrate, both players press New Turn: the first press only
        // says that player is done (Goldfish has no one else to wait for).
        const conc = draft.concentrate;
        // Online, outside Concentrate, only the player with the Action ends the turn.
        if (draft.online && !conc && action.player !== draft.actionHolder) return;
        if (conc && draft.mode !== 'goldfish') {
          const ready = conc.ready ?? [];
          if (!ready.includes(action.player)) ready.push(action.player);
          conc.ready = ready;
          if (!(['p1', 'p2'] as const).every((p) => ready.includes(p))) {
            pushLog(draft, action.player, `${playerName(draft, action.player)} is ready for the next turn`);
            return;
          }
        }
        endTurn(draft, action.player, action.id);
        break;
      }
      case 'DECLINE_LEYLINE': {
        if (!draft.leylineStep || draft.leylineStep.done.includes(action.player)) return;
        if (action.turn !== undefined && action.turn !== draft.turn) return;
        pushLog(draft, action.player, `${playerName(draft, action.player)} declines to play a Leyline`);
        finishLeylineStep(draft, action.player, action.player);
        break;
      }
      case 'RESOLVE_TRIGGER': {
        const queue = draft.turnTriggers;
        if (!queue?.length || draft.pending?.length) return;
        // Initiative's go first: only the player now resolving has theirs
        // clicked off (TurnTriggers.tsx lets only that player click, online).
        // A second click on the same one, or one from a turn that's over,
        // does nothing.
        if (action.turn !== undefined && action.turn !== draft.turn) return;
        const i = queue.findIndex((t) => t.cardId === action.cardId);
        if (i < 0 || queue[i].player !== queue[0].player) return;
        if (draft.online && action.player !== queue[0].player) return;
        const [done] = queue.splice(i, 1);
        pushLog(draft, action.player, `${playerName(draft, done.player)} resolves ${draft.cards[done.cardId]?.name ?? 'a trigger'}`);
        startOfTurn(draft, draft.cards[done.cardId], action.id);
        if (queue.length === 0) {
          delete draft.turnTriggers;
          pushLog(draft, action.player, 'Start-of-turn triggers resolved — the Action Phase begins');
        } else if (queue[0].player !== done.player) {
          pushLog(draft, action.player, `${playerName(draft, queue[0].player)} resolves their start-of-turn triggers`);
        }
        break;
      }
      case 'CREATE_ARROW': {
        const id = `arrow_${action.id}`;
        const from = draft.cards[action.fromCardId];
        const to = draft.cards[action.toCardId];
        if (!from || !to) return;
        draft.arrows[id] = { id, fromCardId: action.fromCardId, toCardId: action.toCardId, player: action.player };
        pushLog(draft, action.player, `${playerName(draft, action.player)} points ${from.name} at ${to.name}`);
        break;
      }
      case 'REMOVE_ARROW': {
        const arrow = draft.arrows[action.arrowId];
        if (!arrow) return;
        delete draft.arrows[action.arrowId];
        pushLog(draft, action.player, `${playerName(draft, action.player)} clears an arrow`);
        break;
      }
      case 'MOVE_TO_DECK': {
        const card = draft.cards[action.cardId];
        if (!card) return;
        const owner = card.owner;
        card.zone = 'deck';
        card.faceDown = true;
        card.exhausted = false;
        card.attachedTo = undefined;
        card.revealedTo = [];
        const deck = cardsInZone(draft, owner, 'deck').filter((c) => c.id !== card.id);
        if (action.position === 'top') {
          card.zoneIndex = deck.length === 0 ? 0 : Math.min(...deck.map((c) => c.zoneIndex)) - 1;
        } else if (action.position === 'bottom') {
          card.zoneIndex = deck.length === 0 ? 0 : Math.max(...deck.map((c) => c.zoneIndex)) + 1;
        } else {
          const ids = [...deck.map((c) => c.id), card.id];
          const { result, nextSeed } = seededShuffle(ids, draft.rngState);
          draft.rngState = nextSeed;
          result.forEach((id, i) => {
            draft.cards[id].zoneIndex = i;
          });
        }
        const verb = action.position === 'top' ? 'top of' : action.position === 'bottom' ? 'bottom of' : 'into';
        pushLog(draft, action.player, `${playerName(draft, action.player)} puts ${card.name} on the ${verb} their deck`);
        break;
      }
      case 'PEEK': {
        pushLog(draft, action.player, `${playerName(draft, action.targetPlayer)} looks at the top ${action.count} card${action.count === 1 ? '' : 's'} of their deck`);
        break;
      }
      case 'MULLIGAN': {
        const p = action.player;
        // One mulligan per player per game — a second (a double click, a
        // resend) does nothing.
        if (draft.players[p]?.mulligan !== 'pending') return;
        const ids = action.cardIds.filter((id) => draft.cards[id]?.owner === p && draft.cards[id].zone === 'hand');
        const deck = cardsInZone(draft, p, 'deck');
        let bottom = deck.length === 0 ? -1 : Math.max(...deck.map((c) => c.zoneIndex));
        ids.forEach((id) => {
          const card = draft.cards[id];
          card.zone = 'deck';
          card.faceDown = true;
          card.revealedTo = [];
          card.zoneIndex = ++bottom;
        });
        // That many fresh cards off the top (the returned ones are now underneath).
        const toDraw = cardsInZone(draft, p, 'deck').slice(0, ids.length);
        const handIndexStart = nextZoneIndex(draft, p, 'hand');
        toDraw.forEach((c, i) => {
          const card = draft.cards[c.id];
          card.zone = 'hand';
          card.zoneIndex = handIndexStart + i;
          card.faceDown = false;
        });
        if (draft.players[p]) draft.players[p].mulligan = 'done';
        const n = ids.length;
        pushLog(
          draft,
          p,
          n === 0
            ? `${playerName(draft, p)} keeps their opening hand`
            : `${playerName(draft, p)} mulligans ${n} card${n === 1 ? '' : 's'} to the bottom of their deck and draws ${toDraw.length}`,
        );
        afterMulligan(draft, p);
        break;
      }
      case 'KEEP_HAND': {
        if (draft.players[action.player]?.mulligan !== 'pending') return;
        draft.players[action.player].mulligan = 'done';
        pushLog(draft, action.player, `${playerName(draft, action.player)} keeps their opening hand`);
        afterMulligan(draft, action.player);
        break;
      }
      case 'REVEAL_HAND': {
        const from = action.player;
        const to = from === 'p1' ? 'p2' : 'p1';
        // Not over the other player's reveal while that one's still open —
        // it would close their window without an answer.
        if (draft.handReveal && draft.handReveal.from !== from) return;
        const hand = cardsInZone(draft, from, 'hand');
        hand.forEach((c) => {
          const card = draft.cards[c.id];
          if (!card.revealedTo.includes(to)) card.revealedTo.push(to);
        });
        if (hand.length > 0) draft.handReveal = { id: action.id, from, to, cardIds: hand.map((c) => c.id) };
        pushLog(
          draft,
          from,
          hand.length === 0
            ? `${playerName(draft, from)} reveals an empty hand`
            : `${playerName(draft, from)} reveals their hand (${hand.map((c) => c.name).join(', ')})`,
        );
        break;
      }
      case 'END_REVEAL': {
        const reveal = draft.handReveal;
        if (!reveal || (action.revealId !== undefined && action.revealId !== reveal.id)) return;
        delete draft.handReveal;
        // Only a card that's still one of the revealed ones.
        const card = action.discardCardId && reveal.cardIds.includes(action.discardCardId) ? draft.cards[action.discardCardId] : undefined;
        if (card && card.owner === reveal.from && card.zone === 'hand') {
          const name = card.name;
          sendToDustrealm(draft, card);
          pushLog(
            draft,
            action.player,
            action.player === reveal.from
              ? `${playerName(draft, reveal.from)} discards ${name}`
              : `${playerName(draft, action.player)} has ${playerName(draft, reveal.from)} discard ${name}`,
          );
        } else {
          pushLog(draft, action.player, `${playerName(draft, action.player)} hands back ${playerName(draft, reveal.from)}'s revealed hand`);
        }
        break;
      }
      case 'CONCEAL_HAND': {
        cardsInZone(draft, action.player, 'hand').forEach((c) => {
          draft.cards[c.id].revealedTo = [];
        });
        if (draft.handReveal?.from === action.player) delete draft.handReveal;
        pushLog(draft, action.player, `${playerName(draft, action.player)} hides their hand again`);
        break;
      }
      case 'CHOOSE_INITIATIVE': {
        const m = draft.match;
        // Once per game — a second press (a resend, both seats at once) does nothing.
        if (!m || m.first) return;
        // Online, only the seat that won the roll (or lost the last game)
        // decides. Goldfish has no one in the other seat, so you decide for it.
        if (draft.mode !== 'goldfish' && action.player !== m.chooser) return;
        if (action.first !== 'p1' && action.first !== 'p2') return;
        m.first = action.first;
        draft.initiative = action.first;
        draft.actionHolder = firstToAct(draft);
        const chooser = playerName(draft, m.chooser);
        pushLog(
          draft,
          action.player,
          action.first === m.chooser
            ? `${chooser} takes the Initiative`
            : `${chooser} gives the Initiative to ${playerName(draft, action.first)}`,
        );
        break;
      }
      case 'CONCEDE': {
        const m = draft.match;
        // Only an undecided game can be conceded (two at once: the first counts).
        if (!m || gameDecided(m)) return;
        const winner = otherPlayer(action.player);
        m.winners.push(winner);
        m.conceded = action.player;
        // A player with no deck to board (Goldfish's empty seat) is ready at once.
        m.submitted = {};
        (['p1', 'p2'] as const).forEach((p) => {
          if (m.decks[p] === null) m.submitted![p] = null;
        });
        const score = `${winsOf(m, 'p1')}–${winsOf(m, 'p2')}`;
        pushLog(draft, action.player, `${playerName(draft, action.player)} concedes game ${m.game} — ${playerName(draft, winner)} wins it (${score})`);
        const champion = matchWinner(m);
        if (champion) pushLog(draft, null, `${playerName(draft, champion)} wins the match ${score}`);
        break;
      }
      case 'CLAIM_WIN': {
        const m = draft.match;
        // Only online, where someone can be gone; and not once the match is won.
        if (!m || !draft.online || matchWinner(m)) return;
        const gone = otherPlayer(action.player);
        // The game under way goes to whoever stayed.
        if (!gameDecided(m)) m.winners.push(action.player);
        m.left = gone;
        pushLog(draft, action.player, `${playerName(draft, gone)} left — ${playerName(draft, action.player)} wins the match`);
        break;
      }
      case 'SUBMIT_DECK': {
        const m = draft.match;
        if (!m || !sideboarding(m) || hasSubmitted(m, action.player)) return;
        const original = m.decks[action.player];
        if (!original || !isResplitOf(action.deck, original)) return;
        (m.submitted ??= {})[action.player] = action.deck;
        pushLog(draft, action.player, `${playerName(draft, action.player)} submits their deck for game ${m.game + 1}`);
        break;
      }
      case 'CAST':
      case 'ACTIVATE':
      case 'DECLARE_ATTACKERS':
      case 'DECLARE_BLOCKERS':
      case 'LORD_ABILITY':
      case 'ANSWER_ABILITY':
      case 'TAKE_BACK':
      case 'CHOOSE':
      case 'LEARN':
      case 'SIPHON':
        applyPending(draft, action);
        break;
      case 'ROLL_DICE': {
        // Seeded, not Math.random() — a local roll and a networked roll both
        // go through the same dispatch/reducer path (see engine/store.ts),
        // so this has to be replay-deterministic like shuffles are, or two
        // clients would see different results for the same log entry.
        const { result, nextSeed } = rollDie(action.sides, draft.rngState);
        draft.rngState = nextSeed;
        const use = tallyOf(draft, action.player);
        use.rolled = (use.rolled ?? 0) + 1;
        use.lastRoll = result;
        pushLog(draft, action.player, `${playerName(draft, action.player)} rolls a ${result} (d${action.sides})`);
        break;
      }
      default:
        break;
    }
  });
}

function zoneLabel(zone: string): string {
  switch (zone) {
    case 'leylineRow':
      return 'the Leyline Row';
    case 'dustrealm':
      return 'the Dustrealm';
    case 'banished':
      return 'the Banished Realm';
    case 'nexusLord':
      return 'the Nexus Lord slot';
    case 'chants':
      return 'the Chants stack';
    default:
      return `their ${zone}`;
  }
}

/** Moves already reported as skipped, so a replay doesn't report them again. */
const skipped = new Set<string>();

/**
 * One move, whatever it is. A move that isn't one (valid.ts), or that the
 * rules trip over, is skipped, leaving the board as it was: it's in the game's
 * record for good, so one that threw would break the match for both players
 * and go on breaking it after every refresh. Every client skips the same ones.
 */
function applied(state: GameState, action: Action): GameState {
  let why: unknown;
  try {
    if (validAction(action)) return reduce(state, action);
    why = new Error('Not a move');
  } catch (error) {
    why = error;
  }
  const what = `${String(action?.type)} ${String(action?.id)}`;
  if (!skipped.has(what)) {
    skipped.add(what);
    reportError(`move skipped: ${what.slice(0, 80)}`, why);
  }
  return state;
}

export function reduceLog(initialState: GameState, actions: Action[]): GameState {
  return actions.reduce(applied, initialState);
}
