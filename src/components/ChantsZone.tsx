import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { SFX, playSfx, preloadSfx, type Sfx } from '../audio/sfx';
import { affinityOf, isCreature } from '../engine/creatureTypes';
import { autoLets } from '../engine/rules/flow';
import { freshBlows } from '../engine/rules/steps';
import { stackKindOf, stackNameOf, stackSourceOf, stackTextOf } from '../engine/rules/shown';
import { useGameStore } from '../engine/store';
import type { CardInstance, GameState, Pending, PlayerId, Resolved, StackKind } from '../engine/types';
import { useUIStore } from '../engine/uiStore';
import { KIND_LABEL, TONE, beam, boardEl, centreOf, dissolve, flare, stageDelay, stageUntil, type Pt } from './stackFx';
import { useMultiplayerStore } from '../net/multiplayerStore';
import { DraggableCard } from './DraggableCard';
import { currentSource, flyCardIn, holdFx, prefersReducedMotion, type Source } from './landFlight';
import { MD_W, useBoardLayout } from './boardScale';

// The stack: every spell, trigger and ability waiting to resolve, on the
// board's centre line at the left — where the start-of-turn triggers sit, and
// dressed the same way (TurnTriggers.tsx): each as its card, gold-framed and
// glowing. Oldest at the left; each newer one half a card along, over it, so
// the newest — the next to resolve — is at the right and on top, numbered 1.
// Triggers and abilities fly there off the card they come from; a Chant flies
// in from the hand. Each flares and dissolves away as it resolves, light
// running to whatever it chose. Prompts (AbilityPrompt, CombatBar) step to its
// right while it's there.

interface ChantsZoneProps {
  viewer: PlayerId;
}

/** A card's width on the stack at board scale 1: the start-of-turn triggers' size. */
const SLOT_W = 140;
/** How far along each newer one sits, as a share of a card. */
const STEP = 0.5;
const CARD_H = 161 / 115;
const FLY_MS = 680;
/** The violet glow a Chant carries while it flies in. */
const CHANT_TINT = 'drop-shadow(0 0 14px rgba(186, 140, 255, 0.6))';
/** …and the gold a creature does. */
const CREATURE_TINT = 'drop-shadow(0 0 14px rgba(240, 207, 115, 0.6))';
/** From a creature resolving to its flight landing on the field (landFlight.ts: drift + drop), before what it set off takes the stage. */
const SUMMON_LANDED_MS = 1000;
/** How long a creature no one could answer shows on the stack before it resolves. */
const UNANSWERED_MS = 1500;

/** The board's scale, for things drawn outside it. */
const boardScale = () => parseFloat(getComputedStyle(document.querySelector('.board-root') ?? document.body).getPropertyValue('--bs')) || 1;

/** Settling into place: a glow in its own colour (and, for a Chant, a sigil ring opening under it). */
function settle(target: HTMLElement, tone: string, ring: boolean) {
  const to = target.getBoundingClientRect();
  if (ring) {
    const r = document.createElement('div');
    r.className = 'chant-land-ring';
    Object.assign(r.style, { left: `${to.left + to.width / 2}px`, top: `${to.top + to.height / 2}px` });
    document.body.appendChild(r);
    window.setTimeout(() => r.remove(), 800);
  }
  target.animate(
    [
      { boxShadow: `0 0 0 2px rgba(246, 226, 166, 0.95), 0 0 30px 10px rgba(${tone}, 0.8)` },
      { boxShadow: `0 0 0 0 rgba(246, 226, 166, 0), 0 0 0 0 rgba(${tone}, 0)` },
    ],
    { duration: 760, easing: 'ease-out' },
  );
}

/** One thing on the stack: a Chant (its card), or a spell or ability with no card of its own on the stack. */
interface Entry {
  key: string;
  card?: CardInstance;
  item?: Pending;
}

/**
 * Which thing on the stack this is, for as long as it's there. The engine
 * renames an item each time it asks something ("…#2"), so a stale answer
 * can't land on the next question; on screen it's the same thing throughout.
 */
const stableId = (id: string) => id.split('#')[0];

/** Everything on the stack, oldest first: Chants put there by hand, then each spell and ability in the order it resolves last to first. */
function stackOf(state: GameState | null): Entry[] {
  if (!state) return [];
  const used = new Set<string>();
  const items: Entry[] = [...(state.pending ?? [])]
    .filter((p) => !(p.doing && (p.doing.kind === 'window' || p.doing.kind === 'note')))
    .reverse()
    .map((p) => {
      const card = state.cards[p.cardId];
      if (p.doing?.kind === 'spell' && !p.doing.copy && card?.zone === 'chants') {
        used.add(card.id);
        return { key: card.id, card };
      }
      return { key: stableId(p.id), item: p };
    });
  const loose = Object.values(state.cards)
    .filter((c) => c.zone === 'chants' && !used.has(c.id))
    .sort((a, b) => a.zoneIndex - b.zoneIndex)
    .map((card) => ({ key: card.id, card }));
  return [...loose, ...items];
}

/** The art of the card an ability comes from. */
const artOf = (c: Pick<CardInstance, 'zone' | 'isFlipped' | 'backImageUrl' | 'imageUrl' | 'faceDown'> | undefined) =>
  c && !c.faceDown ? (c.zone === 'nexusLord' && c.isFlipped && c.backImageUrl ? c.backImageUrl : c.imageUrl) : undefined;

const GLYPH: Record<StackKind, string> = {
  trigger: 'M 1.5 -7 L -4.5 1 L -0.5 1 L -1.5 7 L 4.5 -1 L 0.5 -1 Z',
  ability: 'M 0 -6.5 A 6.5 6.5 0 1 1 -6.2 2 L -3.6 1.2 A 3.8 3.8 0 1 0 0 -3.8 L 0 -1 L -4 -5.2 L 0 -9.2 Z',
  edict: 'M -6 4 L -6.5 -4 L -3 -1 L 0 -6 L 3 -1 L 6.5 -4 L 6 4 Z',
  ultimate: 'M 0 -7.5 L 1.8 -2.2 L 7.3 -2.3 L 2.9 1 L 4.5 6.3 L 0 3.1 L -4.5 6.3 L -2.9 1 L -7.3 -2.3 L -1.8 -2.2 Z',
  ascend: 'M -6 1 L 0 -5 L 6 1 L 4 3 L 0 -1 L -4 3 Z M -6 6 L 0 0 L 6 6 L 4 8 L 0 4 L -4 8 Z',
  learn: 'M -7 -4.5 Q -3.5 -6.5 0 -4.5 Q 3.5 -6.5 7 -4.5 L 7 5 Q 3.5 3 0 5 Q -3.5 3 -7 5 Z',
  copy: 'M -6 -6 L 2 -6 L 2 2 L -6 2 Z M -2 -2 L 6 -2 L 6 6 L -2 6 Z',
  spell: 'M 0 -7 L 6 3.5 L -6 3.5 Z M 0 7 L -6 -3.5 L 6 -3.5 Z',
};

/** What sort of thing it is, on a ribbon at its foot. */
function Ribbon({ kind, label }: { kind: StackKind; label?: string }) {
  return (
    <span className="stack-slot-ribbon">
      <svg viewBox="-8 -8 16 16" aria-hidden="true">
        <path d={GLYPH[kind]} />
      </svg>
      <span className="stack-slot-ribbon-label">{label ?? KIND_LABEL[kind]}</span>
    </span>
  );
}

/** Where it stands in line: 1 resolves next. */
function Order({ n, of }: { n: number; of: number }) {
  if (of < 2) return null;
  return (
    <span className={`stack-slot-order${n === 1 ? ' is-next' : ''}`} title={n === 1 ? 'Resolves next' : undefined}>
      {n}
    </span>
  );
}

/** A trigger or ability: the card it comes from, as the start-of-turn triggers show theirs. A plain picture, so arrows still find the real card. */
function ItemSlot({ item, state, viewer, n, of }: { item: Pending; state: GameState; viewer: PlayerId; n: number; of: number }) {
  const setHovered = useUIStore((s) => s.setHoveredCard);
  const kind = stackKindOf(state, item);
  const id = stackSourceOf(item);
  const source = state.cards[id] ?? item.doing?.source;
  const art = artOf(source as CardInstance | undefined);
  const name = stackNameOf(state, item);
  return (
    <div
      className={`stack-slot is-${kind} ${item.player === viewer ? 'is-mine' : 'is-theirs'}${n === 1 ? ' is-next' : ''}`}
      data-stack-id={stableId(item.id)}
      style={{ ['--fx' as string]: TONE[kind] } as CSSProperties}
      title={`${name}: ${stackTextOf(state, item)}`}
      onMouseEnter={() => state.cards[id] && setHovered(id)}
      onMouseLeave={() => setHovered(null)}
    >
      {art ? <img className="stack-slot-art" src={art} alt={name} draggable={false} /> : <span className="stack-slot-name">{name}</span>}
      <span className="stack-slot-sweep" aria-hidden="true" />
      {/* A creature or other card being cast is a spell, not a Chant. */}
      <Ribbon kind={kind} label={kind === 'spell' && source?.type !== 'Chant' ? 'Spell' : undefined} />
      <Order n={n} of={of} />
    </div>
  );
}

/** The same, built by hand: for one that went on and came off the stack between two frames. */
function slotNode(r: Resolved, art: string | undefined): HTMLElement {
  const el = document.createElement('div');
  el.className = `stack-slot is-${r.kind} is-next is-ghost`;
  el.style.setProperty('--fx', TONE[r.kind]);
  el.style.setProperty('--bs', String(boardScale()));
  if (art) {
    const img = document.createElement('img');
    img.className = 'stack-slot-art';
    img.src = art;
    img.alt = r.name;
    el.appendChild(img);
  } else {
    const name = document.createElement('span');
    name.className = 'stack-slot-name';
    name.textContent = r.name;
    el.appendChild(name);
  }
  const ribbon = document.createElement('span');
  ribbon.className = 'stack-slot-ribbon';
  ribbon.innerHTML = `<svg viewBox="-8 -8 16 16" aria-hidden="true"><path d="${GLYPH[r.kind]}"/></svg>`;
  const label = document.createElement('span');
  label.className = 'stack-slot-ribbon-label';
  label.textContent = KIND_LABEL[r.kind];
  ribbon.appendChild(label);
  el.appendChild(ribbon);
  return el;
}

/** Is anyone watching? A client catching up on the log replays it unseen. */
function watching(): boolean {
  const net = useMultiplayerStore.getState();
  return !(net.mySeat !== null && !net.synced) && !prefersReducedMotion();
}

/** What a resolution reached: on the board now, or (if it's gone since) where it was. */
function targetsOf(r: Resolved, before: Map<string, DOMRect>): Pt[] {
  return r.targets
    .filter((id) => id !== r.source)
    .map((id) => {
      const live = boardEl(id)?.getBoundingClientRect();
      const rect = live?.width ? live : before.get(id);
      return rect ? centreOf(rect) : null;
    })
    .filter((p): p is Pt => !!p)
    .slice(0, 6);
}

/** Where the stack starts: just right of the deck piles, on the centre line. */
function stackHome(): { left: number; y: number } | null {
  const divider = document.querySelector('.board-divider');
  const piles = document.querySelector('.player-area:not(.player-area-opponent) .pile-column');
  if (!divider || !piles) return null;
  const d = divider.getBoundingClientRect();
  return { left: piles.getBoundingClientRect().right + 14 * boardScale(), y: d.top + d.height / 2 };
}

/** The middle of where the next thing on the stack would sit. */
function nextSlot(): Pt | null {
  const w = SLOT_W * boardScale();
  const last = document.querySelector('.stack-line-row')?.lastElementChild;
  if (last) {
    const r = last.getBoundingClientRect();
    return { x: r.left + w * STEP + w / 2, y: r.top + r.height / 2 };
  }
  const home = stackHome();
  return home && { x: home.left + w / 2, y: home.y };
}

/** Flies a stack card in off the card it comes from, fading up as it leaves (out of sight until its turn). */
function flyFrom(el: HTMLElement, src: HTMLElement, delay: number) {
  const from = src.getBoundingClientRect();
  const to = el.getBoundingClientRect();
  if (!from.width || !to.width) return;
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const k = Math.min(1.8, Math.max(0.5, from.width / to.width));
  const at = `translate(${dx}px, ${dy}px) scale(${k})`;
  el.animate(
    [
      { transform: at, opacity: 0, filter: 'brightness(1.9)' },
      { transform: at, opacity: 0.55, filter: 'brightness(1.9)', offset: 0.1 },
      { opacity: 1, filter: 'brightness(1.3)', offset: 0.7 },
      { transform: 'none', opacity: 1, filter: 'none' },
    ],
    { duration: FLY_MS, delay, easing: 'cubic-bezier(0.25, 0.8, 0.3, 1)', fill: 'backwards' },
  );
}

/**
 * Anything of an affinity sounds like it, going on the stack and coming off:
 * a Chant or a creature, a trigger, a Learn it sets off, an ability of a card
 * or a Lord. On, the affinity's cast sound (`own`); off, its resolve sound,
 * or its cast sound again where it has none. The plain stack sounds (the
 * whoosh, the snap, the chime) are for what has no affinity.
 */
function arrivalSound(kind: StackKind, own: Sfx | null) {
  // A creature's or a Chant's is played as its card reaches the stack (the store subscriber below).
  if (kind === 'spell') return null;
  if (own) return own;
  if (kind === 'trigger') return SFX.stackSwoosh;
  return kind === 'copy' ? null : SFX.abilityActivate;
}
/** The snap's lead-in (stackPlace's start): call it this long before the landing. */
const SNAP_LEAD = 120;
const soundAt = (sound: Sfx | null, ms: number) => sound && window.setTimeout(() => playSfx(sound), ms);
/** Landing on the stack: a snap, for what has no affinity sound of its own (a trigger's swoosh fits its whole flight). */
const snapAt = (kind: StackKind, ms: number, own: Sfx | null) => kind !== 'trigger' && !own && soundAt(SFX.stackPlace, ms - SNAP_LEAD);
/**
 * Coming off as it resolves. An affinity's resolve sound is called a little
 * early (it swells to its peak); with no affinity, a trigger swooshes away and
 * anything else chimes (stackResolve).
 */
const resolveAt = (kind: StackKind, dissolveAt: number, own: Sfx | null, resolve: Sfx | null) => {
  if (resolve) return soundAt(resolve, dissolveAt - 150);
  if (own) return soundAt(own, dissolveAt);
  return kind === 'trigger' ? soundAt(SFX.stackSwoosh, dissolveAt - 120) : soundAt(SFX.stackResolve, dissolveAt);
};
/** The affinities with a resolve sound of their own. */
const RESOLVE_SOUND: Partial<Record<string, Sfx>> = { Corruption: SFX.corruptionResolve, Divinity: SFX.divineResolve, Chaos: SFX.chaosResolve, Arcane: SFX.arcaneResolve };
/** The affinities' cast sounds. */
const AFFINITY_SOUND: Partial<Record<string, Sfx>> = { Divinity: SFX.divineCast, Primal: SFX.primalCast, Chaos: SFX.chaosCast, Arcane: SFX.arcaneCast, Corruption: SFX.corruptionCast };
const affinitySound = (card: CardInstance | undefined): Sfx | null => (card && AFFINITY_SOUND[affinityOf(card) ?? '']) || null;
const sourceSound = (state: GameState, source: string) => affinitySound(state.cards[source]);
/**
 * How something coming off the stack sounds: its affinity's cast and resolve
 * sounds. A creature resolving has neither here: it swooshes off the stack as
 * its card flies into play.
 */
function resolvingSounds(state: GameState, r: Resolved): { own: Sfx | null; resolve: Sfx | null } {
  const card = state.cards[r.source];
  if (!card || (r.kind === 'spell' && isCreature(card))) return { own: null, resolve: null };
  return { own: affinitySound(card), resolve: RESOLVE_SOUND[affinityOf(card) ?? ''] ?? null };
}

/**
 * Shows each spell and ability resolving, in order: it flares and dissolves
 * off the stack, and a beam runs to what it chose. One that went on and came
 * off between two frames (nothing to answer, no one to ask) still gets its
 * moment: it flies off its source to the stack, shows, and resolves.
 * Begins `at` ms from now (else once the stage is free); returns when it's over.
 */
export function showResolved(fresh: Resolved[], state: GameState, at = stageDelay()): number {
  // Measured now, before the board redraws without what has gone.
  const before = new Map<string, DOMRect>();
  fresh.forEach((r) => r.targets.forEach((id) => {
    const rect = boardEl(id)?.getBoundingClientRect();
    if (rect?.width) before.set(id, rect);
  }));
  // After whatever is still showing, one at a time, slowly enough to read.
  let t = at;
  fresh.forEach((r) => {
    const tone = TONE[r.kind];
    const onStack =
      document.querySelector<HTMLElement>(`.stack-line [data-stack-id="${CSS.escape(stableId(r.id))}"]`) ??
      (r.kind === 'spell' ? document.querySelector<HTMLElement>(`.stack-line [data-card-id="${CSS.escape(r.source)}"]`)?.closest<HTMLElement>('.stack-slot') ?? null : null);
    if (onStack) {
      const at = onStack.getBoundingClientRect();
      // A Chant's own card goes on to the Dustrealm (landFlight); anything else leaves a ghost to resolve.
      if (r.kind !== 'spell') {
        const ghost = onStack.cloneNode(true) as HTMLElement;
        ghost.classList.add('is-ghost', 'is-next');
        ghost.style.setProperty('--bs', String(boardScale()));
        Object.assign(ghost.style, { position: 'fixed', left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, zIndex: '4800', margin: '0' });
        document.body.appendChild(ghost);
        // It holds a moment, lit, before it resolves.
        ghost.animate([{ filter: 'brightness(1)' }, { filter: 'brightness(1.45)' }, { filter: 'brightness(1.15)' }], { duration: 520, delay: t, fill: 'both' });
        dissolve(ghost, t + 520);
      }
      // A creature resolving swooshes off the stack as its card flies into play (the store subscriber below), not here.
      const creature = r.kind === 'spell' && !!state.cards[r.source] && isCreature(state.cards[r.source]);
      if (!creature) {
        const { own, resolve } = resolvingSounds(state, r);
        resolveAt(r.kind, t + 520, own, resolve);
      }
      targetsOf(r, before).forEach((p, i) => beam(centreOf(at), p, tone, t + 600 + i * 90));
      t += 1150;
      return;
    }
    // It came and went: play it through.
    const slot = nextSlot();
    if (!slot) return;
    const start = t;
    const w = SLOT_W * boardScale();
    const node = slotNode(r, artOf(state.cards[r.source]));
    Object.assign(node.style, { position: 'fixed', left: `${slot.x - w / 2}px`, top: `${slot.y - (w * CARD_H) / 2}px`, width: `${w}px`, zIndex: '4800' });
    document.body.appendChild(node);
    // It forms from where it came from, found as its flight begins: its source
    // may not be on the board yet now — a creature whose arrival set it off
    // is still on its way to the field — but it has landed by then. Until
    // then it isn't there at all (hidden, not transparent: its settle and
    // dissolve, scheduled ahead, would paint over an opacity).
    node.style.visibility = 'hidden';
    window.setTimeout(() => {
      node.style.visibility = '';
      const src = boardEl(r.source);
      if (src) {
        flare(src, tone, 0);
        flyFrom(node, src, 80);
      } else node.animate([{ opacity: 0, transform: 'scale(0.8)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: 80, fill: 'backwards' });
    }, start);
    const { own, resolve } = resolvingSounds(state, r);
    soundAt(arrivalSound(r.kind, own), start);
    const land = start + 80 + FLY_MS;
    window.setTimeout(() => settle(node, tone, false), land);
    snapAt(r.kind, land, own);
    // Long enough to read what it does, then it resolves.
    dissolve(node, land + 1000);
    resolveAt(r.kind, land + 1000, own, resolve);
    targetsOf(r, before).forEach((p, i) => beam(slot, p, tone, land + 1080 + i * 90));
    t = land + 1450;
  });
  stageUntil(t);
  holdFx(t + 700);
  return t;
}

export function ChantsZone({ viewer }: ChantsZoneProps) {
  const state = useGameStore((s) => s.state);
  const entries = useMemo(() => stackOf(state), [state]);
  const { s } = useBoardLayout();
  const rootRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);

  // A creature resolving into play: what it sets off (its ETB triggers) waits
  // until it has landed. Subscribed first, so the showings
  // below already see the stage taken.
  useEffect(
    () =>
      useGameStore.subscribe((st, prev) => {
        const cur = st.state?.cards;
        const old = prev.state?.cards;
        if (!cur || !old || cur === old || st.pointer <= prev.pointer || !watching()) return;
        if (Object.values(cur).some((c) => old[c.id]?.zone === 'chants' && c.zone === 'field' && isCreature(c))) stageUntil(SUMMON_LANDED_MS);
      }),
    [],
  );

  // Each spell and ability that resolves is shown resolving.
  useEffect(
    () =>
      useGameStore.subscribe((st, prev) => {
        const now = st.state?.resolved;
        if (!now?.length || now === prev.state?.resolved || !st.state || st.pointer <= prev.pointer || !watching()) return;
        // Around combat damage, CombatFx shows them, each between the blows it came between.
        if (freshBlows(prev.state, st.state).length) return;
        const seen = new Set(prev.state?.resolved?.map((r) => r.id));
        const fresh = now.filter((r) => !seen.has(r.id));
        if (fresh.length) showResolved(fresh, st.state);
      }),
    [],
  );

  // A Chant played: the store notifies subscribers synchronously, before
  // React re-renders, so the card's old element (or the drag ghost) is still
  // on screen here — note where it's coming from. However it was played
  // (dragged, from the menu, or by the opponent), it sparkles.
  const sources = useRef(new Map<string, Source>());
  useEffect(() => {
    [SFX.chantPlay, SFX.cardLand, SFX.stackSwoosh, SFX.stackPlace, SFX.abilityActivate, SFX.stackResolve, ...Object.values(AFFINITY_SOUND), ...Object.values(RESOLVE_SOUND)].forEach((s) => s && preloadSfx(s));
  }, []);
  useEffect(
    () =>
      useGameStore.subscribe((st, prev) => {
        const cur = st.state?.cards;
        const old = prev.state?.cards;
        if (!cur || !old || cur === old) return;
        // A client catching up on the log after a refresh replays moves
        // nobody is watching happen.
        const net = useMultiplayerStore.getState();
        if (net.mySeat !== null && !net.synced) return;
        let chant = false;
        let creature = false;
        let summoned = false;
        const own = new Set<Sfx>();
        Object.values(cur).forEach((c) => {
          const was = old[c.id]?.zone;
          // Resolved into play: it swooshes off the stack, and thumps as it lands (landFlight.ts).
          if (was === 'chants' && c.zone === 'field' && isCreature(c)) return void (summoned = true);
          if (c.zone !== 'chants' || !was || was === 'chants') return;
          // A creature being summoned goes on the stack with the stack's swoosh; a Chant, with its own.
          // An affinity with a sound of its own (each of the five) goes on with it instead, a Chant or a creature.
          const sound = affinitySound(c);
          if (sound) own.add(sound);
          else if (isCreature(c)) creature = true;
          else chant = true;
          const src = currentSource(c.id, '.stack-line');
          if (src) sources.current.set(c.id, src);
        });
        if (chant) playSfx(SFX.chantPlay);
        if (creature || summoned) playSfx(SFX.stackSwoosh);
        own.forEach((s) => playSfx(s));
      }),
    [],
  );

  // A creature no one could answer shows on the stack a moment, then
  // resolves (flow.ts autoLets). The caster's screen lets it go; the other
  // player's does too, a little later, in case the caster's has gone quiet
  // (the engine takes only the first).
  const dispatch = useGameStore((s) => s.dispatch);
  const topItem = state?.pending?.[0];
  const unanswered = state && topItem && autoLets(state, topItem) ? topItem.id : null;
  useEffect(() => {
    const item = useGameStore.getState().state?.pending?.[0];
    if (!unanswered || !item || item.id !== unanswered) return;
    const seat = useMultiplayerStore.getState().mySeat;
    const caster = seat === null || seat === item.player;
    const timer = window.setTimeout(
      () => {
        const now = useGameStore.getState().state;
        const still = now?.pending?.[0];
        if (!now || still?.id !== item.id || !autoLets(now, still)) return;
        dispatch({ type: 'ANSWER_ABILITY', player: caster ? item.player : item.who, item: item.id, answer: 'ok' });
      },
      caster ? UNANSWERED_MS : UNANSWERED_MS + 3000,
    );
    return () => window.clearTimeout(timer);
  }, [unanswered, dispatch]);

  // Where it sits: just right of the deck piles, whatever the board's size.
  const show = entries.length > 0;
  const [left, setLeft] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!show) return;
    const measure = () => {
      const divider = rootRef.current?.parentElement;
      const home = stackHome();
      if (!divider || !home) return;
      setLeft(Math.round(home.left - divider.getBoundingClientRect().left));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [show, s]);

  // Prompts step to its right: tell the centre line where it ends.
  useLayoutEffect(() => {
    const divider = rootRef.current?.parentElement;
    const root = rootRef.current;
    if (!divider || !root) return;
    divider.style.setProperty('--stack-right', `${Math.round(root.getBoundingClientRect().right - divider.getBoundingClientRect().left)}px`);
  });

  // Each that goes on: a Chant flies in from the hand; a trigger or ability
  // off the card it comes from, as its source flares.
  const known = useRef<Set<string> | null>(null);
  const lastPointer = useRef(0);
  useLayoutEffect(() => {
    const ids = new Set(entries.filter((e) => e.item).map((e) => e.key));
    const was = known.current;
    known.current = ids;
    const pointer = useGameStore.getState().pointer;
    const forward = pointer > lastPointer.current;
    lastPointer.current = pointer;

    const chants = new Map(sources.current);
    sources.current.clear();
    if (!watching() || !state) return;
    let n = 0;
    chants.forEach((from, id) => {
      const el = rowRef.current?.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(id)}"]`);
      const target = el?.closest<HTMLElement>('.stack-slot') ?? el;
      if (!target) return;
      // A creature: gold, and no thump (the swoosh carries it); a Chant: violet, with its sigil ring.
      const creature = !!state.cards[id] && isCreature(state.cards[id]);
      flyCardIn(target, from, n++ * 90, {
        tint: creature ? CREATURE_TINT : CHANT_TINT,
        thump: !creature,
        onLand: (t) => (creature ? settle(t, '240, 207, 115', false) : settle(t, '186, 140, 255', true)),
      });
    });

    if (!was || !forward) return;
    // A Chant flying in from the hand lands first; what it set off follows.
    const after = Math.max(chants.size ? 760 : 0, stageDelay());
    let k = 0;
    entries.forEach((e) => {
      if (!e.item || was.has(e.key)) return;
      const el = rowRef.current?.querySelector<HTMLElement>(`[data-stack-id="${CSS.escape(e.key)}"]`);
      if (!el) return;
      const kind = stackKindOf(state, e.item);
      const tone = TONE[kind];
      const src = boardEl(stackSourceOf(e.item));
      const delay = after + k++ * 520;
      const own = sourceSound(state, stackSourceOf(e.item));
      soundAt(arrivalSound(kind, own), delay);
      if (src) {
        flare(src, tone, delay);
        flyFrom(el, src, delay + 80);
        window.setTimeout(() => settle(el, tone, false), delay + 80 + FLY_MS);
        snapAt(kind, delay + 80 + FLY_MS, own);
        stageUntil(delay + 80 + FLY_MS + 200);
      } else {
        el.animate([{ opacity: 0, transform: 'scale(0.8)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay, easing: 'ease-out', fill: 'backwards' });
        stageUntil(delay + 400);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries]);

  if (!show || !state) return null;
  const top = entries[entries.length - 1];
  const next = top.card ? top.card.name : top.item ? `${stackNameOf(state, top.item)} — ${stackTextOf(state, top.item)}` : '';
  const scale = (SLOT_W * s - 4) / MD_W;
  return (
    <div ref={rootRef} className="stack-line" style={left !== null ? { left } : { visibility: 'hidden' }} role="region" aria-label="The stack">
      <div className="stack-line-plate">
        <span className="stack-line-title">
          The Stack{entries.length > 1 && <span className="stack-line-count">{entries.length}</span>}
        </span>
        <span className="stack-line-next">
          <span className="stack-line-label">{entries.length > 1 ? 'Resolves next: ' : 'Resolving: '}</span>
          {next}
        </span>
      </div>
      <div ref={rowRef} className="stack-line-row">
        {entries.map((e, i) => {
          const n = entries.length - i;
          if (e.item) return <ItemSlot key={e.key} item={e.item} state={state} viewer={viewer} n={n} of={entries.length} />;
          const card = e.card!;
          return (
            <div key={e.key} className={`stack-slot is-spell ${card.owner === viewer ? 'is-mine' : 'is-theirs'}${n === 1 ? ' is-next' : ''}`} data-stack-id={e.key} style={{ ['--fx' as string]: TONE.spell } as CSSProperties}>
              <DraggableCard card={card} size="md" scale={scale} className="stack-card" viewer={viewer} arrowButton />
              <span className="stack-slot-sweep" aria-hidden="true" />
              <Ribbon kind="spell" label={card.type === 'Chant' ? undefined : 'Spell'} />
              <Order n={n} of={entries.length} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
