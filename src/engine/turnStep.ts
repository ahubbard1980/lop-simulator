import type { GameState, PlayerId } from './types';
import { mulliganPending } from './reducer';
import { isCardItem } from './rules/legal';
import { anySwift } from './rules/combat';

// Where the turn is, for the turn track (TurnTrack.tsx): which phase, which
// step of it, and who the game is waiting on. Read straight from the state,
// so it can't drift from what the game is actually doing.

export type Phase = 'begin' | 'action' | 'combat' | 'concentrate';

/** `rule` is what players can do in it, shown under the track while it's on. */
export const PHASES: { id: Phase; name: string; steps: { id: string; name: string }[]; rule: string }[] = [
  {
    id: 'begin',
    name: 'Beginning',
    steps: [
      { id: 'ready', name: 'Ready' },
      { id: 'draw', name: 'Draw' },
      { id: 'leyline', name: 'Leyline' },
      { id: 'triggers', name: 'Triggers' },
    ],
    rule: 'Your cards ready and you draw. Each player may play one Leyline.',
  },
  {
    id: 'action',
    name: 'Action',
    steps: [
      { id: 'actions', name: 'Actions' },
      { id: 'declare', name: 'Declare combat' },
    ],
    rule: 'Take turns: cast a card, use an ability or attack. You can attack once a turn, as your Action or right after one.',
  },
  {
    id: 'combat',
    name: 'Combat',
    steps: [
      { id: 'attackers', name: 'Attackers' },
      { id: 'blockers', name: 'Blockers' },
      { id: 'swift', name: 'Swiftstrike' },
      { id: 'damage', name: 'Damage' },
    ],
    rule: 'Attackers are chosen, then blockers. Attackers no one blocks hit the player.',
  },
  {
    id: 'concentrate',
    name: 'Concentrate',
    steps: [
      { id: 'leyline', name: 'Leyline' },
      { id: 'concentrate', name: 'Concentrate' },
    ],
    rule: 'Only Leylines with Concentrate on them can be used: exhaust a ready one for 1 Focus. Not on a turn you used an Edict or Ultimate.',
  },
];

export interface TurnStep {
  phase: Phase;
  step: string;
  /** Who the game is waiting on (none: it's carrying on by itself). */
  who: PlayerId[];
  /** What's happening, for the viewer. */
  text: string;
  /** Waiting on a response. */
  response?: boolean;
  /** Steps of this phase that don't happen this time (no Swiftstrike). */
  skip?: string[];
}

const other = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

/** Where the turn is now, worded for `viewer`. Null before the opening hands are kept. */
export function turnStep(state: GameState, viewer: PlayerId, choosingAttackers = false): TurnStep | null {
  if (mulliganPending(state)) return null;
  const name = (p: PlayerId) => (p === viewer ? 'You' : (state.players[p]?.name ?? 'Opponent'));
  const top = state.pending?.[0];
  const answering = top?.stage === 'answer' ? top.who : null;

  if (state.leylineStep) {
    const choosing = (['p1', 'p2'] as const).filter((p) => !state.leylineStep!.done.includes(p));
    const text = choosing.length > 1 ? 'Each player may play a Leyline' : choosing[0] === viewer ? 'Play a Leyline, or decline' : `${name(choosing[0])} is choosing a Leyline`;
    return { phase: 'begin', step: 'leyline', who: choosing, text };
  }

  // Start-of-turn triggers: the tray, and a question one of them is asking.
  const trayAsk = top?.fromTray ? top.who : null;
  if (state.turnTriggers?.length || trayAsk) {
    const p = trayAsk ?? state.turnTriggers![0].player;
    return { phase: 'begin', step: 'triggers', who: [p], text: p === viewer ? 'Resolve your start-of-turn triggers' : `${name(p)} is resolving start-of-turn triggers` };
  }

  const combat = state.combat;
  if (combat && combat.step !== 'over') {
    // The same steps, at the same moments, as the combat bar's own track (CombatBar.tsx).
    const defender = other(combat.player);
    const window = !!state.pending?.some((p) => isCardItem(p) && p.doing.kind === 'window');
    const swift = combat.step === 'second' ? combat.struck.length > 0 : anySwift(state, combat);
    const skip = swift ? [] : ['swift'];
    const step =
      combat.step === 'attacked' || (combat.step === 'blocking' && window)
        ? 'attackers'
        : combat.step === 'blocking' || combat.step === 'blocked' || (combat.step === 'first' && window)
          ? 'blockers'
          : combat.step === 'first' && swift
            ? 'swift'
            : 'damage';
    const base = { phase: 'combat' as const, step, skip };
    if (answering) return { ...base, who: [answering], response: true, text: answering === viewer ? 'Response — you may respond' : `Response — ${name(answering)} may respond` };
    if (step === 'attackers') return { ...base, who: [], text: 'Attackers declared' };
    if (combat.step === 'blocking') return { ...base, who: [defender], text: defender === viewer ? 'Declare your blockers' : `${name(defender)} is choosing blockers` };
    if (step === 'blockers') return { ...base, who: [], text: 'Blockers declared' };
    return { ...base, who: [], text: combat.step === 'ending' ? 'Combat ends' : step === 'swift' ? 'Swiftstrike damage is dealt' : 'Combat damage is dealt' };
  }

  if (state.concentrate) {
    const ready = state.concentrate.ready ?? [];
    const waiting = (['p1', 'p2'] as const).filter((p) => !ready.includes(p));
    const late = waiting.filter((p) => !state.leylinePlayed?.[p]);
    if (late.includes(viewer)) return { phase: 'concentrate', step: 'leyline', who: [viewer], text: 'You may still play this turn’s Leyline' };
    const text = waiting.includes(viewer) ? 'Exhaust Leylines for Focus, then New Turn' : `Waiting for ${name(waiting[0] ?? other(viewer))} to finish`;
    return { phase: 'concentrate', step: 'concentrate', who: waiting, text };
  }

  if (state.ending) return { phase: 'concentrate', step: 'concentrate', who: [], text: 'The turn is ending' };

  // Something on the stack waiting for an answer, outside combat.
  if (answering) return { phase: 'action', step: 'actions', who: [answering], response: true, text: answering === viewer ? 'Response — you may respond' : `Response — ${name(answering)} may respond` };
  if (top) return { phase: 'action', step: 'actions', who: [top.who], text: top.who === viewer ? 'Finish what’s resolving' : `${name(top.who)} is choosing` };

  const holder = state.actionHolder;
  if (choosingAttackers && holder === viewer) return { phase: 'action', step: 'declare', who: [viewer], text: 'Choose your attackers' };
  const turn = holder === viewer ? 'your action' : `${name(holder)}’s action`;
  const text = state.passedOut && state.passedOut !== holder ? `${name(state.passedOut)} passed — ${turn}` : turn.charAt(0).toUpperCase() + turn.slice(1);
  return { phase: 'action', step: 'actions', who: [holder], text };
}
