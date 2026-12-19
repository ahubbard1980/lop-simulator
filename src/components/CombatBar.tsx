import { useEffect, useMemo, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore, type CardMark, type CombatPlan } from '../engine/uiStore';
import { gameDecided, otherPlayer } from '../engine/match';
import { isCardItem } from '../engine/rules/legal';
import { anySwift, attackersOf, blockersOf, blockingPlayer, canDeclare, preyFor, whyNoAttack, whyNoBlock } from '../engine/rules/combat';
import { statsOf } from '../engine/stats';
import type { GameState, PlayerId } from '../engine/types';
import { useMultiplayerStore } from '../net/multiplayerStore';
import { hoverSoundFor, playSfx, SFX } from '../audio/sfx';
import { useAfterFx } from './landFlight';
import { playsFor, startAttack } from './playCards';

// Combat on the board's divider (the rules are in engine/rules/combat.ts):
//
//   after an Action    attack with something, or end it
//   attackers          click the creatures to send; a hunter's prey after it
//   blockers           click a creature, then the attacker it blocks
//   waiting            what the other player is choosing
//
// Above it runs the track: which step of combat it is. The windows to respond
// in between, and dividing damage, are AbilityPrompt's.

const attackOf = (state: GameState, id: string) => Math.max(0, statsOf(state, state.cards[id])?.attack ?? 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function CombatBar() {
  const state = useGameStore((s) => s.state);
  const dispatch = useGameStore((s) => s.dispatch);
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
  const click = (run: () => void) => () => {
    playSfx(SFX.click);
    run();
  };

  if (kind === 'attack') return <>{track}<Attackers state={state} player={holder} plan={plan!} /></>;
  if (kind === 'block') return <>{track}<Blockers state={state} player={blocker!} plan={plan?.kind === 'block' ? plan : { kind: 'block', picks: {} }} /></>;
  if (blocker) {
    return (
      <>
        {track}
        <div className="ability-prompt is-waiting" role="status">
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
  // They've taken their Action, and have creatures that can still attack.
  if (state.acted && attacking) {
    const n = attackersOf(state, holder).length;
    return (
      <div className="ability-prompt" role="region" aria-label="Declare combat or end your Action">
        <div className="ability-bar">
          <div className="ability-words">
            <span className="ability-title">Action taken</span>
            <span className="ability-text">{plural(n, 'creature')} can still attack this turn.</span>
          </div>
          <div className="ability-buttons">
            <button type="button" className="ability-btn" onPointerOver={hoverSoundFor} onClick={click(() => dispatch({ type: 'PASS_ACTION', player: holder, from: holder }))}>
              End Action
            </button>
            <button type="button" className="ability-btn is-attack" onPointerOver={hoverSoundFor} onClick={click(() => startAttack(state, holder))}>
              Attack
            </button>
          </div>
        </div>
      </div>
    );
  }
  return track;
}

// ---------- Choosing on the board ----------

/** Glows what can be clicked and sends the clicks on cards here, while it's shown. A click sounds unless `onCard` played its own (it says so). */
function useBoardPicks(marks: Record<string, CardMark>, onCard: (id: string) => boolean | void, onEscape?: () => void) {
  const live = useRef({ onCard, onEscape });
  useEffect(() => {
    live.current = { onCard, onEscape };
  });
  const key = JSON.stringify(marks);
  useEffect(() => {
    useUIStore.getState().setMarks(JSON.parse(key) as Record<string, CardMark>);
  }, [key]);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (e.button !== 0 || !t || t.closest('.ability-prompt, .card-arrow-btn, .context-menu, .zone-overlay, .lord-menu')) return;
      const id = t.closest('[data-card-id]')?.getAttribute('data-card-id');
      if (!id || !useUIStore.getState().marks?.[id]) return;
      e.stopPropagation();
      e.preventDefault();
      useUIStore.getState().setHoveredCard(null);
      if (live.current.onCard(id) !== true) playSfx(SFX.click);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') live.current.onEscape?.();
    };
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', onClick, true);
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
    playSfx(SFX.marchStep);
    return true;
  };
  // Escape: a hunter being aimed stays on the enemy; otherwise the attack is called off.
  useBoardPicks(marks, toggle, () => setPlan(hunter ? { kind: 'attack', picks } : null));

  const enemy = state.players[otherPlayer(player)].name;
  const open = chosen.filter((id) => !picks[id]);
  const damage = open.reduce((n, id) => n + attackOf(state, id), 0);
  const hunts = chosen.length - open.length;
  const send = () => {
    setPlan(null);
    dispatch({ type: 'DECLARE_ATTACKERS', player, attacks: chosen.map((id) => ({ cardId: id, ...(picks[id] ? { prey: picks[id]! } : {}) })) });
  };
  return (
    <div className="ability-prompt is-choosing is-attack" role="region" aria-label="Choose attackers">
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
        <div className="ability-buttons">
          <button type="button" className="ability-btn" onPointerOver={hoverSoundFor} onClick={() => (playSfx(SFX.click), setPlan(null))}>
            Cancel
          </button>
          {able.length > 1 && (
            <button type="button" className="ability-btn" onPointerOver={hoverSoundFor} onClick={() => (playSfx(chosen.length === able.length ? SFX.click : SFX.marchStep), setPlan({ kind: 'attack', picks: chosen.length === able.length ? {} : Object.fromEntries(able.map((c) => [c.id, picks[c.id] ?? null])) }))}>
              {chosen.length === able.length ? 'None' : 'All'}
            </button>
          )}
          <button type="button" className="ability-btn is-attack" disabled={!chosen.length} onPointerOver={hoverSoundFor} onClick={() => (playSfx(SFX.click), send())}>
            {chosen.length ? `Attack with ${chosen.length}` : 'Attack'}
          </button>
        </div>
      </div>
    </div>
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
    if (id in picks) return setPlan({ kind: 'block', picks: Object.fromEntries(Object.entries(picks).filter(([k]) => k !== id)) });
    const options = canBlock(id);
    // Only one it could block: that's the one.
    if (options.length === 1) setPlan({ kind: 'block', picks: { ...picks, [id]: options[0] } });
    else setPlan({ kind: 'block', picks, now: id });
  };
  useBoardPicks(marks, press, () => now && setPlan({ kind: 'block', picks }));

  const blocks = Object.entries(picks) as [string, string][];
  const through = combat.attacks.filter((a) => !a.prey && !blocks.some(([, at]) => at === a.cardId)).reduce((n, a) => n + attackOf(state, a.cardId), 0);
  const send = () => {
    setPlan(null);
    dispatch({ type: 'DECLARE_BLOCKERS', player, blocks: blocks.map(([cardId, attacker]) => ({ cardId, attacker })) });
  };
  return (
    <div className="ability-prompt is-choosing is-theirs" role="region" aria-label="Choose blockers">
      <div className="ability-bar">
        <div className="ability-words">
          <span className="ability-title">Choose blockers</span>
          <span className="ability-text">
            {now ? `Click the attacker ${state.cards[now].name} blocks.` : 'Click one of your creatures, then the attacker it blocks.'} <b>{through ? `${through} damage getting through.` : 'Nothing getting through.'}</b>
          </span>
        </div>
        <div className="ability-buttons">
          {blocks.length > 0 && (
            <button type="button" className="ability-btn" onPointerOver={hoverSoundFor} onClick={() => (playSfx(SFX.click), setPlan({ kind: 'block', picks: {} }))}>
              Clear
            </button>
          )}
          <button type="button" className="ability-btn is-main" onPointerOver={hoverSoundFor} onClick={() => (playSfx(SFX.click), send())}>
            {blocks.length ? `Block with ${blocks.length}` : 'No Blocks'}
          </button>
        </div>
      </div>
    </div>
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
