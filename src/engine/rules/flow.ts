import { produce } from 'immer';
import { cardsInZone, playerName, pushLog } from '../boardOps';
import { other } from '../effects';
import { isSeated } from '../leylineStep';
import { isCreature } from '../creatureTypes';
import { lordStep, resolveLord, settle } from '../pending';
import { nextTurn, passAction } from '../turn';
import type { GameState, Pending, PlayerId } from '../types';
import { hasResponse, mightRespond } from './cast';
import { anySwift, blockersOf, couldAttack, strike } from './combat';
import { needsChecks, putRight } from './checks';
import { emit } from './events';
import { isCardItem, type CardItem } from './legal';
import { advanceItem, beginResolving, drop, isRunning, makeItem } from './run';
import { noteBlow } from './steps';

// What happens next.
//
// After everything a player does, the game carries on by itself until it
// needs someone: the thing on top of the stack resolves once no one wants to
// answer it, what that brings about is put right (checks.ts), triggers go on
// the stack, combat moves through its steps, the Action passes over, the turn
// ends. nextStep says what comes next, or that a player has to decide.

interface Step {
  /** Whose doing it is. */
  by: PlayerId;
  run: (draft: GameState) => void;
}

/** The hand size a turn ends with. */
export const HAND_LIMIT = 6;

export function drive(start: GameState, id: string): GameState {
  let state = start;
  for (let i = 0; i < 600; i += 1) {
    const step = nextStep(state, `${id}.${i}`);
    if (!step) break;
    const before = state;
    state = produce(before, (draft) => void step.run(draft));
    if (state === before) break;
    state = settle(before, state, step.by, null, `${id}.${i}`, 1);
    noteBlow(before, state);
  }
  return state;
}

/** Hasn't begun: a trigger still to make its choices. */
const fresh = (item: Pending) => isCardItem(item) && item.doing.kind === 'triggered' && item.doing.phase === 'announce' && !item.doing.ask && !item.doing.plan.length && !item.doing.chose.length;

function nextStep(state: GameState, id: string): Step | null {
  if (state.scripted) return null;
  const top = state.pending?.[0];
  if (top?.stage === 'choose' && !fresh(top)) {
    if (!isCardItem(top)) return lordStep(state, top);
    return isRunning(top) ? { by: top.player, run: (d) => advanceItem(d, top.id) } : null;
  }

  // Nothing is partway through: the rules put things right, then triggers.
  if (needsChecks(state)) return { by: state.initiative, run: putRight };
  if (state.waiting?.length) return waitingStep(state);
  if (top) {
    if (isCardItem(top) && top.stage === 'choose') return { by: top.player, run: (d) => advanceItem(d, top.id) };
    // No attackers left: there's nothing in this combat to respond to.
    if (isCardItem(top) && top.doing.kind === 'window' && !state.combat?.attacks.length) return { by: top.player, run: (d) => drop(d, top.id) };
    if (top.responding || asks(state, top) || autoLets(state, top)) return null;
    return { by: top.player, run: (d) => letItBe(d, d.pending![0]) };
  }

  if (state.combat) return combatStep(state, id);
  if (state.ending) return endingStep(state, id);
  if (state.acted && !state.concentrate) {
    const p = state.actionHolder;
    if (couldAttack(state, p)) return null;
    return { by: p, run: (d) => passAction(d, p, id) };
  }
  return null;
}

// ---------- Answering ----------

/**
 * A creature being summoned that the other player couldn't answer, as far as
 * the caster can tell (mightRespond: no cards in hand with Resonance to pay,
 * no Intervene on the board) — or who has let everything by this turn, or
 * isn't there (Goldfish). It isn't put to them: it shows on the stack a
 * moment, then the caster's screen lets it resolve (ANSWER_ABILITY 'ok',
 * which the caster may send for it only while this holds).
 */
export function autoLets(state: GameState, item: Pending | undefined): boolean {
  if (!isCardItem(item) || item.stage !== 'answer' || item.responding) return false;
  const d = item.doing;
  if (d.kind !== 'spell' || d.copy) return false;
  const card = state.cards[item.cardId] ?? d.source;
  if (!card || !isCreature(card)) return false;
  const { who } = item;
  return state.mode === 'goldfish' || !isSeated(state, who) || !!state.turnUse?.[who]?.letAll || !mightRespond(state, who);
}

/** Does what's on top need the other player's say before it goes on? */
function asks(state: GameState, item: Pending): boolean {
  const { who } = item;
  if (!isSeated(state, who) || state.turnUse?.[who]?.letAll) return false;
  if (!isCardItem(item)) return true;
  const d = item.doing;
  if (d.kind === 'window') return state.mode === 'goldfish' ? hasResponse(state, who) : who === state.combat?.player ? hasResponse(state, who) : mightRespond(state, who);
  // Damage and the end of the turn leave no room to respond to what they set off.
  if (d.kind === 'triggered') {
    const striking = state.combat && (state.combat.step === 'second' || state.combat.step === 'ending');
    return !striking && touches(state, item);
  }
  return d.kind !== 'note';
}

/** Does this trigger do anything to the other player, or what's theirs? */
function touches(state: GameState, item: CardItem): boolean {
  const { chose, plan } = item.doing;
  if (chose.some((id) => state.cards[id]?.owner === other(item.player))) return true;
  return /"enemy"|"siphon"|"counterSpell"|"creature"\][^}]*"late"/.test(JSON.stringify(plan.filter((e) => e.do !== 'chosen')));
}

/** No one answers it (or everyone has let it by): it goes on. */
export function letItBe(draft: GameState, item: Pending) {
  if (!isCardItem(item)) return resolveLord(draft, item);
  const d = item.doing;
  if (d.kind !== 'window') return beginResolving(item);
  d.passes = (d.passes ?? 0) + 1;
  if (d.passes >= 2) drop(draft, item.id);
  else item.who = other(item.who);
}

// ---------- Combat ----------

/**
 * §5.1, §6.10: what triggered goes on the stack one at a time, from the bottom
 * up — the player without Initiative's first — each making its choices as it
 * goes on, before the next goes on above it (and before anything resolves).
 * A Lord's ability chooses as it resolves, so the next goes straight on above it.
 */
function waitingStep(state: GameState): Step {
  return {
    by: state.initiative,
    run: (d) => {
      while (d.waiting?.length) {
        const w = d.waiting;
        let i = -1;
        for (let k = w.length - 1; k >= 0 && i < 0; k -= 1) if (w[k].player !== d.initiative) i = k;
        if (i < 0) i = w.length - 1;
        const [next] = w.splice(i, 1);
        if (!w.length) delete d.waiting;
        (d.pending ??= []).unshift(next);
        if (!isCardItem(next)) continue;
        if (fresh(next)) advanceItem(d, next.id);
        // Its choices are made before the next goes on.
        if (d.pending?.[0]?.id === next.id && next.stage === 'choose') break;
      }
    },
  };
}

function openWindow(draft: GameState, id: string, text: string) {
  const c = draft.combat!;
  const source = draft.cards[c.attacks[0].cardId];
  const item = makeItem(`${id}.window`, c.player, source, 'window', text, [], { phase: 'waiting' });
  item.stage = 'answer';
  item.who = other(c.player);
  (draft.pending ??= []).unshift(item);
}

function combatStep(state: GameState, id: string): Step | null {
  const c = state.combat!;
  const by = c.player;
  const go = (run: (draft: GameState) => void): Step => ({ by, run });
  const to = (step: typeof c.step) => go((d) => void (d.combat!.step = step));
  if (!c.attacks.length && c.step !== 'ending' && c.step !== 'over') return to('ending');
  switch (c.step) {
    case 'attacked':
      return go((d) => {
        d.combat!.step = 'blocking';
        openWindow(d, id, 'Attackers declared');
      });
    case 'blocking':
      return isSeated(state, other(c.player)) && blockersOf(state).length ? null : to('blocked');
    case 'blocked':
      return go((d) => {
        d.combat!.step = 'first';
        openWindow(d, id, c.attacks.some((a) => a.blockers.length) ? 'Blockers declared' : 'No blockers');
      });
    case 'first':
      return go((d) => {
        if (!anySwift(d, d.combat!) || strike(d, true)) d.combat!.step = 'second';
      });
    case 'second':
      return go((d) => {
        if (strike(d, false)) d.combat!.step = 'ending';
      });
    case 'ending':
      return go((d) => {
        d.combat!.step = 'over';
        emit(d, { e: 'combatEnd', player: c.player });
      });
    case 'over':
      return go((d) => {
        delete d.combat;
        pushLog(d, null, 'Combat is over');
      });
  }
}

// ---------- The end of the turn ----------

function endingStep(state: GameState, id: string): Step {
  const { by } = state.ending!;
  for (const p of [state.initiative, other(state.initiative)]) {
    const over = cardsInZone(state, p, 'hand').length - HAND_LIMIT;
    const lord = Object.values(state.cards).find((c) => c.zone === 'nexusLord' && c.owner === p);
    if (over <= 0 || !lord) continue;
    return {
      by: p,
      run: (d) => {
        pushLog(d, p, `${playerName(d, p)} has ${over} card${over === 1 ? '' : 's'} too many: hands are ${HAND_LIMIT} at the end of the turn`);
        const item = makeItem(`${id}.limit`, p, d.cards[lord.id], 'note', `Hand limit: ${HAND_LIMIT} cards`, [{ do: 'discard', n: over, who: 'you' }], { phase: 'resolve' });
        (d.pending ??= []).unshift(item);
      },
    };
  }
  return { by, run: (d) => nextTurn(d, by, state.ending!.id) };
}
