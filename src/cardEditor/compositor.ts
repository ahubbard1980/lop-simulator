// Pure canvas rendering — no React/DOM-lifecycle dependency beyond
// CanvasRenderingContext2D/Image/document.fonts, so this same code draws
// both the live low-res preview (CardEditorCanvas.tsx) and the final
// high-res print/web export ("Mark ready for review" in CardEditor.tsx).

import type { Affinity } from '../data/affinities';

const DPI = 300;
// MakePlayingCards' actual documented minimum upload size for their Poker
// template (confirmed against their own FAQ, not the earlier 744x1038/
// "2.48x3.46in" figure this was originally built against, which turned out
// to be wrong — uploads at that size were smaller than MPC's real upload
// box, so their tool centered the card in blank padding instead of filling
// it). 822x1122px @ 300 DPI ≈ 2.74in x 3.74in, and per MPC's spec that
// breaks down as a 750x1050 (2.5in x 3.5in) trim size with a 36px bleed
// margin on every edge.
const CANVAS_W = 822;
const CANVAS_H = 1122;
// Started as a uniform 4px corner rounding matching the original Canva
// design, applied to the whole composited canvas (see renderCard's clip),
// not just the on-screen <canvas> element's own CSS border-radius — CSS
// rounding is a browser display effect only; it never touched the actual
// pixel data canvas.toBlob()/toDataURL() captures, so every exported/
// downloaded card had hard square corners underneath even though every
// on-screen preview looked rounded. Top and bottom were later split out and
// nudged in opposite directions (top -2px, bottom +2px) per feedback.
const CORNER_RADIUS_TOP = 2;
const CORNER_RADIUS_BOTTOM = 6;

// MPC's own trim/safe-area structure for this canvas — a purely visual
// alignment aid (see CardEditorCanvas.tsx/CardFrameLibrary.tsx's toggleable
// guide overlay), never drawn onto the actual composited card or export.
// Content outside PRINT_TRIM_AREA gets physically cut off during
// production; content between PRINT_TRIM_AREA and PRINT_SAFE_AREA survives
// the cut but sits close enough to the edge to risk looking wrong even if
// it isn't literally trimmed. This applies to *everything* visible on the
// card, including the frame PNG's own baked-in artwork (icons, badges,
// border) — not just this app's own text-field positions.
export const PRINT_TRIM_INSET = 36;
export const PRINT_SAFE_INSET = 72;
export const PRINT_TRIM_AREA: ImageFieldLayout = {
  x: PRINT_TRIM_INSET, y: PRINT_TRIM_INSET, w: CANVAS_W - PRINT_TRIM_INSET * 2, h: CANVAS_H - PRINT_TRIM_INSET * 2,
};
export const PRINT_SAFE_AREA: ImageFieldLayout = {
  x: PRINT_SAFE_INSET, y: PRINT_SAFE_INSET, w: CANVAS_W - PRINT_SAFE_INSET * 2, h: CANVAS_H - PRINT_SAFE_INSET * 2,
};

// Thickness of the black card border, baked into every uploaded frame PNG
// (not drawn by this code) — used only to decide how much of the canvas art
// actually needs to cover (see artSafeArea below). History: 42 (original) ->
// 39 -> 37 (tightened twice, to reach closer to MakePlayingCards' actual
// safe-area boundary). A brief attempt to add 2px back (-> 39) was reverted.
// This only changes artSafeArea's size/position (how much of the canvas the
// frame/art scale up to fill); text positions, the frame element guide, and
// the rarity emblem position are untouched directly — they instead track it
// via FRAME_SCALE below.
const BORDER_INSET = 37;
// The original, pre-padding canvas — kept only to size artSafeArea below at
// the exact same dimensions it's always had (660x954). An earlier version
// of this fix computed artSafeArea as "the new bigger canvas minus
// BORDER_INSET," which sounds equivalent but isn't: that made the fit box
// itself bigger (738x1038), so the frame image's cover-fit scaled UP to
// match — the frame's own baked-in nameplate/plaque/badges rendered
// noticeably larger, while text positions below only shifted by a flat
// translation. The two drifted apart, which is why text ended up clipped
// against the plaque edges. Keeping artSafeArea's *size* fixed and only
// translating its *position* (same PAD_X/PAD_Y as everything else) keeps
// the frame rendering at the exact scale it always has — just recentered —
// so text stays in lockstep with it.
const ORIGINAL_CANVAS_W = 744;
const ORIGINAL_CANVAS_H = 1038;

export interface TextFieldLayout {
  x: number;
  y: number;
  w: number;
  h: number;
  font: string;
  weight: number | string;
  color: string;
  maxFontPx: number;
  minFontPx: number;
  align?: 'left' | 'center' | 'right';
  lineHeightRatio?: number;
  /** Never wraps to a second line (e.g. a nameplate) — shrinks font size
   * until the whole text fits the box's width on one line instead, only
   * falling back to an overflowing single line at minFontPx if it still
   * doesn't fit there. */
  singleLine?: boolean;
  /** Renders the whole field in the italic face (e.g. flavor text). The
   * per-word *asterisk* italic markers in rules text still toggle on top of
   * this, so a field can be italic-by-default and honor inline emphasis. */
  italic?: boolean;
  /** 'middle' centers the wrapped block vertically within the box instead
   * of anchoring it to the top — used by the floating rules boxes, where a
   * box is often taller than its text and top-anchored text reads as
   * "sitting too high" against the banner art. Default 'top'. */
  vAlign?: 'top' | 'middle';
  /** For a one-line nameplate: the capitals sit exactly halfway up the box
   * at whatever size the name shrank to (tails like y and g hang below), and
   * the first letter's own edge, not its blank side margin, meets the box's
   * left edge. */
  centerOnCapitals?: boolean;
}

// Real spec, calibrated against a reference card export (non-Nexus Lord,
// non-Leyline, non-Token layout). Font sizes below are the designer's own
// Canva point sizes converted to pixels at this canvas's 300 DPI
// (px = pt * 300/72) — these are *maximum* sizes; wrapAndFitText shrinks
// them to fit if the text is too long, per spec ("font sizes should reduce
// to fit within the text box"). Positions are read off the reference image
// as fractions of the card, converted to this canvas's pixel space — nudge
// as needed once real cards are checked against print. Cambria isn't a
// Google Font (it's a Microsoft system font); it'll render correctly on
// machines that have it installed (typical on Windows) and fall back to a
// generic serif elsewhere until/unless we self-host the actual font file.
// "Obra Letra" (name) has the same caveat and hasn't been confirmed
// available via Google Fonts at all — same fallback behavior for now.
const PT_TO_PX = 300 / 72;
// The ascended back face's text color — very light gray instead of the
// near-black (#1c1a16) every other template uses, per the designer: the
// back's frame art/plaques are dark, so dark text wouldn't read there.
// Applies to all nlb* fields and to floating-box text on back drafts.
const NL_BACK_TEXT_COLOR = '#e8e8e8';
// How far every position below shifted when the canvas grew from 744x1038
// to 822x1122 (see CANVAS_W/CANVAS_H's own comment) — half the added width
// on x, half the added height on y. A pure translation, not a scale: widths
// and heights are exactly what they always were, so nothing is stretched or
// squished (unlike an earlier version of this fix that scaled x/y and w/h
// independently, very slightly distorting anything meant to be square/round
// like the cost badge and rarity emblem). The design just sits centered in
// a bigger canvas now, with a wider border/bleed margin around the outside.
const PAD_X = (CANVAS_W - 744) / 2; // 39
const PAD_Y = (CANVAS_H - 1038) / 2; // 42
// The frame's cover-fit target (artSafeArea) changes size whenever
// BORDER_INSET moves (744-2*inset x 1038-2*inset, always centered on the
// same canvas center), so the frame itself renders at a slightly different
// scale too — the positions below are scaled around that same fixed center
// by the average of the width/height ratios against the *original* 660x954
// (BORDER_INSET=42) baseline, to stay in lockstep. This is a calculated
// best estimate, not a guaranteed-exact match — the true scale depends on
// which axis the uploaded frame PNG's own aspect ratio makes the binding
// constraint for its cover-fit, which isn't knowable from code. Fine-tune
// via the Text Layout tab if anything's a couple pixels off after this.
const FRAME_SCALE = (670 / 660 + 964 / 954) / 2; // ~1.0128, at BORDER_INSET=37
const CANVAS_CX = CANVAS_W / 2; // 411
const CANVAS_CY = CANVAS_H / 2; // 561
function scaleAroundCenter(x: number, y: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const newW = w * FRAME_SCALE;
  const newH = h * FRAME_SCALE;
  return {
    x: Math.round(CANVAS_CX + (x - CANVAS_CX) * FRAME_SCALE),
    y: Math.round(CANVAS_CY + (y - CANVAS_CY) * FRAME_SCALE),
    w: Math.round(newW),
    h: Math.round(newH),
  };
}
export const CARD_LAYOUT = {
  canvasW: CANVAS_W,
  canvasH: CANVAS_H,
  dpi: DPI,
  name: {
    ...scaleAroundCenter(134 + PAD_X, 83 + PAD_Y, 476, 93),
    font: '"Obra Letra", Cinzel, serif', weight: 700, color: '#1c1a16',
    maxFontPx: Math.round(9 * PT_TO_PX), minFontPx: Math.round(9 * PT_TO_PX * 0.6), align: 'center',
    singleLine: true,
  } satisfies TextFieldLayout,
  // Primary Type + Secondary Type combined into one line ("Creature -
  // Prismari Construct") — see CardTextFields.typeLine; the join happens in
  // the caller (CardEditor.tsx et al.), not here.
  typeLine: {
    ...scaleAroundCenter(60 + PAD_X, 603 + PAD_Y, 625, 42),
    font: '"Noto Serif Devanagari", Georgia, serif', weight: 700, color: '#1c1a16',
    maxFontPx: Math.round(6 * PT_TO_PX), minFontPx: Math.round(6 * PT_TO_PX * 0.6), align: 'center',
  } satisfies TextFieldLayout,
  cost: {
    ...scaleAroundCenter(55 + PAD_X, 151 + PAD_Y, 80, 80),
    font: 'Cambria, Georgia, serif', weight: 700, color: '#1c1a16',
    maxFontPx: Math.round(11.6 * PT_TO_PX), minFontPx: Math.round(11.6 * PT_TO_PX * 0.6), align: 'center',
  } satisfies TextFieldLayout,
  rulesText: {
    ...scaleAroundCenter(52 + PAD_X, 654 + PAD_Y, 640, 208),
    font: '"Noto Serif Devanagari", Georgia, serif', weight: 400, color: '#1c1a16',
    // Default one point larger than the old 7pt; the shrink floor stays at the
    // old 7pt*0.6 so busy cards still fit exactly where they did before.
    maxFontPx: Math.round(8 * PT_TO_PX), minFontPx: Math.round(7 * PT_TO_PX * 0.6), align: 'left',
  } satisfies TextFieldLayout,
  // Used instead of rulesText when flavor text is hidden (see
  // CardDraft.showFlavorText) — extends down to cover the space flavor text
  // would otherwise occupy, since some cards' rules text won't fit both.
  rulesTextExpanded: {
    ...scaleAroundCenter(52 + PAD_X, 654 + PAD_Y, 640, 301),
    font: '"Noto Serif Devanagari", Georgia, serif', weight: 400, color: '#1c1a16',
    maxFontPx: Math.round(8 * PT_TO_PX), minFontPx: Math.round(7 * PT_TO_PX * 0.6), align: 'left',
  } satisfies TextFieldLayout,
  flavorText: {
    ...scaleAroundCenter(52 + PAD_X, 872 + PAD_Y, 640, 83),
    font: '"IM Fell English", Georgia, serif', weight: 400, color: '#1c1a16', italic: true,
    maxFontPx: Math.round(9 * PT_TO_PX), minFontPx: Math.round(9 * PT_TO_PX * 0.6), align: 'left',
  } satisfies TextFieldLayout,
  // Power/toughness are separate badges (sword/shield icon baked into the
  // frame, number drawn here just right of the icon) — not a combined
  // "P/T" string in one shared box.
  power: {
    ...scaleAroundCenter(97 + PAD_X, 945 + PAD_Y, 60, 62),
    font: 'Cambria, Georgia, serif', weight: 700, color: '#1c1a16',
    maxFontPx: Math.round(10 * PT_TO_PX), minFontPx: Math.round(10 * PT_TO_PX * 0.6), align: 'center',
  } satisfies TextFieldLayout,
  toughness: {
    ...scaleAroundCenter(588 + PAD_X, 945 + PAD_Y, 60, 62),
    font: 'Cambria, Georgia, serif', weight: 700, color: '#1c1a16',
    maxFontPx: Math.round(10 * PT_TO_PX), minFontPx: Math.round(10 * PT_TO_PX * 0.6), align: 'center',
  } satisfies TextFieldLayout,
  // Credited next to the paintbrush icon baked into the frame — rough
  // starting position, nudge into place via the Text Layout tab once you
  // can see where that icon actually sits on a real frame.
  artist: {
    ...scaleAroundCenter(280 + PAD_X, 1012 + PAD_Y, 250, 18),
    font: '"Noto Serif Devanagari", Georgia, serif', weight: 400, color: '#ffffff',
    maxFontPx: Math.round(4 * PT_TO_PX), minFontPx: Math.round(4 * PT_TO_PX * 0.6), align: 'left',
  } satisfies TextFieldLayout,
  // "TM & C 2025 Nexus Forge"-style boilerplate — same rough-guess status as
  // artist above.
  copyright: {
    ...scaleAroundCenter(52 + PAD_X, 1012 + PAD_Y, 280, 18),
    font: '"Noto Serif Devanagari", Georgia, serif', weight: 400, color: '#ffffff',
    maxFontPx: Math.round(4 * PT_TO_PX), minFontPx: Math.round(4 * PT_TO_PX * 0.6), align: 'right',
  } satisfies TextFieldLayout,
  // Where the set+rarity emblem (see rarityEmblems.ts) sits on the frame —
  // bottom-center, inline with the artist/copyright text row, small icon
  // size. This default can be overridden (see setRarityEmblemLayoutOverride
  // below) via RarityEmblemLibrary.tsx's drag/resize nudger — same
  // rough-guess-until-nudged status as everything else in this object. Cards
  // with no rarity (basic Leylines, Tokens) simply skip drawing anything here.
  rarityEmblem: {
    ...scaleAroundCenter(354 + PAD_X, 997 + PAD_Y, 36, 36),
  } satisfies ImageFieldLayout,
  // ---- Nexus Lord template fields (full-bleed frame class) ----
  // A completely different card layout from everything above: no black
  // border (art and frame both cover-fit the entire bleed canvas — see
  // RenderCardInput.fullBleed), no type line, no cost, no rarity emblem.
  // Defaults below were pixel-measured off the designer's 1500x2100
  // reference export ("Nexus Lord Chaos Front.png") and mapped into this
  // canvas through the same cover-fit transform drawCardFrame applies to
  // that file (scale 822/1500 = 0.548, then y - 14.4 for the height
  // overflow cover-fit crops evenly top/bottom). Same rough-until-nudged
  // status as every other default here — fine-tune via the Text Layout tab.
  nlName: {
    x: 159, y: 114, w: 438, h: 50,
    font: '"Obra Letra", Cinzel, serif', weight: 700, color: '#1c1a16',
    maxFontPx: Math.round(9.5 * PT_TO_PX), minFontPx: Math.round(9.5 * PT_TO_PX * 0.6), align: 'left',
    singleLine: true, centerOnCapitals: true,
  } satisfies TextFieldLayout,
  // The three stat values, drawn centered in the value circles stacked at
  // the frame's bottom-left (top to bottom: Intelligence, Leadership,
  // Health — matching the uploaded stat icons in the smaller circles beside
  // them; see the nl*Icon fields below).
  nlIntelligence: {
    x: 148, y: 815, w: 43, h: 43,
    font: 'Cinzel, Georgia, serif', weight: 700, color: '#1c1a16',
    maxFontPx: Math.round(11.6 * PT_TO_PX), minFontPx: Math.round(11.6 * PT_TO_PX * 0.6), align: 'center',
    singleLine: true,
  } satisfies TextFieldLayout,
  nlLeadership: {
    x: 147, y: 897, w: 43, h: 43,
    font: 'Cinzel, Georgia, serif', weight: 700, color: '#1c1a16',
    maxFontPx: Math.round(11.6 * PT_TO_PX), minFontPx: Math.round(11.6 * PT_TO_PX * 0.6), align: 'center',
    singleLine: true,
  } satisfies TextFieldLayout,
  // Wider than the other two stat boxes (still centered on its circle) —
  // health is routinely two digits ("20") where Int/Ldr are one, and
  // shrink-to-fit is width-bound in a square box for two digits, which
  // rendered health visibly smaller than its siblings. The extra width
  // lets "20" fit at the same height-bound size single digits get.
  nlHealth: {
    x: 141, y: 979, w: 57, h: 43,
    font: 'Cinzel, Georgia, serif', weight: 700, color: '#1c1a16',
    maxFontPx: Math.round(11.6 * PT_TO_PX), minFontPx: Math.round(11.6 * PT_TO_PX * 0.6), align: 'center',
    singleLine: true,
  } satisfies TextFieldLayout,
  // The fixed bottom plaque. The floating/adjustable mid-card ability boxes
  // from the reference design are a separate, not-yet-built feature — this
  // is only the always-present bar along the card's bottom edge.
  nlRulesText: {
    x: 230, y: 918, w: 460, h: 87,
    font: '"Noto Serif Devanagari", Georgia, serif', weight: 400, color: '#1c1a16',
    maxFontPx: Math.round(7 * PT_TO_PX), minFontPx: Math.round(7 * PT_TO_PX * 0.6), align: 'center',
  } satisfies TextFieldLayout,
  // The three stat *icons* (book/crown/heart) drawn in the smaller circles
  // left of the value circles — uploaded images (see net/nlStatIcons.ts and
  // Frame Library's Stat Icons panel), not text, but modeled as layout
  // fields so the Text Layout tab's drag/nudge/persist machinery applies to
  // them unchanged. Only x/y/w/h matter; the font-ish fields below are
  // dead weight the TextFieldLayout shape requires. Icons draw contain-fit
  // centered within these boxes (see drawNexusLordStatIcons) — sized here
  // to ~60% of the circle interior (the glyph floats inside the circle,
  // per the reference mocks), centered on each circle's own center.
  nlIntelligenceIcon: {
    x: 80, y: 826, w: 34, h: 34,
    font: 'serif', weight: 400, color: '#000000', maxFontPx: 1, minFontPx: 1,
  } satisfies TextFieldLayout,
  nlLeadershipIcon: {
    x: 80, y: 903, w: 34, h: 34,
    font: 'serif', weight: 400, color: '#000000', maxFontPx: 1, minFontPx: 1,
  } satisfies TextFieldLayout,
  nlHealthIcon: {
    x: 80, y: 983, w: 34, h: 34,
    font: 'serif', weight: 400, color: '#000000', maxFontPx: 1, minFontPx: 1,
  } satisfies TextFieldLayout,
  // ---- Nexus Lord BACK face (ascended side) ----
  // Its own complete field set rather than reusing the front's: the back
  // frame adds a fourth stat circle (Attack) which can shift every other
  // element's position, and each affinity's back frame is its own upload —
  // so the two faces tune independently. Defaults start as copies of the
  // front's positions with Attack slotted one circle-step above
  // Intelligence; drag into place against the real back frame via the Text
  // Layout tab once it's uploaded. Text is very light gray (see
  // NL_BACK_TEXT_COLOR) rather than the near-black every other template
  // uses — the ascended side's frame art is dark.
  nlbName: {
    x: 159, y: 114, w: 438, h: 50,
    font: '"Obra Letra", Cinzel, serif', weight: 700, color: NL_BACK_TEXT_COLOR,
    maxFontPx: Math.round(9.5 * PT_TO_PX), minFontPx: Math.round(9.5 * PT_TO_PX * 0.6), align: 'left',
    singleLine: true, centerOnCapitals: true,
  } satisfies TextFieldLayout,
  nlbAttack: {
    x: 148, y: 733, w: 43, h: 43,
    font: 'Cinzel, Georgia, serif', weight: 700, color: NL_BACK_TEXT_COLOR,
    maxFontPx: Math.round(11.6 * PT_TO_PX), minFontPx: Math.round(11.6 * PT_TO_PX * 0.6), align: 'center',
    singleLine: true,
  } satisfies TextFieldLayout,
  nlbIntelligence: {
    x: 148, y: 815, w: 43, h: 43,
    font: 'Cinzel, Georgia, serif', weight: 700, color: NL_BACK_TEXT_COLOR,
    maxFontPx: Math.round(11.6 * PT_TO_PX), minFontPx: Math.round(11.6 * PT_TO_PX * 0.6), align: 'center',
    singleLine: true,
  } satisfies TextFieldLayout,
  nlbLeadership: {
    x: 147, y: 897, w: 43, h: 43,
    font: 'Cinzel, Georgia, serif', weight: 700, color: NL_BACK_TEXT_COLOR,
    maxFontPx: Math.round(11.6 * PT_TO_PX), minFontPx: Math.round(11.6 * PT_TO_PX * 0.6), align: 'center',
    singleLine: true,
  } satisfies TextFieldLayout,
  // Wider than square for the same two-digit reason as the front's health.
  nlbHealth: {
    x: 141, y: 979, w: 57, h: 43,
    font: 'Cinzel, Georgia, serif', weight: 700, color: NL_BACK_TEXT_COLOR,
    maxFontPx: Math.round(11.6 * PT_TO_PX), minFontPx: Math.round(11.6 * PT_TO_PX * 0.6), align: 'center',
    singleLine: true,
  } satisfies TextFieldLayout,
  nlbRulesText: {
    x: 230, y: 918, w: 460, h: 87,
    font: '"Noto Serif Devanagari", Georgia, serif', weight: 400, color: NL_BACK_TEXT_COLOR,
    maxFontPx: Math.round(7 * PT_TO_PX), minFontPx: Math.round(7 * PT_TO_PX * 0.6), align: 'center',
  } satisfies TextFieldLayout,
  nlbAttackIcon: {
    x: 80, y: 744, w: 34, h: 34,
    font: 'serif', weight: 400, color: '#000000', maxFontPx: 1, minFontPx: 1,
  } satisfies TextFieldLayout,
  nlbIntelligenceIcon: {
    x: 80, y: 826, w: 34, h: 34,
    font: 'serif', weight: 400, color: '#000000', maxFontPx: 1, minFontPx: 1,
  } satisfies TextFieldLayout,
  nlbLeadershipIcon: {
    x: 80, y: 903, w: 34, h: 34,
    font: 'serif', weight: 400, color: '#000000', maxFontPx: 1, minFontPx: 1,
  } satisfies TextFieldLayout,
  nlbHealthIcon: {
    x: 80, y: 983, w: 34, h: 34,
    font: 'serif', weight: 400, color: '#000000', maxFontPx: 1, minFontPx: 1,
  } satisfies TextFieldLayout,
  // Pseudo-fields — never drawn; `y` carries the floating-box stack's
  // anchor offset per face (see the TextFieldName union's comment). Base is
  // 0 = the plain computed anchor; per-affinity overrides carry each
  // frame's admin-nudged value.
  nlBoxAnchor: {
    x: 0, y: 0, w: 0, h: 0,
    font: 'serif', weight: 400, color: '#000000', maxFontPx: 1, minFontPx: 1,
  } satisfies TextFieldLayout,
  nlbBoxAnchor: {
    x: 0, y: 0, w: 0, h: 0,
    font: 'serif', weight: 400, color: '#000000', maxFontPx: 1, minFontPx: 1,
  } satisfies TextFieldLayout,
  // The area inside the black border — art's cover/contain fit targets this
  // instead of the full bleed canvas, so it isn't forced to needlessly crop
  // in to cover a border zone the opaque frame border hides anyway. Art still
  // draws (and can be panned) across the full canvas underneath the border,
  // just isn't required to reach past this box to count as "fully covering."
  artSafeArea: {
    x: BORDER_INSET + PAD_X, y: BORDER_INSET + PAD_Y,
    w: ORIGINAL_CANVAS_W - BORDER_INSET * 2, h: ORIGINAL_CANVAS_H - BORDER_INSET * 2,
  } satisfies ImageFieldLayout,
};

// Full-bleed templates (Nexus Lord) have no black border reserving canvas
// margin — art and frame both fit/clip against the entire canvas, so the
// frame's own baked-in margin (the reference exports carry ~66 canvas px of
// art-only margin around the decorative border) lands in the bleed/safe
// zone exactly as designed instead of being doubly inset.
export const FULL_BLEED_ART_AREA: ImageFieldLayout = { x: 0, y: 0, w: CANVAS_W, h: CANVAS_H };
export function getArtSafeArea(fullBleed: boolean | undefined): ImageFieldLayout {
  return fullBleed ? FULL_BLEED_ART_AREA : CARD_LAYOUT.artSafeArea;
}

export interface ImageFieldLayout {
  x: number;
  y: number;
  w: number;
  h: number;
}

// The text fields whose geometry (x/y/w/h only — font/color/etc. stay
// hardcoded) can be nudged live and persisted via the Text Layout tab (see
// TextLayoutEditor.tsx + net/cardTextLayout.ts), instead of round-tripping
// pixel guesses through code edits like the initial calibration did.
export type LayoutTextFieldName =
  | 'name'
  | 'typeLine'
  | 'cost'
  | 'rulesText'
  | 'rulesTextExpanded'
  | 'flavorText'
  | 'power'
  | 'toughness'
  | 'artist'
  | 'copyright'
  | 'nlName'
  | 'nlIntelligence'
  | 'nlLeadership'
  | 'nlHealth'
  | 'nlRulesText'
  | 'nlIntelligenceIcon'
  | 'nlLeadershipIcon'
  | 'nlHealthIcon'
  | 'nlbName'
  | 'nlbAttack'
  | 'nlbIntelligence'
  | 'nlbLeadership'
  | 'nlbHealth'
  | 'nlbRulesText'
  | 'nlbAttackIcon'
  | 'nlbIntelligenceIcon'
  | 'nlbLeadershipIcon'
  | 'nlbHealthIcon'
  // Pseudo-fields (one per NL face): not drawn and not listed in any
  // field-name array — they exist so the floating-box stack's anchor
  // offset can persist through the same per-affinity geometry tier as real
  // fields. Only `y` is meaningful (the offset, positive = stack lower).
  | 'nlBoxAnchor'
  | 'nlbBoxAnchor';

// Class-variant regular templates: the Leyline / Non-basic Leyline / Token
// frame classes draw the exact same regular card shape (same fields, fonts,
// wrap behavior), but their frame art positions the plates differently, so
// each gets its own overrideable copy of the regular field set. Variant
// fields have NO hardcoded CARD_LAYOUT entry — styling comes from the
// regular field they shadow, and geometry resolution falls through to that
// base field's own resolution (its overrides included, see
// getTextFieldGeometry), so an untouched variant field keeps tracking the
// tuned regular layout until it's specifically nudged in the Text Layout
// tab. Values intentionally match the CardFrameClass names so cardClassOf's
// result can select the template directly.
export type VariantTemplate = 'leyline' | 'nonbasicLeyline' | 'token' | 'noncreatureToken';
export function isVariantTemplate(t: string | undefined): t is VariantTemplate {
  return t === 'leyline' || t === 'nonbasicLeyline' || t === 'token' || t === 'noncreatureToken';
}
export const VARIANT_TEMPLATE_LABELS: Record<VariantTemplate, string> = {
  leyline: 'Leyline',
  nonbasicLeyline: 'Non-basic Leyline',
  token: 'Creature Token',
  noncreatureToken: 'Non-creature Token',
};
const VARIANT_FIELD_PREFIX: Record<VariantTemplate, string> = {
  leyline: 'ley',
  nonbasicLeyline: 'nbley',
  token: 'tok',
  noncreatureToken: 'nctok',
};
// Leylines and non-creature tokens never carry power/toughness (their
// taxonomy types aren't creature types), so their variant sets omit those
// two; creature tokens are creature-shaped and keep them.
type NoncreatureVariantBase = 'name' | 'typeLine' | 'cost' | 'rulesText' | 'rulesTextExpanded' | 'flavorText' | 'artist' | 'copyright';
type TokenVariantBase = NoncreatureVariantBase | 'power' | 'toughness';
export type TextFieldName =
  | LayoutTextFieldName
  | `ley${Capitalize<NoncreatureVariantBase>}`
  | `nbley${Capitalize<NoncreatureVariantBase>}`
  | `tok${Capitalize<TokenVariantBase>}`
  | `nctok${Capitalize<NoncreatureVariantBase>}`;

const variantFieldBaseMap = new Map<TextFieldName, LayoutTextFieldName>();
const variantFieldTemplateMap = new Map<TextFieldName, VariantTemplate>();
function registerVariantFields(template: VariantTemplate, bases: LayoutTextFieldName[]): TextFieldName[] {
  return bases.map((base) => {
    const name = `${VARIANT_FIELD_PREFIX[template]}${base[0].toUpperCase()}${base.slice(1)}` as TextFieldName;
    variantFieldBaseMap.set(name, base);
    variantFieldTemplateMap.set(name, template);
    return name;
  });
}
const NONCREATURE_VARIANT_BASES: LayoutTextFieldName[] = [
  'name',
  'typeLine',
  'cost',
  'rulesText',
  'rulesTextExpanded',
  'flavorText',
  'artist',
  'copyright',
];
const TOKEN_VARIANT_BASES: LayoutTextFieldName[] = [
  'name',
  'typeLine',
  'cost',
  'rulesText',
  'rulesTextExpanded',
  'flavorText',
  'power',
  'toughness',
  'artist',
  'copyright',
];
export const LEYLINE_TEXT_FIELD_NAMES: TextFieldName[] = registerVariantFields('leyline', NONCREATURE_VARIANT_BASES);
export const NONBASIC_LEYLINE_TEXT_FIELD_NAMES: TextFieldName[] = registerVariantFields('nonbasicLeyline', NONCREATURE_VARIANT_BASES);
export const TOKEN_TEXT_FIELD_NAMES: TextFieldName[] = registerVariantFields('token', TOKEN_VARIANT_BASES);
export const NONCREATURE_TOKEN_TEXT_FIELD_NAMES: TextFieldName[] = registerVariantFields('noncreatureToken', NONCREATURE_VARIANT_BASES);
export const VARIANT_TEXT_FIELD_NAMES_BY_TEMPLATE: Record<VariantTemplate, TextFieldName[]> = {
  leyline: LEYLINE_TEXT_FIELD_NAMES,
  nonbasicLeyline: NONBASIC_LEYLINE_TEXT_FIELD_NAMES,
  token: TOKEN_TEXT_FIELD_NAMES,
  noncreatureToken: NONCREATURE_TOKEN_TEXT_FIELD_NAMES,
};
/** The regular field a variant field shadows, or undefined for real fields. */
export function variantBaseField(name: TextFieldName): LayoutTextFieldName | undefined {
  return variantFieldBaseMap.get(name);
}
/** Which variant template a variant field belongs to (undefined otherwise). */
export function variantTemplateOfField(name: TextFieldName): VariantTemplate | undefined {
  return variantFieldTemplateMap.get(name);
}
/** The variant field to draw a base field through — falls back to the base
 * name itself when the template's set doesn't include that field (e.g. a
 * leyline draft somehow carrying power), so drawing never dereferences a
 * field that was never registered. */
export function variantTextFieldName(template: VariantTemplate, base: LayoutTextFieldName): TextFieldName {
  const name = `${VARIANT_FIELD_PREFIX[template]}${base[0].toUpperCase()}${base.slice(1)}` as TextFieldName;
  return variantFieldBaseMap.has(name) ? name : base;
}
// Split by template so UIs that iterate fields (TextLayoutEditor's picker,
// CardFrameLibrary's guide overlay) can show the set that matches the frame
// being previewed instead of overlaying both templates' boxes at once.
export const REGULAR_TEXT_FIELD_NAMES: TextFieldName[] = [
  'name',
  'typeLine',
  'cost',
  'rulesText',
  'rulesTextExpanded',
  'flavorText',
  'power',
  'toughness',
  'artist',
  'copyright',
];
export const NEXUS_LORD_TEXT_FIELD_NAMES: TextFieldName[] = [
  'nlName',
  'nlIntelligence',
  'nlLeadership',
  'nlHealth',
  'nlRulesText',
  'nlIntelligenceIcon',
  'nlLeadershipIcon',
  'nlHealthIcon',
];
export const NEXUS_LORD_BACK_TEXT_FIELD_NAMES: TextFieldName[] = [
  'nlbName',
  'nlbIntelligence',
  'nlbLeadership',
  'nlbHealth',
  'nlbRulesText',
  'nlbIntelligenceIcon',
  'nlbLeadershipIcon',
  'nlbHealthIcon',
];
export const TEXT_FIELD_NAMES: TextFieldName[] = [
  ...REGULAR_TEXT_FIELD_NAMES,
  ...LEYLINE_TEXT_FIELD_NAMES,
  ...NONBASIC_LEYLINE_TEXT_FIELD_NAMES,
  ...TOKEN_TEXT_FIELD_NAMES,
  ...NONCREATURE_TOKEN_TEXT_FIELD_NAMES,
  ...NEXUS_LORD_TEXT_FIELD_NAMES,
  ...NEXUS_LORD_BACK_TEXT_FIELD_NAMES,
];

// lineHeightRatio is included so it can be nudged/persisted alongside
// position/size via the same override system (see TextLayoutEditor.tsx's
// Line Spacing slider) — optional since most fields never need their own
// (falls back to DEFAULT_LINE_HEIGHT_RATIO, see wrapAndFitText).
type TextFieldGeometry = Pick<TextFieldLayout, 'x' | 'y' | 'w' | 'h' | 'lineHeightRatio'>;

// Applied on top of CARD_LAYOUT's hardcoded defaults — populated once at
// app start from the DB (see CardEditor.tsx) so every render (live preview,
// Mark Ready export) picks up whatever's been nudged/saved, not just
// whichever component happens to be showing the Text Layout tab.
const textLayoutOverrides: Partial<Record<TextFieldName, TextFieldGeometry>> = {};

// A second, optional tier on top of the global override above — some
// affinities' frame art (e.g. a wider/taller nameplate) needs its own text
// position, but most fields are the same across every affinity, so this
// only holds the affinities that actually needed a per-affinity nudge
// rather than requiring all 5 to be set for every field. Falls back to the
// global override (then the CARD_LAYOUT default) when no affinity-specific
// entry exists for a given (field, affinity) pair. Keyed by a flat
// "affinity:field" string rather than a nested object so the same
// replace-not-merge reset logic as textLayoutOverrides applies cleanly.
const affinityTextLayoutOverrides: Partial<Record<string, TextFieldGeometry>> = {};
export const affinityTextLayoutKey = (name: TextFieldName, affinity: Affinity) => `${affinity}:${name}`;

// Replaces the whole override set rather than merging into it — callers
// always pass the complete, currently-authoritative set of overrides (the
// full DB fetch, or TextLayoutEditor's full allGeometry state), so a field
// that no longer has a row in card_text_layout (e.g. just reset to default)
// must actually clear here too. A merge-only Object.assign previously left
// stale entries in place forever once set, causing the Cards tab (which
// re-fetches on every activation) to keep showing an old position after a
// reset or after a field was overridden earlier in the session and later
// removed.
export function setTextLayoutOverrides(overrides: Partial<Record<TextFieldName, TextFieldGeometry>>): void {
  (Object.keys(textLayoutOverrides) as TextFieldName[]).forEach((key) => {
    delete textLayoutOverrides[key];
  });
  Object.assign(textLayoutOverrides, overrides);
}

// Patches a single field's global override in place, leaving every other
// field's already-loaded override untouched — unlike setTextLayoutOverrides
// above (which intentionally replaces the whole set for a full DB sync),
// this is for a one-off live edit from somewhere that only knows about one
// field, e.g. CardEditor.tsx's Rules Text panel's own Line Spacing slider,
// which shouldn't have to reconstruct/pass every other field's geometry
// just to change its own.
export function updateTextLayoutOverride(name: TextFieldName, geometry: TextFieldGeometry): void {
  textLayoutOverrides[name] = geometry;
}

// Patches one (field, affinity) override in place — the per-affinity
// sibling of updateTextLayoutOverride above, for one-off live edits (e.g.
// the Card Editor's floating-box Stack anchor nudger) that shouldn't have
// to reconstruct the whole override set.
export function updateAffinityTextLayoutOverride(name: TextFieldName, affinity: Affinity, geometry: TextFieldGeometry): void {
  affinityTextLayoutOverrides[affinityTextLayoutKey(name, affinity)] = geometry;
}

// Same replace-not-merge semantics, for the per-affinity tier.
export function setAffinityTextLayoutOverrides(overrides: Partial<Record<string, TextFieldGeometry>>): void {
  Object.keys(affinityTextLayoutOverrides).forEach((key) => {
    delete affinityTextLayoutOverrides[key];
  });
  Object.assign(affinityTextLayoutOverrides, overrides);
}

export function getTextFieldGeometry(name: TextFieldName, affinity?: Affinity): TextFieldGeometry {
  // Variant fields (Leyline/Non-basic Leyline/Token copies of the regular
  // set) have no hardcoded default of their own: their own overrides win
  // when present, otherwise resolution falls all the way through to the
  // regular field they shadow — overrides included — so an untouched
  // variant keeps tracking the tuned regular layout.
  const variantBase = variantFieldBaseMap.get(name);
  if (variantBase) {
    const own = (affinity ? affinityTextLayoutOverrides[affinityTextLayoutKey(name, affinity)] : undefined) ?? textLayoutOverrides[name];
    return own ?? getTextFieldGeometry(variantBase, affinity);
  }
  const base = CARD_LAYOUT[name as LayoutTextFieldName];
  const globalOverride = textLayoutOverrides[name] ?? { x: base.x, y: base.y, w: base.w, h: base.h };
  if (!affinity) return globalOverride;
  return affinityTextLayoutOverrides[affinityTextLayoutKey(name, affinity)] ?? globalOverride;
}

function getTextFieldLayout(name: TextFieldName, affinity?: Affinity): TextFieldLayout {
  // Styling (font/color/align) always comes from the concrete field —
  // variant fields borrow their base regular field's.
  const styleSource = variantFieldBaseMap.get(name) ?? (name as LayoutTextFieldName);
  return { ...CARD_LAYOUT[styleSource], ...getTextFieldGeometry(name, affinity) };
}

// A single, real (not guide-only) override for CARD_LAYOUT.rarityEmblem —
// one shared position/size for every set+rarity emblem, adjustable via
// RarityEmblemLibrary.tsx's drag/resize nudger. Unlike frame elements below,
// this genuinely feeds drawRarityEmblem/renderCard.
let rarityEmblemLayoutOverride: ImageFieldLayout | null = null;

export function setRarityEmblemLayoutOverride(override: ImageFieldLayout | null): void {
  rarityEmblemLayoutOverride = override;
}

export function getRarityEmblemLayout(): ImageFieldLayout {
  return rarityEmblemLayoutOverride ?? CARD_LAYOUT.rarityEmblem;
}

// Reference outlines for the frame PNG's own graphic elements — NOT where
// text is drawn (see TextFieldName above for that). Text boxes are sized to
// fit shrink-to-fit text with padding, so they don't line up with the
// visual edges of the nameplate ribbon / cost coin / rules plaque / P&T
// badges baked into each affinity's uploaded frame image. This is purely a
// CardFrameLibrary.tsx alignment aid — never drawn onto the actual
// composited card — so the admin can line up a new affinity's frame art
// against a shared reference instead of eyeballing it against another
// affinity's already-uploaded frame.
export type FrameElementName = 'nameplate' | 'costCircle' | 'rulesTextBox' | 'powerBox' | 'toughnessBox';
export const FRAME_ELEMENT_NAMES: FrameElementName[] = ['nameplate', 'costCircle', 'rulesTextBox', 'powerBox', 'toughnessBox'];

// Rough starting boxes only, traced by eye off a screenshot of a reference
// render (not the source file itself — see CardFrameLibrary.tsx's guide
// tool comment) — still expect a few pixels of error; drag these into exact
// place via that tool against a real, already-aligned frame before trusting
// them for cross-affinity alignment.
export const FRAME_ELEMENT_LAYOUT: Record<FrameElementName, ImageFieldLayout> = {
  nameplate: scaleAroundCenter(104 + PAD_X, 36 + PAD_Y, 536, 88),
  costCircle: scaleAroundCenter(28 + PAD_X, 120 + PAD_Y, 138, 139),
  rulesTextBox: scaleAroundCenter(52 + PAD_X, 579 + PAD_Y, 640, 350),
  powerBox: scaleAroundCenter(52 + PAD_X, 887 + PAD_Y, 126, 104),
  toughnessBox: scaleAroundCenter(566 + PAD_X, 887 + PAD_Y, 126, 104),
};

// Same replace-not-merge semantics as setTextLayoutOverrides — see its
// comment for why merging would leave stale entries behind after a reset.
const frameElementOverrides: Partial<Record<FrameElementName, ImageFieldLayout>> = {};

export function setFrameElementOverrides(overrides: Partial<Record<FrameElementName, ImageFieldLayout>>): void {
  (Object.keys(frameElementOverrides) as FrameElementName[]).forEach((key) => {
    delete frameElementOverrides[key];
  });
  Object.assign(frameElementOverrides, overrides);
}

export function getFrameElementGeometry(name: FrameElementName): ImageFieldLayout {
  return frameElementOverrides[name] ?? FRAME_ELEMENT_LAYOUT[name];
}

function coverScale(imgW: number, imgH: number, boxW: number, boxH: number): number {
  return Math.max(boxW / imgW, boxH / imgH);
}

// Art sits behind the frame (drawn after, see renderCard), which overlays
// its border/plaques on top with a mostly-transparent center so the art
// shows through. No per-frame art-window rect: offsetX/offsetY pan from
// center, userScale multiplies the "cover" fit (1.0 = tightest crop that
// still fills fitBox) — callers may allow userScale below 1 to show more of
// the source image at the cost of leaving gaps at the edges (see
// CardEditorCanvas.tsx's MIN_ZOOM). fitBox is the *safe area inside the
// border* (CARD_LAYOUT.artSafeArea) — art is both fit to AND clipped to this
// same box, so it can never visibly extend into the border zone even if a
// frame's own border art isn't fully opaque everywhere. The border zone
// itself is still covered by the frame image's overflow (see
// drawCardFrame), just never by art underneath it.
export function drawCardArt(
  ctx: CanvasRenderingContext2D,
  artImage: HTMLImageElement,
  offsetX: number,
  offsetY: number,
  userScale: number,
  fitBox: ImageFieldLayout,
): void {
  const base = coverScale(artImage.naturalWidth, artImage.naturalHeight, fitBox.w, fitBox.h);
  const scale = base * userScale;
  const drawW = artImage.naturalWidth * scale;
  const drawH = artImage.naturalHeight * scale;
  const drawX = fitBox.x + fitBox.w / 2 - drawW / 2 + offsetX;
  const drawY = fitBox.y + fitBox.h / 2 - drawH / 2 + offsetY;
  ctx.save();
  ctx.beginPath();
  ctx.rect(fitBox.x, fitBox.y, fitBox.w, fitBox.h);
  ctx.clip();
  ctx.drawImage(artImage, drawX, drawY, drawW, drawH);
  ctx.restore();
}

// The frame PNG (border + plaques + mostly-transparent center) is
// cover-fit to the same safe area art targets, not stretched to exactly
// canvasW x canvasH — a frame exported at a slightly different aspect ratio
// than the canonical canvas would otherwise warp. Cover-fit keeps it
// undistorted and still reaches the true edge naturally (the overflow past
// the safe area lands in the border zone, same clip-to-full-canvas pattern
// as drawCardArt). Centered by default; offsetX/offsetY (see CardFrame's
// own fields) is a small manual nudge to correct for a source file whose
// content isn't perfectly centered within its own canvas — a cover-fit
// alone can only center the *file*, not artwork that's off-center inside it.
// Frame PNGs arrive in two export formats, and which one a file is decides
// what it gets fit to. The original regular (creature/noncreature) frames
// run their artwork to the file's own edges and are fit into the inset
// artSafeArea. Full-card PSD exports — every Leyline/Token/Nexus Lord frame,
// and the newer regular frames too — carry the whole card's footprint, with
// a transparent margin on every side that IS the black border/bleed zone;
// fitting one of those into the inset box shrinks every element by that
// margin. So the format is read off the file rather than assumed from its
// class: a clear transparent margin on all four sides means a full-card
// export. Margins measured on the real files: legacy regular frames <1.5%
// on at least one side, full-card exports ~7-9% on every side.
const FULL_CARD_EXPORT_MIN_MARGIN = 0.03;
const FULL_CARD_EXPORT_SAMPLE_W = 200;
const fullCardExportCache = new WeakMap<HTMLImageElement, boolean>();

export function isFullCardFrameExport(img: HTMLImageElement): boolean {
  const cached = fullCardExportCache.get(img);
  if (cached !== undefined) return cached;
  let result = false;
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (w > 0 && h > 0) {
    // A downscaled copy is plenty to locate a margin several percent wide,
    // and keeps this cheap for the multi-megapixel frame files.
    const sw = FULL_CARD_EXPORT_SAMPLE_W;
    const sh = Math.max(1, Math.round((h * sw) / w));
    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(img, 0, 0, sw, sh);
      try {
        const data = ctx.getImageData(0, 0, sw, sh).data;
        let minX = sw;
        let minY = sh;
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < sh; y += 1) {
          for (let x = 0; x < sw; x += 1) {
            if (data[(y * sw + x) * 4 + 3] > 16) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        if (maxX >= 0) {
          const margin = Math.min(minX / sw, (sw - 1 - maxX) / sw, minY / sh, (sh - 1 - maxY) / sh);
          result = margin > FULL_CARD_EXPORT_MIN_MARGIN;
        }
      } catch {
        // Tainted canvas (shouldn't happen — loadImage sets crossOrigin) —
        // keep the legacy inset fit rather than crash the render.
      }
    }
  }
  fullCardExportCache.set(img, result);
  return result;
}

export function drawCardFrame(
  ctx: CanvasRenderingContext2D,
  frameImage: HTMLImageElement,
  offsetX: number,
  offsetY: number,
  fitBox: ImageFieldLayout,
  clipW: number,
  clipH: number,
): void {
  const scale = coverScale(frameImage.naturalWidth, frameImage.naturalHeight, fitBox.w, fitBox.h);
  const drawW = frameImage.naturalWidth * scale;
  const drawH = frameImage.naturalHeight * scale;
  const drawX = fitBox.x + fitBox.w / 2 - drawW / 2 + offsetX;
  const drawY = fitBox.y + fitBox.h / 2 - drawH / 2 + offsetY;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, clipW, clipH);
  ctx.clip();
  ctx.drawImage(frameImage, drawX, drawY, drawW, drawH);
  ctx.restore();
}

// The set+rarity emblem — a small fixed-position icon, not part of the
// frame template itself (see rarityEmblems.ts for why: it's set-specific,
// not affinity-specific, so it can't just be baked into the frame PNG).
export function drawRarityEmblem(ctx: CanvasRenderingContext2D, emblemImage: HTMLImageElement, layout: ImageFieldLayout): void {
  ctx.drawImage(emblemImage, layout.x, layout.y, layout.w, layout.h);
}

// The Nexus Lord template's stat icons (book/crown/heart in the small
// circles left of the value circles) — uploaded images (see
// net/nlStatIcons.ts), composited by the app rather than baked into the
// frame so each can be repositioned individually via the Text Layout tab
// without re-exporting frame art. Keyed by stat, drawn at the matching
// nl*Icon layout field's box. Plain images, deliberately NOT the
// {image, trim} pairing inline text icons use — a mid-session data-shape
// change here once left live component state holding the old shape while
// the renderer expected the new one, and the resulting throw corrupted the
// shared canvas transform (see renderCard's try/finally). If a source file
// carries transparent padding that makes its glyph render small, resize
// its box via the Text Layout tab instead.
export interface NexusLordStatIcons {
  intelligence?: HTMLImageElement | null;
  leadership?: HTMLImageElement | null;
  health?: HTMLImageElement | null;
}
type NlStatIconFieldMap = readonly (readonly [keyof NexusLordStatIcons, TextFieldName])[];
const NL_STAT_ICON_FIELDS_FRONT: NlStatIconFieldMap = [
  ['intelligence', 'nlIntelligenceIcon'],
  ['leadership', 'nlLeadershipIcon'],
  ['health', 'nlHealthIcon'],
];
const NL_STAT_ICON_FIELDS_BACK: NlStatIconFieldMap = [
  ['intelligence', 'nlbIntelligenceIcon'],
  ['leadership', 'nlbLeadershipIcon'],
  ['health', 'nlbHealthIcon'],
];

// Floating ability boxes on the Nexus Lord template — decorative banner
// strips (uploaded per affinity+side, see net/nlRulesBoxes.ts) that sit ON
// TOP of the art but UNDER the frame, each carrying its own rules text.
// Position/size/text are stored per draft (see CardDraft.nlRulesBoxes) and
// adjusted by dragging directly on the card preview — unlike every other
// text field, these aren't shared layout: each lord places its own boxes.
export interface NlRulesBox {
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
}
export const MAX_NL_RULES_BOXES = 3;
// Boxes are horizontally locked by design: anchored so their right end
// tucks under the right frame border, all at one shared width — only their
// vertical position and height are per-box adjustable (see
// CardEditorCanvas's overlay, which clamps x/w to these on every drag).
// x/y/w/h all persist per box anyway, so relaxing this later is purely an
// editor-side change.
// X slid right so the banner's right end cap tucks under the frame's right
// border art (drawn after the boxes, so it overlaps them) instead of
// leaving a sliver of art between the two.
export const NL_RULES_BOX_X = 395;
export const NL_RULES_BOX_W = 345;
// Per-affinity footprint overrides — some borders' art intrudes further
// into the card (Primal's vines), which both hides more of the banner's
// right end and crowds the text, so those affinities' boxes widen leftward
// (the right edge stays tucked under the border).
const NL_RULES_BOX_FOOTPRINT_BY_AFFINITY: Partial<Record<Affinity, { x: number; w: number }>> = {
  Primal: { x: 355, w: 385 },
  // Wider leftward than shared (right edge unchanged) — paired with an
  // equal left text-pad extra below so the banner grows but the text box
  // stays exactly where the shared layout puts it.
  Arcane: { x: 387, w: 353 },
  Divinity: { x: 390, w: 350 },
};
export function nlRulesBoxFootprint(affinity?: Affinity): { x: number; w: number } {
  return (affinity && NL_RULES_BOX_FOOTPRINT_BY_AFFINITY[affinity]) || { x: NL_RULES_BOX_X, w: NL_RULES_BOX_W };
}
export const DEFAULT_NL_RULES_BOX_H = 185;
// Vertical gap between a box and whatever sits below it (the bottom rules
// plaque for the first box, the previous box for the ones stacked above) —
// see CardEditor.tsx's layoutNlRulesBoxes.
export const NL_RULES_BOX_GAP = 18;
// Per-affinity spacing for the box stack. `gap` (default NL_RULES_BOX_GAP)
// is the ONE spacing value used both between stacked boxes and between the
// first box and the plaque, so the two always match by construction. Where
// the stack ANCHORS relative to the plaque is not code-tuned per affinity —
// several rounds of estimating each frame's plaque ornament from
// screenshots kept landing wrong, so that's now an admin-adjusted value
// instead: the Card Editor's "Stack anchor" nudger, persisted per
// affinity+face through the affinity text-layout tier on the
// nlBoxAnchor/nlbBoxAnchor pseudo-fields (their `y` is the offset,
// positive = stack sits lower).
const NL_RULES_BOX_SPACING_BY_AFFINITY: Partial<Record<Affinity, { gap?: number }>> = {};
export function nlRulesBoxSpacing(affinity?: Affinity): { gap: number } {
  const spacing = (affinity ? NL_RULES_BOX_SPACING_BY_AFFINITY[affinity] : undefined) ?? {};
  return { gap: spacing.gap ?? NL_RULES_BOX_GAP };
}

// The banner asset is a vertical sandwich: ornamental bar, semi-transparent
// middle (the ~20%-transparent parchment the art shows through), ornamental
// bar. Stretching the whole file to an arbitrary box height would fatten or
// crush the bars, so it draws as a vertical 3-slice: caps at a scale tied
// to the box's width, middle stretched to fill whatever height remains.
// Cap extent is measured from the file itself once (rows whose average
// alpha dips below the opaque bars' mark the middle band), cached per
// image element; a fully-opaque file just falls back to fixed-ratio caps.
interface NlRulesBoxSlices {
  /** Natural-size pixel heights of the top/bottom ornamental caps. */
  topCap: number;
  bottomCap: number;
}
const rulesBoxSliceCache = new WeakMap<HTMLImageElement, NlRulesBoxSlices>();
function computeRulesBoxSlices(img: HTMLImageElement): NlRulesBoxSlices {
  const cached = rulesBoxSliceCache.get(img);
  if (cached) return cached;
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const fallback: NlRulesBoxSlices = { topCap: Math.round(h * 0.2), bottomCap: Math.round(h * 0.2) };
  if (w === 0 || h === 0) return fallback;
  let result = fallback;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, w, h).data;
      // The middle fill is semi-transparent BY DESIGN (Arcane's blue sits
      // around alpha 204) while ornament pixels are effectively opaque —
      // so a row belongs to a cap iff it contains a meaningful number of
      // near-opaque pixels, scanned across the FULL width. An earlier
      // average-alpha heuristic failed exactly where it mattered: an
      // ornamental bar's center pendant dips well below the bar into the
      // fill, and a row that's mostly fill with a narrow opaque pendant
      // still AVERAGES "semi" — those pendant rows landed in the
      // stretchable middle and visibly smeared on tall boxes.
      const rowHasOpaque: boolean[] = [];
      const needed = Math.max(2, Math.round(w * 0.0015));
      for (let y = 0; y < h; y += 1) {
        let opaque = 0;
        for (let x = 0; x < w; x += 2) {
          if (data[(y * w + x) * 4 + 3] > 250) {
            opaque += 1;
            if (opaque >= needed) break;
          }
        }
        rowHasOpaque.push(opaque >= needed);
      }
      // Top cap extends to the LAST ornament row in the top half; bottom
      // cap starts at the FIRST ornament row in the bottom half.
      let topCap = 0;
      for (let y = 0; y < Math.floor(h / 2); y += 1) {
        if (rowHasOpaque[y]) topCap = y + 1;
      }
      let bottomStart = h;
      for (let y = h - 1; y >= Math.floor(h / 2); y -= 1) {
        if (rowHasOpaque[y]) bottomStart = y;
      }
      const bottomCap = h - bottomStart;
      // Only trust the detection when both caps exist and a substantial
      // pure-fill middle remains — anything else means the asset isn't
      // shaped as expected (e.g. fully opaque art), so keep the fallback.
      if (topCap > 0 && bottomCap > 0 && h - topCap - bottomCap > h * 0.2) {
        result = { topCap, bottomCap };
      }
    }
  } catch {
    // Tainted canvas or the like — fixed-ratio caps still render fine.
  }
  rulesBoxSliceCache.set(img, result);
  return result;
}

export function drawNlRulesBoxBanners(ctx: CanvasRenderingContext2D, img: HTMLImageElement, boxes: NlRulesBox[]): void {
  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  if (!natW || !natH) return;
  const { topCap, bottomCap } = computeRulesBoxSlices(img);
  boxes.forEach((box) => {
    // Caps scale with the box's width (keeping the ornament's own aspect),
    // clamped so a very short box still keeps some middle visible.
    const widthScale = box.w / natW;
    const maxCapH = box.h * 0.4;
    const topH = Math.min(topCap * widthScale, maxCapH);
    const bottomH = Math.min(bottomCap * widthScale, maxCapH);
    const midSrcH = natH - topCap - bottomCap;
    const midH = box.h - topH - bottomH;
    if (topCap > 0 && topH > 0) {
      ctx.drawImage(img, 0, 0, natW, topCap, box.x, box.y, box.w, topH);
    }
    if (midSrcH > 0 && midH > 0) {
      ctx.drawImage(img, 0, topCap, natW, midSrcH, box.x, box.y + topH, box.w, midH);
    }
    if (bottomCap > 0 && bottomH > 0) {
      ctx.drawImage(img, 0, natH - bottomCap, natW, bottomCap, box.x, box.y + box.h - bottomH, box.w, bottomH);
    }
  });
}

// Every Edict and Ultimate scroll that opens a floating box sits this far
// below the box's ornamental bar, whatever the affinity's bar looks like —
// about 5px at the size the editor and the game show a card.
const EDICT_BAR_GAP = 9;
const EDICT_ICON_KEYS = new Set(['focus', 'whitefocus', 'ultimate']);
/** The least room such a box leaves between its last line and its bottom bar; it grows upward to keep it. */
const NL_RULES_BOX_MIN_CLEAR = 5;

interface NlRulesBoxBars {
  /** Where the top bar ends, for each column, in card pixels from the box's top. */
  top: number[];
  /** Where the bottom bar begins, for each column, in card pixels from the box's top. */
  bottom: number[];
}

// Where the two ornamental bars end and the plain fill begins — read off the
// banner itself, since each affinity's bar is its own thickness and shape
// (Corruption's roots, Primal's vine). The edge is the innermost sharp change
// down a column; the soft shadow some bars cast on the fill is too gradual to
// count.
const barsCache = new WeakMap<HTMLImageElement, Map<string, NlRulesBoxBars>>();
const BAR_EDGE_CHANGE = 45;
function nlRulesBoxBars(img: HTMLImageElement, box: NlRulesBox): NlRulesBoxBars | null {
  const w = Math.ceil(box.w);
  const h = Math.ceil(box.h);
  const key = `${w}x${h}`;
  const cached = barsCache.get(img)?.get(key);
  if (cached) return cached;
  const bars: NlRulesBoxBars = { top: [], bottom: [] };
  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    drawNlRulesBoxBanners(ctx, img, [{ ...box, x: 0, y: 0 }]);
    const data = ctx.getImageData(0, 0, w, h).data;
    const changesAt = (x: number, y: number) => {
      const p = (y * w + x) * 4;
      const q = p + w * 4;
      return [0, 1, 2, 3].reduce((sum, c) => sum + Math.abs(data[p + c] - data[q + c]), 0) > BAR_EDGE_CHANGE;
    };
    const reach = Math.floor(h * 0.4);
    for (let x = 0; x < w; x += 1) {
      let top = reach;
      while (top > 0 && !changesAt(x, top - 1)) top -= 1;
      let bottom = h - reach;
      while (bottom < h - 1 && !changesAt(x, bottom)) bottom += 1;
      bars.top.push(top);
      bars.bottom.push(bottom + 1);
    }
  } catch {
    return null; // Tainted canvas: the text keeps its usual top padding.
  }
  const sizes = barsCache.get(img) ?? new Map<string, NlRulesBoxBars>();
  sizes.set(key, bars);
  barsCache.set(img, sizes);
  return bars;
}

const middleOf = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** Where the top of a scroll spanning `left`–`right` belongs in this box, or null if its bar can't be read. */
function edictTopIn(box: NlRulesBox, img: HTMLImageElement | null | undefined, left: number, right: number): number | null {
  const bars = img ? nlRulesBoxBars(img, box) : null;
  if (!bars) return null;
  // The bar's own line, not a gem hanging off it (Arcane's covers part of the scroll's width).
  const depth = middleOf(bars.top.slice(Math.max(0, Math.floor(left - box.x)), Math.ceil(right - box.x)));
  return depth > 0 ? box.y + depth + EDICT_BAR_GAP : null;
}

const opensWithEdict = (text: string) => {
  const first = tokenizeRulesText(text).find((t) => t.kind !== 'break');
  return first?.kind === 'icon' && EDICT_ICON_KEYS.has(first.key);
};

/**
 * The boxes as they're drawn: one whose text the scroll's spacing would push
 * into its bottom bar grows upward to fit, and the boxes above it move up as
 * much, so the stack keeps its gaps.
 */
function fitNlRulesBoxes(
  boxes: NlRulesBox[],
  img: HTMLImageElement,
  back: boolean,
  affinity: Affinity | undefined,
  iconImages: IconImages,
): NlRulesBox[] {
  const scratch = document.createElement('canvas').getContext('2d');
  if (!scratch) return boxes;
  let raised = 0;
  return boxes.map((stored) => {
    let box = { ...stored, y: stored.y - raised };
    if (!box.text || !opensWithEdict(box.text)) return box;
    // Growing can let the text back up a size, so check again until it fits.
    for (let tries = 0; tries < 4; tries += 1) {
      const bars = nlRulesBoxBars(img, box);
      const end = drawNlRulesBoxText(scratch, box, img, back, affinity, iconImages);
      if (!bars || end === null) break;
      const short = Math.ceil(NL_RULES_BOX_MIN_CLEAR - (box.y + middleOf(bars.bottom) - end));
      if (short <= 0) break;
      box = { ...box, y: box.y - short, h: box.h + short };
      raised += short;
    }
    return box;
  });
}

function drawNlRulesBoxText(
  ctx: CanvasRenderingContext2D,
  box: NlRulesBox,
  img: HTMLImageElement | null | undefined,
  back: boolean,
  affinity: Affinity | undefined,
  iconImages: IconImages,
): number | null {
  return wrapAndFitText(ctx, box.text, nlRulesBoxTextLayout(box, back, affinity), iconImages, (left, right) =>
    edictTopIn(box, img, left, right),
  );
}

// Interior padding for a floating box's text — clears the ornamental bars
// vertically and the rounded ends horizontally. The text is anchored to
// the TOP of the banner's pale interior (top pad is larger than bottom to
// clear the ornamental top bar) and flows downward — per the reference
// designs, where a box's text hugs the top and the box is retracted to fit
// it, rather than floating centered. Moving/resizing the box moves/reflows
// its text with it.
const NL_RULES_BOX_PAD_X = 20;
// Top pad sized so a first line carrying an oversized inline icon (the
// enlarged focus emblem) still clears the banner's ornamental top bar —
// tuned against the Chaos banner asset. Affinities whose banner art
// carries a thicker top ornament get extra clearance on top of that base,
// applied to both faces' boxes alike.
const NL_RULES_BOX_PAD_TOP = 37;
const NL_RULES_BOX_PAD_BOTTOM = 18;
// Extra text insets per affinity, on top of the shared pads above — the
// banner footprint and the text box are separate concerns: widening the
// banner gives the *art* more span, while these hold the TEXT clear of an
// affinity's thicker ornamental edges (Primal's leafwork sides, various
// top bars), each side independently. An affinity that widens its
// footprint leftward pairs it with an equal `left` here when the text box
// itself shouldn't move (see Arcane).
const NL_RULES_BOX_PAD_EXTRA: Partial<Record<Affinity, { top?: number; left?: number; right?: number }>> = {
  Corruption: { top: 5 },
  Primal: { top: 13, left: 14, right: 14 },
  Arcane: { top: 10, left: 8 },
  Divinity: { top: 5, left: 5 },
};
function nlRulesBoxTextLayout(box: NlRulesBox, back: boolean, affinity?: Affinity): TextFieldLayout {
  const extra = (affinity ? NL_RULES_BOX_PAD_EXTRA[affinity] : undefined) ?? {};
  const padTop = NL_RULES_BOX_PAD_TOP + (extra.top ?? 0);
  const padLeft = NL_RULES_BOX_PAD_X + (extra.left ?? 0);
  const padRight = NL_RULES_BOX_PAD_X + (extra.right ?? 0);
  return {
    x: box.x + padLeft,
    y: box.y + padTop,
    w: Math.max(20, box.w - padLeft - padRight),
    h: Math.max(16, box.h - padTop - NL_RULES_BOX_PAD_BOTTOM),
    font: '"Noto Serif Devanagari", Georgia, serif',
    weight: 400,
    color: back ? NL_BACK_TEXT_COLOR : '#1c1a16',
    maxFontPx: Math.round(7 * PT_TO_PX),
    minFontPx: Math.round(7 * PT_TO_PX * 0.6),
    align: 'left',
  };
}

export function drawNexusLordStatIcons(
  ctx: CanvasRenderingContext2D,
  icons: NexusLordStatIcons,
  template: 'nexusLord' | 'nexusLordBack',
  affinity?: Affinity,
): void {
  const fieldMap = template === 'nexusLordBack' ? NL_STAT_ICON_FIELDS_BACK : NL_STAT_ICON_FIELDS_FRONT;
  fieldMap.forEach(([stat, field]) => {
    const img = icons[stat];
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    const box = getTextFieldGeometry(field, affinity);
    // Contain-fit centered — the box is the tunable target area; the icon
    // keeps its own aspect ratio within it rather than stretching to fill.
    const scale = Math.min(box.w / img.naturalWidth, box.h / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.drawImage(img, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
  });
}

// Inline icons and italics in Rules Text (and any other text field, for
// free). A {key} tag looks up an uploaded icon (see net/cardIcons.ts,
// IconLibrary.tsx) and draws it as a small square glyph inline with the
// surrounding words — an unrecognized/not-yet-uploaded key falls back to
// rendering the literal "{key}" text rather than silently vanishing, same
// fallback philosophy as the missing-webfont handling below. A pair of *
// markers (Markdown-style) toggles italic on/off for the words between them
// — the asterisks themselves aren't rendered, only the italic style they
// carry. Both are parsed together in one pass so they can appear in any order.
//
// {key:value} (e.g. {resonance:3}) is for icons that stand in for a number
// (cost pips, etc. — see CardIcon.hasValue) — the value is drawn centered
// on top of the icon rather than as separate inline text, mirroring how
// this game's own cost circle already shows a number inside a badge. It
// doesn't add extra width beyond the icon's own footprint (see tokenWidth).
export interface IconAsset {
  image: HTMLImageElement;
  /** The image's own visible (non-transparent) pixel bounds, in its natural
   * size — see computeIconTrim. Different icon source files carry different
   * amounts of internal transparent padding (a design-tool export quirk,
   * not something this app controls), which would otherwise throw off
   * iconGlyphMetrics' size/position math per-icon in ways no single
   * font-derived formula can predict; drawing only this cropped region
   * makes every icon's *actual artwork* fill the computed box, regardless
   * of how much blank space its file happens to carry around it. */
  trim: ImageFieldLayout;
  /** Hex color for a {key:value} icon's overlaid value text (e.g. "#ffffff"
   * for a dark icon) — falls back to the field's own text color when unset. */
  valueColor?: string;
  /** Small manual vertical correction, in canonical (822-wide-canvas)
   * pixels, on top of the automatic cap-height positioning below — positive
   * moves down, negative moves up. See CardIcon.yNudge. */
  yNudge: number;
  /** Multiplier on top of the automatic cap-height sizing — see
   * CardIcon.sizeScale. Defaults to 1 (no correction). */
  sizeScale: number;
  /** Where a {key:value} number is centered across the icon, as a fraction
   * of its drawn width (net/cardIcons.ts iconTraits). Defaults to 0.5. */
  valueAnchorX?: number;
  /** On a line by itself, the icon is centered across the text box, whatever
   * the field's own alignment (net/cardIcons.ts iconTraits) — the Ascension
   * plate heading a Nexus Lord's rules box. */
  centerOwnLine?: boolean;
}
export type IconImages = Record<string, IconAsset>;
type TextToken = { kind: 'word'; text: string; italic: boolean } | { kind: 'icon'; key: string; value?: string } | { kind: 'break' };
const TOKEN_MARKER_RE = /\{([a-z0-9-]+)(?::([a-z0-9]+))?\}|\*/gi;

// Scans for the smallest rectangle containing every non-transparent pixel —
// see IconAsset.trim's own comment for why. Cheap for the small images
// icons actually are (done once per icon load, not per render).
export function computeIconTrim(img: HTMLImageElement): ImageFieldLayout {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const fallback: ImageFieldLayout = { x: 0, y: 0, w, h };
  if (w === 0 || h === 0) return fallback;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return fallback;
  ctx.drawImage(img, 0, 0);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    // Shouldn't happen — loadImage sets crossOrigin='anonymous' — but a
    // tainted canvas would throw here; fall back to the full image rather
    // than crash the render.
    return fallback;
  }
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  const ALPHA_THRESHOLD = 8; // ignores near-invisible anti-aliasing dust at the true edge
  for (let py = 0; py < h; py += 1) {
    for (let px = 0; px < w; px += 1) {
      if (data[(py * w + px) * 4 + 3] > ALPHA_THRESHOLD) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
    }
  }
  if (maxX < minX || maxY < minY) return fallback; // fully transparent image
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function iconFallbackLabel(token: { key: string; value?: string }): string {
  return token.value ? `{${token.key}:${token.value}}` : `{${token.key}}`;
}

// A newline the admin typed in the textarea is a forced line break, not
// just whitespace to collapse — without this, wrapAndFitText's own re-wrap
// (below) would silently swallow every manual line break/blank line and
// pack everything back-to-back. \n becomes an explicit 'break' token; every
// other run of whitespace (spaces/tabs) still just separates words.
function tokenizeRulesText(text: string): TextToken[] {
  const tokens: TextToken[] = [];
  let lastIndex = 0;
  let italic = false;
  const pushSegment = (segment: string) => {
    const rows = segment.split('\n');
    rows.forEach((row, i) => {
      row
        .split(/[^\S\n]+/)
        .filter(Boolean)
        .forEach((word) => tokens.push({ kind: 'word', text: word, italic }));
      if (i < rows.length - 1) tokens.push({ kind: 'break' });
    });
  };
  for (const match of text.matchAll(TOKEN_MARKER_RE)) {
    pushSegment(text.slice(lastIndex, match.index));
    if (match[1]) {
      tokens.push({ kind: 'icon', key: match[1].toLowerCase(), value: match[2] });
    } else {
      italic = !italic;
    }
    lastIndex = match.index + match[0].length;
  }
  pushSegment(text.slice(lastIndex));
  return tokens;
}

// How far an icon glyph sits from the words next to it, as a fraction of the
// icon's own (visual, not em-box) size — see iconGlyphMetrics below — so it
// scales sensibly whether shrink-to-fit has landed on a big or small font.
// The one knob for icon-to-text spacing.
const ICON_GAP_RATIO = 0.1;

// Multiplier applied to fontPx to get the vertical gap between wrapped
// lines — used whenever a field's own lineHeightRatio isn't overridden (see
// TextLayoutEditor.tsx's Line Spacing slider, persisted via
// TextFieldGeometry.lineHeightRatio).
export const DEFAULT_LINE_HEIGHT_RATIO = 1;

// A blank line (two \n in a row — an intentional paragraph break) is
// charged this fraction of a normal line's height instead of a full one —
// still a visible gap, just tighter than treating it like a real line of
// text would.
const BLANK_LINE_HEIGHT_RATIO = 0.5;

// Strict cap-height read as slightly small next to real letters — this
// scales the icon up a bit while iconGlyphMetrics keeps its *bottom*
// anchored to the baseline (not its top), so it grows upward into a little
// extra headroom above cap-height rather than dropping back below the
// baseline the way a naive "bigger box, same position" scale would.
const ICON_SIZE_SCALE = 1.3;

// {key:value} icons (see CardIcon.hasValue) — how big the overlaid value
// text is, as a fraction of the icon's own (already-scaled) size.
const ICON_VALUE_FONT_RATIO = 0.68;

function tokenFont(layout: TextFieldLayout, fontPx: number, italic: boolean): string {
  // A field can be italic-by-default (layout.italic, e.g. flavor text); an
  // inline *asterisk* run toggles italic on top of that.
  const useItalic = italic || layout.italic;
  return `${useItalic ? 'italic ' : ''}${layout.weight} ${fontPx}px ${layout.font}`;
}

interface IconGlyphMetrics {
  /** The actual rendered height of the surrounding text at this font size —
   * not fontPx itself, which is the font's em-box size and usually noticeably
   * taller than the letters actually render, making an icon sized off it
   * directly look oversized next to real text. */
  size: number;
  /** How far below a line's own y (its em-box top, since text draws with
   * textBaseline='top') the actual letters start — draw icons at this same
   * offset so their top lines up with real glyph ink instead of the empty
   * space above it. */
  yOffset: number;
}

// Measures a capital letter (cap-height to baseline, no descender) in the
// field's own font/size — deliberately NOT an ascender+descender sample:
// the standard way inline glyphs (icon fonts, emoji-in-text) sit "flush"
// with surrounding text is bottom-on-baseline, top-at-cap-height, regardless
// of whether a descender-bearing letter happens to be nearby. Sizing off a
// descender sample instead (an earlier version of this used "Hpy") made the
// icon extend down to descender depth, well below where non-descender
// letters actually end, which is what read as "hanging below" the text.
// ctx.textBaseline is already 'top' (matching the final draw pass, so the
// offsets below are measured in the same terms they'll be drawn in) — no
// per-field tuning needed, this tracks whatever font the surrounding text
// is actually using. Plain ASCII on purpose (no accents) — a diacritic can
// silently fall back to a different substitute font for just that one
// character if the field's own webfont doesn't cover it (several of this
// app's fonts are Latin-light, chosen for other scripts/decorative use),
// which would skew the measured height to that fallback font's metrics
// instead of the real body font's.
function iconGlyphMetrics(ctx: CanvasRenderingContext2D, layout: TextFieldLayout, fontPx: number): IconGlyphMetrics {
  ctx.font = tokenFont(layout, fontPx, false);
  const m = ctx.measureText('H');
  const ascent = m.actualBoundingBoxAscent;
  const descent = m.actualBoundingBoxDescent;
  // Extended TextMetrics (actualBoundingBox*) isn't guaranteed on every
  // canvas implementation — fall back to the old fontPx-square behavior
  // rather than drawing a zero-size icon if it's ever missing.
  if (!Number.isFinite(ascent) || !Number.isFinite(descent)) return { size: fontPx, yOffset: 0 };
  // A cap height can never legitimately exceed the font's own em-box size,
  // so clamp the *unscaled* value before applying ICON_SIZE_SCALE — guards
  // against a bogus/inflated measurement (e.g. a font that hasn't finished
  // loading yet) making an icon look oversized again instead of erring
  // toward too small.
  const capHeight = Math.min(ascent + descent, fontPx);
  // Growing the icon by pinning its bottom to the baseline and letting all
  // the extra size extend upward (the original approach) reads as
  // "floating above the line" once ICON_SIZE_SCALE pushes it well past cap
  // height — the top drifts noticeably higher than any real letter reaches,
  // while the bottom, though technically still flush, no longer visually
  // anchors it. Growing symmetrically around the *center* of the unscaled
  // cap-height-to-baseline box instead splits that extra size evenly above
  // and below, which stays close to flush (only drifts by half as much)
  // while still visibly bigger.
  const unscaledCenterY = -ascent + capHeight / 2;
  const size = capHeight * ICON_SIZE_SCALE;
  return { size, yOffset: unscaledCenterY - size / 2 };
}

// Icons aren't forced square — an "Ascended"-style wide banner or an
// "Action"-style tall badge keeps its own trimmed aspect ratio, with the
// *height* pinned to iconMetrics.size (still matching the surrounding
// text's cap-height, per iconGlyphMetrics) and the width scaled off that
// same ratio. A truly square icon (trim.w === trim.h) is unaffected.
function iconDrawWidth(asset: IconAsset, size: number): number {
  const aspect = asset.trim.h > 0 ? asset.trim.w / asset.trim.h : 1;
  return size * aspect;
}

// Applies this specific icon's own size correction (see CardIcon.sizeScale)
// on top of the shared cap-height size every icon on the line starts from.
function iconRenderedSize(asset: IconAsset, baseSize: number): number {
  return baseSize * asset.sizeScale;
}

// Sets ctx.font to match the token's own style (word tokens can be
// italic; the {key} fallback-text case for an unresolved icon renders
// upright) before measuring/drawing it, so measurement and drawing always
// agree on which glyph shape they're sizing.
function tokenWidth(
  ctx: CanvasRenderingContext2D,
  token: TextToken,
  fontPx: number,
  iconSize: number,
  iconImages: IconImages,
  layout: TextFieldLayout,
): number {
  if (token.kind === 'break') return 0;
  if (token.kind === 'icon' && iconImages[token.key]) {
    const size = iconRenderedSize(iconImages[token.key], iconSize);
    return iconDrawWidth(iconImages[token.key], size) + iconSize * ICON_GAP_RATIO * 2;
  }
  ctx.font = tokenFont(layout, fontPx, token.kind === 'word' && token.italic);
  return ctx.measureText(token.kind === 'icon' ? iconFallbackLabel(token) : token.text).width;
}

// Greedy word/icon-wrap via measureText, shrinking font size a pixel at a
// time from maxFontPx until the wrapped block fits the box (or minFontPx is
// reached, at which point it renders anyway rather than silently vanishing).
// Returns where the last line ends, letter tails included (null: no text).
export function wrapAndFitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  layout: TextFieldLayout,
  iconImages: IconImages = {},
  /** Where a scroll opening the text should have its top, given the span it covers. */
  edictTop?: (left: number, right: number) => number | null,
): number | null {
  const lineHeightRatio = layout.lineHeightRatio ?? DEFAULT_LINE_HEIGHT_RATIO;
  // A nameplate (or any other singleLine field) never wraps at all, so a
  // manual line break in its source text wouldn't mean anything sensible —
  // drop those tokens rather than special-casing them in the row-width loop
  // below.
  const tokens = layout.singleLine ? tokenizeRulesText(text).filter((t) => t.kind !== 'break') : tokenizeRulesText(text);
  if (tokens.length === 0) return null;

  // Set before any measuring happens (not just before the final draw pass,
  // as before) so iconGlyphMetrics' offsets are measured against the same
  // reference line they'll actually be drawn against.
  ctx.textBaseline = 'top';

  let lines: TextToken[][] = [];
  let fontPx = layout.maxFontPx;
  let iconMetrics: IconGlyphMetrics = { size: fontPx, yOffset: 0 };
  for (; fontPx >= layout.minFontPx; fontPx -= 1) {
    ctx.font = tokenFont(layout, fontPx, false);
    const spaceWidth = ctx.measureText(' ').width;
    iconMetrics = iconGlyphMetrics(ctx, layout, fontPx);
    if (layout.singleLine) {
      // Never break into a second line — a nameplate looks wrong wrapped,
      // so this shrinks all the way to minFontPx to keep it on one line
      // before ever allowing a wrap (falling back to an overflowing single
      // line at minFontPx if it still doesn't fit, same "render anyway"
      // philosophy as the wrapping path below).
      lines = [tokens];
      let rowWidth = 0;
      tokens.forEach((token, idx) => {
        rowWidth += tokenWidth(ctx, token, fontPx, iconMetrics.size, iconImages, layout) + (idx > 0 ? spaceWidth : 0);
      });
      if (rowWidth <= layout.w) break;
      continue;
    }
    lines = [];
    let current: TextToken[] = [];
    let currentWidth = 0;
    for (const token of tokens) {
      if (token.kind === 'break') {
        lines.push(current);
        current = [];
        currentWidth = 0;
        continue;
      }
      const width = tokenWidth(ctx, token, fontPx, iconMetrics.size, iconImages, layout);
      const joinWidth = current.length > 0 ? spaceWidth : 0;
      if (current.length > 0 && currentWidth + joinWidth + width > layout.w) {
        lines.push(current);
        current = [token];
        currentWidth = width;
      } else {
        current.push(token);
        currentWidth += joinWidth + width;
      }
    }
    lines.push(current);
    // A blank line (two \n in a row, i.e. an intentional paragraph break)
    // is charged BLANK_LINE_HEIGHT_RATIO of a normal line's height rather
    // than a full line's worth — otherwise it eats into the shrink-to-fit
    // budget the same as a real line of text, forcing everything smaller
    // than necessary just to make room for mostly-empty space. It still
    // acts as a line separator either way (see the 'break' handling above
    // and the y-position calc below); this only changes how much room it's
    // charged for.
    const totalHeight = lines.reduce((sum, l) => sum + (l.length > 0 ? 1 : BLANK_LINE_HEIGHT_RATIO), 0) * fontPx * lineHeightRatio;
    if (totalHeight <= layout.h) break;
  }

  ctx.font = tokenFont(layout, fontPx, false);
  ctx.fillStyle = layout.color;
  const spaceWidth = ctx.measureText(' ').width;
  const iconGap = iconMetrics.size * ICON_GAP_RATIO;

  // Cumulative rather than i * lineHeight, since a blank line (see above)
  // only advances this by a fraction of a normal line. vAlign 'middle'
  // pushes the whole block down by half the box's leftover height — the
  // same weighted-height formula the shrink-to-fit loop used, so the block
  // that was measured is exactly the block being centered.
  const blockHeight = lines.reduce((sum, l) => sum + (l.length > 0 ? 1 : BLANK_LINE_HEIGHT_RATIO), 0) * fontPx * lineHeightRatio;
  let nextLineY = layout.y + (layout.vAlign === 'middle' ? Math.max(0, (layout.h - blockHeight) / 2) : 0);
  // A box opening with an Edict or Ultimate scroll: the whole block moves so
  // that scroll lands where `edictTop` puts it (EDICT_BAR_GAP below the bar).
  const opener = edictTop ? tokens.find((t) => t.kind !== 'break') : undefined;
  if (edictTop && opener?.kind === 'icon' && EDICT_ICON_KEYS.has(opener.key) && iconImages[opener.key]) {
    const asset = iconImages[opener.key];
    const size = iconRenderedSize(asset, iconMetrics.size);
    const left = layout.x + iconGap;
    const top = edictTop(left, left + iconDrawWidth(asset, size));
    const blankAbove = tokens.indexOf(opener) * fontPx * lineHeightRatio * BLANK_LINE_HEIGHT_RATIO;
    if (top !== null) nextLineY = top - (iconMetrics.yOffset + iconMetrics.size / 2 - size / 2 + asset.yNudge) - blankAbove;
  }
  let inkInset = 0;
  if (layout.centerOnCapitals) {
    // Baseline is 'top' here, so ascent is negative: the gap above the letter.
    const capital = ctx.measureText('H');
    nextLineY = layout.y + layout.h / 2 - (capital.actualBoundingBoxDescent - capital.actualBoundingBoxAscent) / 2;
    const first = tokens[0];
    if (layout.align === 'left' && first.kind === 'word') inkInset = ctx.measureText(first.text).actualBoundingBoxLeft;
  }
  const lineYPositions = lines.map((lineTokens) => {
    const y = nextLineY;
    nextLineY += fontPx * lineHeightRatio * (lineTokens.length > 0 ? 1 : BLANK_LINE_HEIGHT_RATIO);
    return y;
  });

  lines.forEach((lineTokens, i) => {
    const widths = lineTokens.map((t) => tokenWidth(ctx, t, fontPx, iconMetrics.size, iconImages, layout));
    const lineWidth = widths.reduce((sum, w) => sum + w, 0) + spaceWidth * Math.max(0, lineTokens.length - 1);
    const soloIcon = lineTokens.length === 1 && lineTokens[0].kind === 'icon' ? iconImages[lineTokens[0].key] : undefined;
    const startX =
      layout.align === 'center' || soloIcon?.centerOwnLine
        ? layout.x + (layout.w - lineWidth) / 2
        : layout.align === 'right'
          ? layout.x + layout.w - lineWidth
          : layout.x + inkInset;
    const y = lineYPositions[i];
    let cursorX = startX;
    // Every draw call below is manually positioned via cursorX, so text
    // must always be left-anchored at that point regardless of the field's
    // own align — alignment is handled above via startX instead, since a
    // line can mix fillText and drawImage calls that ctx.textAlign alone
    // can't coordinate.
    ctx.textAlign = 'left';
    lineTokens.forEach((token, idx) => {
      const width = widths[idx];
      // 'break' tokens never actually reach here (they're consumed as line
      // separators above), but the union needs narrowing past them for
      // token.text/.key to type-check below.
      if (token.kind === 'break') {
        cursorX += width + spaceWidth;
        return;
      }
      if (token.kind === 'icon' && iconImages[token.key]) {
        const asset = iconImages[token.key];
        const { trim } = asset;
        const size = iconRenderedSize(asset, iconMetrics.size);
        // Scale around the icon's own vertical center (not its top) so a
        // sizeScale != 1 doesn't drift it out of the flush alignment
        // iconGlyphMetrics already computed — same "grow/shrink around
        // center" approach ICON_SIZE_SCALE itself uses.
        const centerY = iconMetrics.yOffset + iconMetrics.size / 2;
        const iconW = iconDrawWidth(asset, size);
        const iconX = cursorX + iconGap;
        const iconY = y + (centerY - size / 2) + asset.yNudge;
        ctx.drawImage(asset.image, trim.x, trim.y, trim.w, trim.h, iconX, iconY, iconW, size);
        // {key:value} icons (cost pips, etc. — see CardIcon.hasValue) draw
        // their value on top of the icon rather than as separate inline
        // text, matching how this game's own cost circle already shows a
        // number inside a badge — centered, or wherever the icon's art
        // leaves room for it (valueAnchorX: the Ascension plates' number
        // sits right of their divider).
        if (token.value) {
          const valueFontPx = Math.round(size * ICON_VALUE_FONT_RATIO);
          ctx.font = `900 ${valueFontPx}px ${layout.font}`;
          ctx.fillStyle = asset.valueColor ?? layout.color;
          ctx.textAlign = 'center';
          // textBaseline='middle' centers on the *font's* full ascent+descent,
          // which for most fonts reads visually high for a short numeral (real
          // digits rarely use the font's full descender depth) — measure this
          // specific value string's own ink instead and center that.
          ctx.textBaseline = 'alphabetic';
          const vm = ctx.measureText(token.value);
          const vAscent = vm.actualBoundingBoxAscent || valueFontPx * 0.7;
          const vDescent = vm.actualBoundingBoxDescent || 0;
          const iconCenterY = iconY + size / 2;
          const baselineY = iconCenterY + (vAscent - vDescent) / 2;
          ctx.fillText(token.value, iconX + iconW * (asset.valueAnchorX ?? 0.5), baselineY);
          ctx.fillStyle = layout.color;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
        }
      } else {
        ctx.font = tokenFont(layout, fontPx, token.kind === 'word' && token.italic);
        ctx.fillText(token.kind === 'icon' ? iconFallbackLabel(token) : token.text, cursorX, y);
      }
      cursorX += width + spaceWidth;
    });
  });

  ctx.font = tokenFont(layout, fontPx, false);
  return lineYPositions[lineYPositions.length - 1] + ctx.measureText('g').actualBoundingBoxDescent;
}

export interface CardTextFields {
  /** Which set of field layouts this card draws with — 'nexusLord' uses the
   * nl* fields exclusively (no type line/cost/flavor/power/toughness),
   * 'nexusLordBack' the nlb* fields (same shape, own positions), the variant
   * templates ('leyline'/'nonbasicLeyline'/'token') draw the regular card
   * layout through their own overrideable field copies (see
   * VariantTemplate), and the default draws the regular card layout. */
  template?: 'regular' | 'nexusLord' | 'nexusLordBack' | VariantTemplate;
  name: string;
  /** "{Primary Type} - {secondary types joined}" — built by the caller
   * (e.g. CardEditor.tsx) since compositor.ts doesn't know about the
   * taxonomy; omitted entirely (no " - ") when there are no secondary types. */
  typeLine?: string;
  cost?: number;
  rulesText?: string;
  /** Rendered only when truthy — see CardDraft.showFlavorText; the caller
   * omits this field entirely rather than passing an empty string when the
   * admin has hidden it to make room for longer rules text. */
  flavorText?: string;
  /** Display values — "X" (X/X tokens) is as valid as a number; drawn via
   * String() either way. */
  power?: number | string;
  toughness?: number | string;
  /** Nexus Lord stats (nexusLord/nexusLordBack templates only) — drawn in
   * the value circles at the frame's bottom-left, top to bottom. */
  intelligence?: number;
  leadership?: number;
  health?: number;
  /** Floating ability boxes (template: 'nexusLord' only) — each box's text
   * is anchored to its own rect (see NlRulesBox). The banner images behind
   * them come from RenderCardInput.nlRulesBoxImage; this field only drives
   * the text pass. */
  nlRulesBoxes?: NlRulesBox[];
  /** Credited next to the paintbrush icon baked into the frame. */
  artistName?: string;
  /** e.g. "TM & C 2025 Nexus Forge". */
  copyrightText?: string;
  /** Selects the per-affinity text position tier (see
   * affinityTextLayoutOverrides above) — omit to always use the global
   * position regardless of affinity. */
  affinity?: Affinity;
}

/**
 * {ultimate:7} draws the scroll in the card's own affinity colors, from the
 * icon uploaded as "ultimate" + the affinity ("ultimatearcane"). The tag
 * itself stays {ultimate:N}, which is what the game's rules reader knows. An
 * affinity with no scroll of its own keeps the plain "ultimate" icon.
 */
function withAffinityIcons(iconImages: IconImages, affinity?: string): IconImages {
  const own = affinity ? iconImages[`ultimate${affinity.toLowerCase()}`] : undefined;
  return own ? { ...iconImages, ultimate: own } : iconImages;
}

export function drawCardText(
  ctx: CanvasRenderingContext2D,
  fields: CardTextFields,
  allIcons: IconImages = {},
  nlRulesBoxImage?: HTMLImageElement | null,
): void {
  const { affinity } = fields;
  const iconImages = withAffinityIcons(allIcons, affinity);
  if (fields.template === 'nexusLord' || fields.template === 'nexusLordBack') {
    // A different card shape entirely, not a variation on the regular
    // layout — full-bleed art, name plate, stat circles with their uploaded
    // icons (drawn separately, see drawNexusLordStatIcons), a fixed bottom
    // rules plaque, and the floating ability boxes. No artist credit or
    // copyright line — per the designer, this template doesn't carry them.
    // The back (ascended) face is the same shape, drawn against its own
    // nlb* field set so the two faces tune independently. (It used to add
    // an Attack stat — retired; nlbAttack/nlbAttackIcon stay defined below
    // only so any saved layout rows for them still type-check, but nothing
    // draws or edits them.)
    const back = fields.template === 'nexusLordBack';
    wrapAndFitText(ctx, fields.name, getTextFieldLayout(back ? 'nlbName' : 'nlName', affinity), iconImages);
    if (fields.intelligence !== undefined)
      wrapAndFitText(ctx, String(fields.intelligence), getTextFieldLayout(back ? 'nlbIntelligence' : 'nlIntelligence', affinity), iconImages);
    if (fields.leadership !== undefined)
      wrapAndFitText(ctx, String(fields.leadership), getTextFieldLayout(back ? 'nlbLeadership' : 'nlLeadership', affinity), iconImages);
    if (fields.health !== undefined)
      wrapAndFitText(ctx, String(fields.health), getTextFieldLayout(back ? 'nlbHealth' : 'nlHealth', affinity), iconImages);
    if (fields.rulesText) wrapAndFitText(ctx, fields.rulesText, getTextFieldLayout(back ? 'nlbRulesText' : 'nlRulesText', affinity), iconImages);
    fields.nlRulesBoxes?.forEach((box) => {
      if (box.text) drawNlRulesBoxText(ctx, box, nlRulesBoxImage, back, affinity, iconImages);
    });
    return;
  }
  // The regular layout — a variant template (Leyline/Non-basic Leyline/
  // Token) draws the same shape through its own field copies so its
  // positions tune independently; f() resolves each base field to the
  // variant's copy (or the base itself for the plain regular template).
  const variant = isVariantTemplate(fields.template) ? fields.template : undefined;
  const f = (base: LayoutTextFieldName): TextFieldName => (variant ? variantTextFieldName(variant, base) : base);
  wrapAndFitText(ctx, fields.name, getTextFieldLayout(f('name'), affinity), iconImages);
  if (fields.typeLine) wrapAndFitText(ctx, fields.typeLine, getTextFieldLayout(f('typeLine'), affinity), iconImages);
  if (fields.cost !== undefined) wrapAndFitText(ctx, String(fields.cost), getTextFieldLayout(f('cost'), affinity), iconImages);
  if (fields.rulesText) {
    const rulesLayout = getTextFieldLayout(f(fields.flavorText ? 'rulesText' : 'rulesTextExpanded'), affinity);
    wrapAndFitText(ctx, fields.rulesText, rulesLayout, iconImages);
  }
  if (fields.flavorText) wrapAndFitText(ctx, fields.flavorText, getTextFieldLayout(f('flavorText'), affinity), iconImages);
  if (fields.power !== undefined) wrapAndFitText(ctx, String(fields.power), getTextFieldLayout(f('power'), affinity), iconImages);
  if (fields.toughness !== undefined) wrapAndFitText(ctx, String(fields.toughness), getTextFieldLayout(f('toughness'), affinity), iconImages);
  if (fields.artistName) wrapAndFitText(ctx, fields.artistName, getTextFieldLayout(f('artist'), affinity), iconImages);
  if (fields.copyrightText) wrapAndFitText(ctx, fields.copyrightText, getTextFieldLayout(f('copyright'), affinity), iconImages);
}

// A <link>-loaded webfont isn't guaranteed rasterized in canvas the first
// time it's used (unlike DOM text, which reflows once the font arrives) —
// draws before this resolves would silently fall back to a system serif.
// Cached so repeated renders (e.g. every pointer-move while panning art)
// don't re-request the same font load.
let fontsReadyPromise: Promise<void> | null = null;
function ensureFontsReady(): Promise<void> {
  if (!fontsReadyPromise) {
    // Each load is caught individually — one missing/blocked webfont (e.g.
    // Google Fonts unreachable) must never take down every future render for
    // the rest of the session by leaving fontsReadyPromise permanently
    // rejected. Worst case a font falls back silently, same as it already
    // does for the non-webfont entries (Cambria, Obra Letra).
    const safeLoad = (font: string) => document.fonts.load(font).catch(() => []);
    fontsReadyPromise = Promise.all([
      safeLoad('700 40px Cinzel'),
      safeLoad('900 40px Cinzel'),
      safeLoad('400 40px "Noto Serif Devanagari"'),
      safeLoad('700 40px "Noto Serif Devanagari"'),
      safeLoad('900 40px "Noto Serif Devanagari"'),
      safeLoad('italic 400 40px "IM Fell English"'),
      document.fonts.ready,
    ]).then(() => undefined);
  }
  return fontsReadyPromise;
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // Required for canvas.toBlob()/toDataURL() to work on a canvas that's
    // drawn a cross-origin image (Supabase Storage signed URLs) — without
    // this the canvas is "tainted" and export throws a SecurityError.
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

export interface RenderCardInput {
  frameImage: HTMLImageElement;
  frameOffsetX?: number;
  frameOffsetY?: number;
  artImage: HTMLImageElement | null;
  artOffsetX: number;
  artOffsetY: number;
  artScale: number;
  fields: CardTextFields;
  rarityEmblemImage?: HTMLImageElement | null;
  /** Loaded once by the caller (see IconLibrary.tsx/net/cardIcons.ts) and
   * reused across renders — icon tags in any text field resolve against
   * this map; a field with no {key} tags in it is unaffected. */
  iconImages?: IconImages;
  /** Full-bleed templates (Nexus Lord): art and frame both fit/clip against
   * the entire bleed canvas instead of the black-border-inset artSafeArea —
   * see FULL_BLEED_ART_AREA. Callers should set this whenever
   * fields.template is 'nexusLord'. */
  fullBleed?: boolean;
  /** Nexus Lord stat icons (see drawNexusLordStatIcons) — only drawn for
   * the nexusLord/nexusLordBack templates; slots with no uploaded image
   * just skip. */
  nlStatIcons?: NexusLordStatIcons;
  /** The floating ability boxes' banner image for this card's affinity+side
   * (see net/nlRulesBoxes.ts) — drawn above the art but under the frame at
   * each of fields.nlRulesBoxes' rects. Without it the boxes' text still
   * draws (positioning stays possible before the asset is uploaded); there's
   * just no banner behind it. */
  nlRulesBoxImage?: HTMLImageElement | null;
}

// Renders into whatever pixel size the target canvas already has — layout
// coordinates stay defined at the canonical CARD_LAYOUT resolution and get
// scaled to fit, so the same input renders correctly on both a small live
// preview canvas and the full-resolution export canvas.
//
// shouldAbort is checked right after the only async gap (font loading) and
// before anything is drawn — callers whose effect can re-fire faster than a
// render completes (e.g. typing into the Name field triggers one call per
// keystroke) should pass a "this call is now stale" flag here. Without it,
// an earlier call can finish its clearRect+redraw *after* a newer one and
// silently overwrite fresh content with stale content — exactly what caused
// a typed name to sometimes vanish from the live preview.
export async function renderCard(canvas: HTMLCanvasElement, input: RenderCardInput, shouldAbort?: () => boolean): Promise<void> {
  await ensureFontsReady();
  if (shouldAbort?.()) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  // Everything below runs inside try/finally so the matching restore() is
  // GUARANTEED — a throw between save() and restore() would otherwise leave
  // the scale/clip applied to this canvas's persistent context forever, and
  // every later render on it would then compound the scale (clearRect only
  // clearing a shrinking top-left fraction), painting progressively smaller
  // frames on top of never-cleared old ones. That exact failure mode
  // happened once; the error itself still propagates to the caller, the
  // context just can't be left corrupted anymore.
  ctx.save();
  try {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(canvas.width / CARD_LAYOUT.canvasW, canvas.height / CARD_LAYOUT.canvasH);
    // Rounds the whole card's corners — applied first (before anything is
    // drawn) so every layer below, including the black safety-net fill, is
    // clipped to the same rounded shape rather than poking hard square
    // corners out past it.
    ctx.beginPath();
    // [top-left, top-right, bottom-right, bottom-left]
    ctx.roundRect(0, 0, CARD_LAYOUT.canvasW, CARD_LAYOUT.canvasH, [
      CORNER_RADIUS_TOP,
      CORNER_RADIUS_TOP,
      CORNER_RADIUS_BOTTOM,
      CORNER_RADIUS_BOTTOM,
    ]);
    ctx.clip();
    // Safety net for the bleed margin around the outside of artSafeArea — the
    // frame's cover-fit overflow (see drawCardFrame) should reach the true
    // canvas edge, but that depends on the uploaded frame file's own aspect
    // ratio, which varies. Filling black first means any thin sliver the
    // frame doesn't quite cover shows as a plain black edge (matching a
    // typical card border) instead of a transparent/white gap — and since
    // that sliver sits inside MakePlayingCards' bleed-cut zone, it's
    // discarded during trimming either way, so exact color-matching doesn't
    // matter here, just not being blank.
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, CARD_LAYOUT.canvasW, CARD_LAYOUT.canvasH);
    const fitBox = getArtSafeArea(input.fullBleed);
    if (input.artImage) {
      drawCardArt(ctx, input.artImage, input.artOffsetX, input.artOffsetY, input.artScale, fitBox);
    }
    // Above the art, under the frame — the frame's border overlaps a box
    // that runs to the card edge, per the reference design.
    const nlTemplate = input.fields.template === 'nexusLord' || input.fields.template === 'nexusLordBack' ? input.fields.template : null;
    let { fields } = input;
    if (input.nlRulesBoxImage && nlTemplate && fields.nlRulesBoxes?.length) {
      const icons = withAffinityIcons(input.iconImages ?? {}, fields.affinity);
      const boxes = fitNlRulesBoxes(fields.nlRulesBoxes, input.nlRulesBoxImage, nlTemplate === 'nexusLordBack', fields.affinity, icons);
      fields = { ...fields, nlRulesBoxes: boxes };
      drawNlRulesBoxBanners(ctx, input.nlRulesBoxImage, boxes);
    }
    // Full-card PSD exports (every variant-template frame, and newer regular
    // frames — see isFullCardFrameExport) carry the whole card's footprint:
    // the transparent margin around the decorative elements IS the black
    // border/bleed zone, and cover-fitting that file into the inset safe
    // area (the legacy regular-frame convention) would shrink everything by
    // that margin. The FRAME therefore fits the full canvas exactly like a
    // full-bleed template, while the ART above keeps the regular inset/black-
    // border treatment.
    const frameFitBox =
      input.fullBleed || isVariantTemplate(input.fields.template) || isFullCardFrameExport(input.frameImage)
        ? FULL_BLEED_ART_AREA
        : fitBox;
    drawCardFrame(
      ctx,
      input.frameImage,
      input.frameOffsetX ?? 0,
      input.frameOffsetY ?? 0,
      frameFitBox,
      CARD_LAYOUT.canvasW,
      CARD_LAYOUT.canvasH,
    );
    if (input.rarityEmblemImage) {
      drawRarityEmblem(ctx, input.rarityEmblemImage, getRarityEmblemLayout());
    }
    if (input.nlStatIcons && nlTemplate) {
      drawNexusLordStatIcons(ctx, input.nlStatIcons, nlTemplate, input.fields.affinity);
    }
    drawCardText(ctx, fields, input.iconImages ?? {}, input.nlRulesBoxImage);
  } finally {
    ctx.restore();
  }
}

export async function renderCardToBlob(
  input: RenderCardInput,
  opts: { width: number; height: number; type: string; quality?: number },
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = opts.width;
  canvas.height = opts.height;
  await renderCard(canvas, input);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('canvas.toBlob failed'))),
      opts.type,
      opts.quality,
    );
  });
}
