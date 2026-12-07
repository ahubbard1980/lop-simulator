import { createContext, useContext } from 'react';

// One scale for the whole play surface. Every zone's card size and every
// layout dimension below is a base pixel value multiplied by `s`, and `s`
// comes from the space each player's half actually has (see
// computeBoardLayout). At a 1080p browser window `s` is about 1; a laptop
// shrinks it, a 1440p/4K monitor grows it — so the board fits the window
// instead of overflowing it, and cards stay as large as the room allows.

/** Base card widths (px at s = 1). Heights follow the true card ratio. */
export const BOARD_CARD_W = {
  /** Creatures/relics/enchantments on the field, and the Leylines below them —
   *  one shared size so the two rows read as a matched pair. 125 sits between
   *  the old field (150) and leyline (100) widths, which keeps the board's
   *  total height (and so every other zone's size) about where it was. */
  field: 125,
  leyline: 125,
  hand: 140,
  pile: 134,
} as const;
export type BoardCardKind = keyof typeof BOARD_CARD_W;

/** CardView's 'md' size, which every board card renders from via `scale`. */
export const MD_W = 115;
export const CARD_RATIO = 161 / 115;

// Leyline stacks fan each extra copy out by this much (at the base leyline
// width) — kept proportional to the card so stacks look the same at any scale.
// A little under a third of the card across, so a row of stacks stays
// narrow enough not to need shrinking to fit.
export const LEYLINE_STACK_DX = 40;
export const LEYLINE_STACK_DY = 16;

const PAD = 6; // player-area padding (each edge)
const GAP = 4; // grid gap
const FIELD_ROW_H = BOARD_CARD_W.field * CARD_RATIO + 16;
const LEYLINE_ROW_H = BOARD_CARD_W.leyline * CARD_RATIO + LEYLINE_STACK_DY + 8;
/** How much of a hand card shows above the board's edge at rest. */
const HAND_VISIBLE_H = 90;
const PILE_COL_W = BOARD_CARD_W.pile * 2 + 12;
const LORD_COL_W = 250;
/** The narrowest the field/leyline/hand column should get before the whole board shrinks. */
const MAIN_MIN_W = 700;

const BASE_HALF_H = PAD * 2 + FIELD_ROW_H + LEYLINE_ROW_H + HAND_VISIBLE_H;
const BASE_HALF_W = PAD * 2 + GAP * 2 + PILE_COL_W + LORD_COL_W + MAIN_MIN_W;

const MIN_SCALE = 0.5;
const MAX_SCALE = 1.9;

export interface BoardLayout {
  s: number;
  /** One player's half, in px. */
  halfH: number;
  halfW: number;
  pad: number;
  gap: number;
  fieldRowH: number;
  leylineRowH: number;
  handVisibleH: number;
  pileColW: number;
  lordColW: number;
}

/**
 * How tall a hovered hand card pops out (screen px): most of the half's
 * height, capped so it never dwarfs the board on a very tall window. The
 * hovered Nexus Lord pops out to the same size (LordZoom.tsx).
 */
export function handHoverHeight(layout: BoardLayout): number {
  const cardH = BOARD_CARD_W.hand * layout.s * CARD_RATIO;
  return Math.min(layout.halfH - layout.pad * 2 - 8 * layout.s, cardH * 2.3);
}

export function computeBoardLayout(halfW: number, halfH: number): BoardLayout {
  const raw = Math.min(halfH / BASE_HALF_H, halfW / BASE_HALF_W);
  const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number.isFinite(raw) && raw > 0 ? raw : 1));
  return {
    s,
    halfH,
    halfW,
    pad: PAD * s,
    gap: GAP * s,
    fieldRowH: FIELD_ROW_H * s,
    leylineRowH: LEYLINE_ROW_H * s,
    handVisibleH: HAND_VISIBLE_H * s,
    pileColW: PILE_COL_W * s,
    lordColW: LORD_COL_W * s,
  };
}

export const DEFAULT_BOARD_LAYOUT = computeBoardLayout(BASE_HALF_W, BASE_HALF_H);

export const BoardLayoutContext = createContext<BoardLayout>(DEFAULT_BOARD_LAYOUT);

export function useBoardLayout(): BoardLayout {
  return useContext(BoardLayoutContext);
}

/** CardView `scale` (applied to its 'md' size) for a board card of this kind. */
export function boardCardScale(kind: BoardCardKind, s: number): number {
  return (BOARD_CARD_W[kind] * s) / MD_W;
}

/** The CSS custom properties the board's grid/rows size themselves from. */
export function boardLayoutCssVars(layout: BoardLayout): Record<string, string> {
  const px = (n: number) => `${Math.round(n * 10) / 10}px`;
  return {
    '--bs': String(Math.round(layout.s * 1000) / 1000),
    '--board-pad': px(layout.pad),
    '--board-gap': px(layout.gap),
    '--field-row-h': px(layout.fieldRowH),
    '--leyline-row-h': px(layout.leylineRowH),
    '--hand-visible-h': px(layout.handVisibleH),
    '--pile-col-w': px(layout.pileColW),
    '--lord-col-w': px(layout.lordColW),
  };
}
