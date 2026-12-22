import { useEffect, useMemo, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore, type CardMark, type CombatPlan } from '../engine/uiStore';
import { gameDecided, otherPlayer } from '../engine/match';
import { isCardItem } from '../engine/rules/legal';
import { anySwift, attackersOf, blockersOf, blockingPlayer, canDeclare, preyFor, whyNoAttack, whyNoBlock } from '../engine/rules/combat';
import { statsOf } from '../engine/stats';
import type { GameState, PlayerId } from '../engine/types';
import { useMultiplayerStore } from '../net/multiplayerStore';
import { hasCue, playCue } from '../audio/cardCues';
import { hoverSoundFor, playSfx, SFX } from '../audio/sfx';
import { useAfterFx } from './landFlight';
import { playsFor } from './playCards';
import { ActionSlot } from './ActionSlot';
import { onBoardClicks } from './aim';

// Combat (the rules are in engine/rules/combat.ts):
//
//   attackers          click the creatures to send; a hunter's prey after it
//   blockers           click a creature, then the attacker it blocks
//   waiting            what the other player is choosing
//
// The board's divider only says what to do. Every button is beside the
// player's Nexus Lord, where Attack and Pass are (ActionSlot.tsx). Above the
// words runs the track: which step of combat it is. The windows to respond
// in between, and dividing damage, are AbilityPrompt's.

const attackOf = (state: GameState, id: string) => Math.max(0, statsOf(state, state.cards[id])?.attack ?? 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function CombatBar() {
  const state = useGameStore((s) => s.state);
  const viewer = useUIStore((s) => s.activeViewer);
  // Whose seat this screen is decides what it's asked (playsFor): look again if that changes.
  useMultiplayerStore((m) => m.mySeat);
  const plan = useUIStore((s) => s.combatPlan);
  const setPlan = useUIStore((s) => s.setCombatPlan);

  const blocker = state && !state.scripted ? blockingPlayer(state) : null;
  const blocking = !!blocker && playsFor(viewer, blocker);
  const holder = state?.mode === 'goldfish' ? viewer : (state?.actionHolder ?? viewer);
  const attacking = !!state && playsFor(viewer, holder) && canDeclare(state, holder);
  const kind = attacking && plan?.kind === 'attack' ? 'attack' : blocking ? 'block' : null;

  // Drop whatever can't be any more; blockers are chosen as soon as it's time.
  useEffect(() => {
    if (!state) return;
    if (plan && plan.kind !== kind) setPlan(null);
    else if (plan?.kind === 'attack') {
      const gone = Object.keys(plan.picks).filter((id) => !state.cards[id] || whyNoAttack(state, state.cards[id]));
      if (gone.length) setPlan({ ...plan, picks: Object.fromEntries(Object.entries(plan.picks).filter(([id]) => !gone.includes(id))) });
    }
  }, [state, plan, kind, setPlan]);


  if (!state || state.scripted) return null;
  const track = <CombatTrack state={state} />;

  if (kind === 'attack') return <>{track}<Attackers state={state} player={holder} plan={plan!} /></>;
  if (kind === 'block') return <>{track}<Blockers state={state} player={blocker!} plan={plan?.kind === 'block' ? plan : { kind: 'block', picks: {} }} /></>;
  if (blocker) {
    return (
      <>
        {track}
        <div className="ability-prompt is-waiting is-strip" role="status">
          <div className="ability-bar">
            <div className="ability-words">
              <span className="ability-title">Blockers</span>
              <span className="ability-text">{state.players[blocker].name} is choosing blockers…</span>
            </div>
          </div>
        </div>
      </>
    );
  }
  return track;
}

// ---------- Choosing on the board ----------

/** Glows what can be clicked and sends the clicks on cards here, while it's shown. A click sounds unless `onCard` played its own (it says so). */
function useBoardPicks(marks: Record<string, CardMark>, onCard: (id: string) => boolean | void, onEscape?: () => void, onAside?: () => void) {
  const live = useRef({ onCard, onEscape, onAside });
  useEffect(() => {
    live.current = { onCard, onEscape, onAside };
  });
  const key = JSON.stringify(marks);
  useEffect(() => {
    useUIStore.getState().setMarks(JSON.parse(key) as Record<string, CardMark>);
  }, [key]);
  useEffect(() => {
    const stop = onBoardClicks((e, id, aside) => {
      if (!id || !useUIStore.getState().marks?.[id]) {
        if (aside) live.current.onAside?.();
        return;
      }
      e.stopPropagation();
      e.preventDefault();
      useUIStore.getState().setHoveredCard(null);
      if (live.current.onCard(id) !== true) playSfx(SFX.click);
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') live.current.onEscape?.();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      stop();
      window.removeEventListener('keydown', onKey);
      useUIStore.getState().setMarks(null);
    };
  }, []);
}

function Attackers({ state, player, plan }: { state: GameState; player: PlayerId; plan: CombatPlan }) {
  const dispatch = useGameStore((s) => s.dispatch);
  const setPlan = useUIStore((s) => s.setCombatPlan);
  const able = useMemo(() => attackersOf(state, player), [state, player]);
  const { picks, now } = plan;
  const chosen = Object.keys(picks);
  const huntsAny = (id: string) => preyFor(state, state.cards[id]).length > 0;
  // The hunter being aimed (just picked, or clicked again): its arrow follows
  // the pointer (ArrowLayer) until it's pointed at a creature it can hunt, or
  // at the enemy's Nexus Lord to attack the player.
  const hunter = now && now in picks && huntsAny(now) ? state.cards[now] : undefined;
  const prey = useMemo(() => (hunter ? preyFor(state, hunter) : []), [state, hunter]);
  const enemyLord = Object.values(state.cards).find((c) => c.zone === 'nexusLord' && c.owner !== player)?.id;

  const marks: Record<string, CardMark> = {};
  able.forEach((c) => (marks[c.id] = { role: c.id in picks ? 'picked' : 'legal', tone: 'attack' }));
  prey.forEach((c) => (marks[c.id] = { role: 'legal', note: 'Hunt' }));
  if (hunter && enemyLord) marks[enemyLord] = { role: 'legal', tone: 'attack' };
  Object.values(picks).forEach((id) => id && (marks[id] = { role: 'target' }));

  const toggle = (id: string) => {
    if (hunter) {
      // Aimed at a creature it can hunt, or at the enemy: that's where it goes.
      if (prey.some((p) => p.id === id)) return setPlan({ kind: 'attack', picks: { ...picks, [hunter.id]: id } });
      if (id === enemyLord) return setPlan({ kind: 'attack', picks: { ...picks, [hunter.id]: null } });
    }
    if (id in picks) {
      // A hunter clicked again is aimed anew; clicked while aimed, it's taken out.
      if (huntsAny(id) && id !== hunter?.id) return setPlan({ kind: 'attack', picks, now: id });
      return setPlan({ kind: 'attack', picks: Object.fromEntries(Object.entries(picks).filter(([k]) => k !== id)) });
    }
    if (!able.some((c) => c.id === id)) return;
    // Picked: a hunter is aimed straight away (another picked meanwhile, it's left on the enemy).
    setPlan({ kind: 'attack', picks: { ...picks, [id]: null }, ...(huntsAny(id) ? { now: id } : {}) });
    // One more steps into the line.
    playSfx(SFX.marchStep, document.querySelector(`[data-card-id="${id}"]`));
    playCue(state.cards[id].name);
    return true;
  };
  // Escape: a hunter being aimed stays on the enemy; otherwise the attack is called off.
  const letGo = () => setPlan({ kind: 'attack', picks });
  useBoardPicks(marks, toggle, () => (hunter ? letGo() : setPlan(null)), () => hunter && letGo());

  const enemy = state.players[otherPlayer(player)].name;
  const open = chosen.filter((id) => !picks[id]);
  const damage = open.reduce((n, id) => n + attackOf(state, id), 0);
  const hunts = chosen.length - open.length;
  const send = (ids: string[]) => {
    setPlan(null);
    dispatch({ type: 'DECLARE_ATTACKERS', player, attacks: ids.map((id) => ({ cardId: id, ...(picks[id] ? { prey: picks[id]! } : {}) })) });
  };
  // Everyone goes, at once (a hunter not aimed yet, at the enemy); of those only now picked, one, at random, is heard for the line.
  const sendAll = () => {
    playSfx(SFX.marchStep);
    const heard = able.filter((c) => !(c.id in picks) && hasCue(c.name));
    if (heard.length) playCue(heard[Math.floor(Math.random() * heard.length)].name);
    send(able.map((c) => c.id));
  };
  return (
    <>
      <div className="ability-prompt is-choosing is-attack is-strip" role="region" aria-label="Choose attackers">
        <div className="ability-bar">
          <div className="ability-words">
            <span className="ability-title">Choose attackers</span>
            <span className="ability-text">
              {hunter
                ? `Point ${hunter.name} at a creature to hunt, or at ${enemy}'s Nexus Lord.`
                : chosen.length
                  ? [open.length ? `${plural(open.length, 'creature')} attacking ${enemy} for ${damage}` : '', hunts ? `${hunts} hunting` : ''].filter(Boolean).join(', ') +
                    '.' +
                    (chosen.some(huntsAny) ? ' Click a hunter to aim it.' : '')
                  : 'Click the creatures you’re sending in.'}
            </span>
          </div>
        </div>
      </div>
      <ActionSlot
        more={
            <button type="button" className="pass-action-btn" title="Don’t attack after all" onPointerOver={hoverSoundFor} onClick={() => (playSfx(SFX.click), setPlan(null))}>
              Cancel
            </button>
        }
      >
        <button type="button" className="pass-action-btn attack-btn" disabled={!chosen.length} onPointerOver={hoverSoundFor} onClick={() => (playSfx(SFX.click), send(chosen))}>
          {chosen.length ? `Attack with ${chosen.length}` : 'Choose Attackers'}
        </button>
        <button type="button" className="pass-action-btn attack-btn all-btn" title="Attack with every creature that can" onPointerOver={hoverSoundFor} onClick={sendAll}>
          Attack All
        </button>
      </ActionSlot>
    </>
  );
}

function Blockers({ state, player, plan }: { state: GameState; player: PlayerId; plan: CombatPlan }) {
  const dispatch = useGameStore((s) => s.dispatch);
  const setPlan = useUIStore((s) => s.setCombatPlan);
  const combat = state.combat!;
  const able = useMemo(() => blockersOf(state), [state]);
  const canBlock = (id: string) => combat.attacks.map((a) => a.cardId).filter((a) => !whyNoBlock(state, state.cards[id], state.cards[a]));
  const picks = Object.fromEntries(Object.entries(plan.picks).filter(([id, a]) => able.some((c) => c.id === id) && a && canBlock(id).includes(a)));
  const now = plan.now && able.some((c) => c.id === plan.now) ? plan.now : undefined;
  const choices = now ? canBlock(now) : [];

  const marks: Record<string, CardMark> = {};
  combat.attacks.forEach((a) => (marks[a.cardId] = { role: choices.includes(a.cardId) ? 'legal' : 'target' }));
  able.forEach((c) => (marks[c.id] = { role: c.id in picks || c.id === now ? 'picked' : 'legal', tone: 'block' }));

  const press = (id: string) => {
    if (now && choices.includes(id)) return setPlan({ kind: 'block', picks: { ...picks, [now]: id } });
    if (!able.some((c) => c.id === id)) return;
    if (id === now) return setPlan({ kind: 'block', picks });
    // In hand, its arrow following the pointer (ArrowLayer.tsx) until it's put on an attacker; one already blocking comes off it.
    setPlan({ kind: 'block', picks: Object.fromEntries(Object.entries(picks).filter(([k]) => k !== id)), now: id });
  };
  const letGo = () => now && setPlan({ kind: 'block', picks });
  useBoardPicks(marks, press, letGo, letGo);

  const blocks = Object.entries(picks) as [string, string][];
  const through = combat.attacks.filter((a) => !a.prey && !blocks.some(([, at]) => at === a.cardId)).reduce((n, a) => n + attackOf(state, a.cardId), 0);
  const send = () => {
    setPlan(null);
    dispatch({ type: 'DECLARE_BLOCKERS', player, blocks: blocks.map(([cardId, attacker]) => ({ cardId, attacker })) });
  };
  return (
    <>
      <div className="ability-prompt is-choosing is-theirs is-strip" role="region" aria-label="Choose blockers">
        <div className="ability-bar">
          <div className="ability-words">
            <span className="ability-title">Choose blockers</span>
            <span className="ability-text">
              {now ? `Click the attacker ${state.cards[now].name} blocks.` : 'Click one of your creatures, then the attacker it blocks.'} <b>{through ? `${through} damage getting through.` : 'Nothing getting through.'}</b>
            </span>
          </div>
        </div>
      </div>
      <ActionSlot
        more={
          blocks.length > 0 && (
            <button type="button" className="pass-action-btn" onPointerOver={hoverSoundFor} onClick={() => (playSfx(SFX.click), setPlan({ kind: 'block', picks: {} }))}>
              Clear Blocks
            </button>
          )
        }
      >
        <button type="button" className="pass-action-btn pass-action-btn-active is-main" onPointerOver={hoverSoundFor} onClick={() => (playSfx(SFX.click), send())}>
          {blocks.length ? `Block with ${blocks.length}` : 'No Blocks'}
        </button>
      </ActionSlot>
    </>
  );
}

// ---------- Which step it is ----------

/** Attackers › Blockers › Swiftstrike › Damage, with where combat has got to. */
function CombatTrack({ state }: { state: GameState }) {
  const { combat } = state;
  if (!combat) return null;
  const window = state.pending?.some((p) => isCardItem(p) && p.doing.kind === 'window');
  const swift = combat.step === 'second' ? combat.struck.length > 0 : anySwift(state, combat);
  const steps = ['Attackers', 'Blockers', ...(swift ? ['Swiftstrike'] : []), 'Damage'];
  const at =
    combat.step === 'attacked' || (combat.step === 'blocking' && window)
      ? 0
      : combat.step === 'blocking' || combat.step === 'blocked' || (combat.step === 'first' && window)
        ? 1
        : combat.step === 'first' && swift
          ? 2
          : steps.length - 1;
  return (
    <ol className="combat-track" aria-label="Combat">
      {steps.map((s, i) => (
        <li key={s} className={i === at ? 'is-now' : i < at ? 'is-done' : undefined} aria-current={i === at ? 'step' : undefined}>
          {s}
        </li>
      ))}
    </ol>
  );
}

// ---------- No life left ----------

/** A player at 0 Health: they say whether the game is over, in case a number on the board was wrong. */
export function LastBreath() {
  const dispatch = useGameStore((s) => s.dispatch);
  const viewer = useUIStore((s) => s.activeViewer);
  // Not until the blow that did it has been shown landing.
  const down = useAfterFx(useGameStore((s) => !!s.state && !s.state.scripted && s.state.players[viewer].health <= 0 && !!s.state.match && !gameDecided(s.state.match)));
  const [kept, setKept] = useState(false);
  if (!down && kept) setKept(false);
  if (!down || kept) return null;
  return (
    <div className="board-notice" role="alertdialog" aria-label="You have no life left">
      <span>You have no life left.</span>
      <button type="button" className="ability-btn" onPointerOver={hoverSoundFor} onClick={() => setKept(true)}>
        Keep Playing
      </button>
      <button type="button" className="ability-btn is-main" onPointerOver={hoverSoundFor} onClick={() => dispatch({ type: 'CONCEDE', player: viewer })}>
        Concede This Game
      </button>
    </div>
  );
}
