import type { Action } from './actions';
import { drawCards, playerName, pushLog, sendToDustrealm, TAPPABLE_ZONES } from './boardOps';
import { isSeated, SEATS } from './leylineStep';
import { otherPlayer } from './match';
import { outOfActions } from './options';
import { clearTurn, endOfTurnAbilities } from './pending';
import { die, release } from './rules/moves';
import { emit } from './rules/events';
import { isLinked } from './rules/lasting';
import { partsOf } from './rules/read';
import { collectTurnTriggers } from './turnTriggers';
import type { GameState, PlayerId } from './types';

// The turn's structure: whose Action it is, how a turn ends and how the next
// one begins. All of it edits the reducer's draft.

type By = Action['player'];

/** Readies every permanent in play and both Nexus Lords. */
export function readyAll(draft: GameState) {
  Object.values(draft.cards).forEach((card) => {
    if (TAPPABLE_ZONES.has(card.zone)) {
      card.exhausted = false;
      card.resonanceLocked = false;
    }
  });
}

/**
 * The Awaken draw: at the start of every turn, the first included, both
 * players draw a card. A player with no cards at all (Goldfish's empty
 * opponent) is skipped; one whose deck has run out is noted in the log, and
 * the loss that follows is left to the players.
 */
export function awakenDraw(draft: GameState, by: By) {
  const drew: string[] = [];
  (Object.keys(draft.players) as PlayerId[]).forEach((p) => {
    if (!Object.values(draft.cards).some((c) => c.owner === p && c.type !== 'Token')) return;
    if (drawCards(draft, p, 1) > 0) drew.push(playerName(draft, p));
    else pushLog(draft, by, `${playerName(draft, p)} has no cards left to draw`);
  });
  if (drew.length) pushLog(draft, by, `${drew.join(' and ')} ${drew.length > 1 ? 'each draw' : 'draws'} a card`);
}

/**
 * Awaken. A permanent with Frost counters loses one instead of readying, and
 * a Nexus Lord with any loses one as well as readying. Something kept from
 * readying this turn stays as it is.
 */
function thaw(draft: GameState) {
  const held = Object.values(draft.cards).filter((c) => TAPPABLE_ZONES.has(c.zone) && c.exhausted && (c.temp?.some((t) => t.staysExhausted) || (partsOf(c).staysDown && isLinked(draft, c.id)))).map((c) => c.id);
  const frosted = Object.values(draft.cards).filter((c) => TAPPABLE_ZONES.has(c.zone) && (c.counters.Frost ?? 0) > 0);
  const asleep = new Set(frosted.filter((c) => c.zone !== 'nexusLord' && c.exhausted).map((c) => c.id));
  readyAll(draft);
  frosted.forEach((c) => {
    if (asleep.has(c.id)) c.exhausted = true;
    if (c.counters.Frost > 1) {
      c.counters.Frost -= 1;
      c.frostBy?.shift();
    } else {
      delete c.counters.Frost;
      delete c.frostBy;
    }
  });
  held.forEach((id) => (draft.cards[id].exhausted = true));
  if (asleep.size) pushLog(draft, null, `${[...asleep].map((id) => draft.cards[id].name).join(', ')} ${asleep.size === 1 ? 'loses' : 'each lose'} a Frost counter instead of readying`);
}

/** After the start-of-turn draw: the Leyline step (leylineStep.ts). Every
 * seated player takes part, Leyline in hand or not — skipping the ones
 * without would tell the other player what isn't in their hand. */
export function beginLeylineStep(draft: GameState, by: By) {
  const done = SEATS.filter((p) => !isSeated(draft, p));
  if (done.length === SEATS.length) {
    delete draft.leylineStep;
    queueTurnTriggers(draft, by);
    return;
  }
  draft.leylineStep = { done };
  pushLog(draft, by, 'Leyline step — play a Leyline from your hand, or decline');
}

/** A player is done with the Leyline step; once both are, the triggers line up. */
export function finishLeylineStep(draft: GameState, player: PlayerId, by: By) {
  const step = draft.leylineStep;
  if (!step || step.done.includes(player)) return;
  step.done.push(player);
  if (SEATS.every((p) => step.done.includes(p))) {
    delete draft.leylineStep;
    queueTurnTriggers(draft, by);
  }
}

/** The start-of-turn triggers line up, Initiative's first (turnTriggers.ts). */
function queueTurnTriggers(draft: GameState, by: By) {
  const triggers = collectTurnTriggers(draft);
  if (triggers.length === 0) {
    delete draft.turnTriggers;
    return;
  }
  draft.turnTriggers = triggers;
  const names = (p: PlayerId) =>
    triggers
      .filter((t) => t.player === p)
      .map((t) => draft.cards[t.cardId].name)
      .join(', ');
  const first = triggers[0].player;
  const second = otherPlayer(first);
  pushLog(draft, by, `Start-of-turn triggers — ${playerName(draft, first)}: ${names(first)}${names(second) ? `; then ${playerName(draft, second)}: ${names(second)}` : ''}`);
}

/**
 * The Action goes to the other player: passed, or handed over once an Action
 * is done. `id`: what caused it, to name the Concentrate phase it may begin.
 */
export function passAction(draft: GameState, by: By, id: string) {
  const passer = draft.actionHolder;
  const to = otherPlayer(passer);
  delete draft.acted;
  const use = draft.turnUse?.[passer];
  if (use) {
    // Resonance left over stays until the turn ends (Comprehensive Rules 7.2).
    if (draft.scripted) delete use.channeled;
    delete use.focusRun;
    delete use.skipped;
    // "After your next action this turn, take one additional action."
    if (use.extraActions && draft.actedSincePass) {
      use.extraActions -= 1;
      if (!use.extraActions) {
        delete use.extraActions;
        draft.actedSincePass = false;
        pushLog(draft, by, `${playerName(draft, passer)} takes one more Action`);
        return;
      }
    }
  }
  // With nothing left to play, attack with or activate (options.ts),
  // the other player would only pass it straight back: the Action
  // stays here. The first time, that's shown, and this player goes on;
  // after that — or if they had nothing more to do either — the pass
  // ends the Action Phase.
  const empty = !isSeated(draft, to); // Goldfish's opponent
  if (!draft.concentrate && !draft.scripted && (empty || outOfActions(draft, to))) {
    const acted = !!draft.actedSincePass;
    const shown = empty || !!draft.noActions?.includes(to);
    draft.actedSincePass = false;
    delete draft.passedOut;
    if (!shown) (draft.noActions ??= []).push(to);
    if (acted && !empty) {
      // Handing over after an Action is never a pass: this player goes on.
      if (!shown) {
        ((draft.turnUse ??= {})[to] ??= {}).skipped = true;
        pushLog(draft, by, `${playerName(draft, to)} has no actions left this turn — ${playerName(draft, passer)} keeps the Action`);
      }
      if (!outOfActions(draft, passer)) return;
    }
    beginConcentrate(draft, passer, id);
    pushLog(
      draft,
      by,
      `${playerName(draft, passer)} passes${empty ? '' : `, and ${playerName(draft, to)} has no actions left`} — Concentrate: exhaust a Concentrate Leyline to gain 1 Focus`,
    );
    return;
  }
  draft.actionHolder = to;
  if (draft.concentrate) {
    pushLog(draft, by, `${playerName(draft, to)} now has the Action`);
    return;
  }
  const acted = !!draft.actedSincePass;
  draft.actedSincePass = false;
  // Both players passing in a row without acting ends the Action
  // Phase (concentrate.ts). passedOut is the other player's empty pass,
  // still standing: anything done since would have cleared it.
  if (!acted && draft.passedOut && draft.passedOut !== passer) {
    beginConcentrate(draft, passer, id);
    pushLog(draft, by, `${playerName(draft, passer)} passes too — Concentrate: exhaust a Concentrate Leyline to gain 1 Focus`);
    return;
  }
  // An empty pass doesn't lock its player out: if the other player
  // acts, the Action comes back to them as usual.
  if (!acted) {
    draft.passedOut = passer;
    pushLog(draft, by, `${playerName(draft, passer)} passes — if ${playerName(draft, to)} passes too without acting, Concentrate begins`);
  } else {
    delete draft.passedOut;
    pushLog(draft, by, `${playerName(draft, to)} now has the Action`);
  }
}

function beginConcentrate(draft: GameState, resume: PlayerId, id: string) {
  draft.concentrate = { id, resume, tapped: [] };
}

/** The turn is over: what happens at its end, before the next one begins. */
export function endTurn(draft: GameState, by: By, id: string) {
  if (draft.scripted) {
    nextTurn(draft, by, id);
    return;
  }
  draft.ending = { by, id };
  emit(draft, { e: 'turnEnd' });
  endOfTurnAbilities(draft, id);
  Object.values(draft.cards)
    .filter((c) => c.zone === 'field' && c.temp?.some((t) => t.doomed))
    .forEach((c) => die(draft, c, 'is sacrificed'));
}

/** The Initiative player acts first — unless no one sits there (Practice): then whoever does. */
export const firstToAct = (state: GameState): PlayerId => (isSeated(state, state.initiative) ? state.initiative : otherPlayer(state.initiative));

/** The next turn begins (Awaken): everything readies, both players draw, then the Leyline step. */
export function nextTurn(draft: GameState, by: By, id: string) {
  clearTurn(draft, id);
  release(draft, (held) => held !== 'turn' && !!draft.cards[held] && (draft.cards[held].zone === 'field' || draft.cards[held].zone === 'leylineRow'));
  draft.turn += 1;
  draft.initiative = otherPlayer(draft.initiative);
  draft.actionHolder = firstToAct(draft);
  // A new turn leaves Concentrate and starts passing over.
  delete draft.concentrate;
  delete draft.passedOut;
  delete draft.leylineStep;
  delete draft.leylinePlayed;
  delete draft.noActions;
  delete draft.turnUse;
  delete draft.ending;
  delete draft.acted;
  delete draft.combat;
  delete draft.blows;
  delete draft.resolved;
  draft.actedSincePass = false;
  // Awaken: every card readies — a Frosted one loses a Frost counter
  // instead — then both players draw.
  thaw(draft);
  // Targeting/blocking arrows are a turn-scoped bookkeeping aid — clear
  // the board of them at the start of each new turn rather than letting
  // stale ones from last turn's combat carry over.
  draft.arrows = {};
  // Last turn's Chants have resolved — clear the stack into each
  // one's owner's Dustrealm, bottom of the stack first so the last
  // one cast ends up on top.
  const chants = Object.values(draft.cards)
    .filter((c) => c.zone === 'chants')
    .sort((a, b) => a.zoneIndex - b.zoneIndex);
  // (A token on the stack just ceases to exist.)
  const kept = chants.filter((c) => sendToDustrealm(draft, c)).length;
  if (kept > 0) {
    pushLog(draft, by, `${kept} Chant${kept === 1 ? '' : 's'} from the stack ${kept === 1 ? 'goes' : 'go'} to the Dustrealm`);
  }
  pushLog(draft, by, `Turn ${draft.turn} begins — ${playerName(draft, draft.initiative)} has Initiative, all permanents ready`);
  awakenDraw(draft, by);
  // Then the Leyline step, and after it the start-of-turn triggers.
  delete draft.turnTriggers;
  beginLeylineStep(draft, by);
}
