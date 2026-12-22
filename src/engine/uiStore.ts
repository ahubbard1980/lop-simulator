import { create } from 'zustand';
import type { PlayerId } from './types';

export interface ContextMenuItem {
  label: string;
  /** Not used by a token row (its Create button calls token.onCreate). */
  onClick?: () => void;
  /** It can't be used now, and why. */
  why?: string;
  danger?: boolean;
  separatorBefore?: boolean;
  /** Renders as a token row instead of a plain item — the token's art, a
   * how-many stepper and a Create button (onCreate replaces onClick). */
  token?: {
    imageUrl?: string;
    /** e.g. "1/1 Chaos token" */
    caption: string;
    defaultCount: number;
    onCreate: (count: number) => void;
  };
  /** Renders as the card's Counters panel (ContextMenu.tsx CounterPanel):
   * a '−  n  +' row for each counter it has, and every counter this match's
   * cards can make (engine/counterKinds.ts) to add with a click. */
  counters?: {
    cardId: string;
    player: PlayerId;
    /** Offered first, e.g. Ascension on a Nexus Lord. */
    first?: string[];
  };
}

/** How a card shows while an ability is being aimed or answered (AbilityPrompt.tsx). */
export interface CardMark {
  /** It can be chosen; it has been; or it's what the other player's ability is aimed at. */
  role: 'legal' | 'picked' | 'target';
  /** How many times it's been chosen, when that can be more than once. */
  n?: number;
  note?: string;
  /** Being chosen to attack or to block: shown as that, not just as "chosen". */
  tone?: 'attack' | 'block';
}

/**
 * Attackers or blockers being chosen, before they're declared
 * (CombatBar.tsx). `picks`: an attacker and the creature it hunts, or null
 * for the enemy; a blocker and the attacker it blocks. `now`: the one just
 * clicked, waiting for its prey or its attacker.
 */
export interface CombatPlan {
  kind: 'attack' | 'block';
  picks: Record<string, string | null>;
  now?: string;
}

/** What an arrow being aimed comes from: something on the stack, else the card itself. */
export interface AimFrom {
  /** Its place on the stack (data-stack-id, components/aim.ts). */
  stack?: string;
  card?: string;
}

/** Why something can't be done, or what to do about it, for a moment (Notice.tsx). */
export interface Notice {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}

interface PeekState {
  player: PlayerId;
  cardIds: string[];
}

interface UIState {
  hoveredCardId: string | null;
  setHoveredCard: (id: string | null) => void;

  /** Whose hand/perspective is currently face-up on screen and whose seat dispatched actions are stamped with. Always 'p1' for local Goldfish; fixed to the network seat for the duration of an online match (see net/matchHandshake.ts). */
  activeViewer: PlayerId;
  setActiveViewer: (p: PlayerId) => void;
  /** This screen plays only its own seat, though no one is online at the other: the tutorial, where the script plays it. */
  soloSeat: boolean;
  setSoloSeat: (solo: boolean) => void;

  expandedZone: { player: PlayerId; zone: 'deck' | 'dustrealm' | 'banished' } | null;
  openZone: (player: PlayerId, zone: 'deck' | 'dustrealm' | 'banished') => void;
  closeZone: () => void;

  /** "Create custom token…" picker — which player the token(s) should belong to. */
  tokenPicker: { player: PlayerId } | null;
  openTokenPicker: (player: PlayerId) => void;
  closeTokenPicker: () => void;

  contextMenu: { x: number; y: number; items: ContextMenuItem[] } | null;
  openContextMenu: (x: number, y: number, items: ContextMenuItem[]) => void;
  closeContextMenu: () => void;

  /** A private "look at top X" peek — only rendered for the viewer who requested it. */
  peek: PeekState | null;
  openPeek: (player: PlayerId, cardIds: string[]) => void;
  closePeek: () => void;

  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;

  /** Cards currently marquee-selected on the board — lets a single drag move the whole group at once. */
  selectedCardIds: Set<string>;
  setSelectedCardIds: (ids: string[]) => void;
  clearSelectedCards: () => void;

  /** Whose Nexus Lord's abilities are open (LordMenu.tsx). */
  lordMenu: PlayerId | null;
  toggleLordMenu: (player: PlayerId) => void;
  closeLordMenu: () => void;

  /** An ability being used, while what it's aimed at is chosen. */
  aiming: { cardId: string; ability: string } | null;
  startAiming: (what: { cardId: string; ability: string }) => void;
  stopAiming: () => void;
  /** The card whose abilities are open (AbilityMenu.tsx). */
  cardMenu: string | null;
  openCardMenu: (cardId: string) => void;
  closeCardMenu: () => void;

  combatPlan: CombatPlan | null;
  setCombatPlan: (plan: CombatPlan | null) => void;

  /** Cards on the board are being chosen for this: an arrow runs from it to the pointer (ArrowLayer.tsx). */
  aimFrom: AimFrom | null;
  setAimFrom: (from: AimFrom | null) => void;

  /** Beside the viewer's Nexus Lord, where combat's buttons go (ActionSlot.tsx). */
  actionSlot: HTMLElement | null;
  setActionSlot: (el: HTMLElement | null) => void;

  notice: Notice | null;
  notify: (text: string, action?: Notice['action']) => void;
  clearNotice: () => void;

  marks: Record<string, CardMark> | null;
  setMarks: (marks: Record<string, CardMark> | null) => void;
}

export const useUIStore = create<UIState>((set) => ({
  hoveredCardId: null,
  setHoveredCard: (id) => set({ hoveredCardId: id }),

  activeViewer: 'p1',
  setActiveViewer: (p) => set({ activeViewer: p }),
  soloSeat: false,
  setSoloSeat: (soloSeat) => set({ soloSeat }),

  expandedZone: null,
  openZone: (player, zone) => set({ expandedZone: { player, zone } }),
  closeZone: () => set({ expandedZone: null }),

  tokenPicker: null,
  openTokenPicker: (player) => set({ tokenPicker: { player } }),
  closeTokenPicker: () => set({ tokenPicker: null }),

  contextMenu: null,
  openContextMenu: (x, y, items) => set({ contextMenu: { x, y, items } }),
  closeContextMenu: () => set({ contextMenu: null }),

  peek: null,
  openPeek: (player, cardIds) => set({ peek: { player, cardIds } }),
  closePeek: () => set({ peek: null }),

  settingsOpen: false,
  setSettingsOpen: (open) => set({ settingsOpen: open }),

  selectedCardIds: new Set(),
  setSelectedCardIds: (ids) => set({ selectedCardIds: new Set(ids) }),
  clearSelectedCards: () => set({ selectedCardIds: new Set() }),

  lordMenu: null,
  toggleLordMenu: (player) => set((s) => ({ lordMenu: s.lordMenu === player ? null : player })),
  closeLordMenu: () => set({ lordMenu: null }),

  aiming: null,
  startAiming: (aiming) => set({ aiming }),
  stopAiming: () => set({ aiming: null }),
  cardMenu: null,
  openCardMenu: (cardId) => set({ cardMenu: cardId }),
  closeCardMenu: () => set({ cardMenu: null }),

  combatPlan: null,
  setCombatPlan: (combatPlan) => set({ combatPlan }),

  aimFrom: null,
  setAimFrom: (aimFrom) => set({ aimFrom }),

  actionSlot: null,
  setActionSlot: (actionSlot) => set({ actionSlot }),

  notice: null,
  notify: (text, action) => set((s) => ({ notice: { id: (s.notice?.id ?? 0) + 1, text, ...(action ? { action } : {}) } })),
  clearNotice: () => set({ notice: null }),

  marks: null,
  setMarks: (marks) => set({ marks }),
}));
