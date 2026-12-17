import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import type { CardInstance } from '../engine/types';
import { startPaintingMotion, type PaintingMotion } from './livingArtGL';

// Living art: an Ascended Nexus Lord's face comes alive. Painted into the
// art itself (not round the border like LordAura), and only ever things
// that belong to the painting: its own light glows and breathes, motes
// drift through the scene and petals or leaves fall — each Lord's own,
// placed on its painting. Painted things that move — hair in the wind, a
// wisp of magic rising (`sway`), heat rolling through lava, lightning in
// a painted sky — aren't drawn over the art at all: they are the
// painting's own pixels, bent and lit by a WebGL shader (livingArtGL.ts).
//
// Positions are percentages of the card face, which the art fills exactly
// (object-fit: fill), so they land on the same spot of the painting at any
// size; sizes are in cqw (the overlay is a size container), so everything
// scales with the card — the board, the hover zoom, the flip's copy.
// Everything keeps clear of the rules text boxes, takes no pointer events,
// and is off for reduced motion (except the steady glows).

interface Glow {
  x: number;
  y: number;
  /** Diameter, in % of the card's width. */
  size: number;
  color: string;
  /** Breathing period, seconds. */
  period: number;
  delay?: number;
}

/** A region things spawn in: x/y ranges in % of the card. */
interface Area {
  x: [number, number];
  y: [number, number];
}

/**
 * Part of the painting in motion: within `areas` (polygons, in % of the
 * card), the art's own pixels are pushed about by a noise field. Nothing
 * moves at `still` (where the hair grows, where the magic leaves the
 * hand); the motion grows to its full `amount` at `reach` from it.
 */
export interface Sway {
  /**
   * 'sway': a wave of wind runs out through it (`toward`, or away from `still`)
   * — hair and cloth, their folds rolling along, clouds churning. 'rise': it churns steadily one way (up, unless
   * `toward` says otherwise) — smoke, magic or flame curling up, currents of
   * magic running past. 'flow': the painting's own pixels are carried along
   * `toward`, continuously — a beam pouring out, a stream running — with
   * `amount` how far they travel each `period`.
   */
  motion: 'sway' | 'rise' | 'flow';
  /** Which way it goes (x, y; by default up for a rise, right for a flow, outward for a sway). */
  toward?: [number, number];
  areas: [number, number][][];
  /**
   * Moves only what's painted in these colours (weights on r, g, b, plus a
   * bias; 1 is all of it) — hair but not the horns before it, a flag but not
   * the wall behind.
   */
  only?: [number, number, number, number];
  /** Where the motion grows from, a point or a line between two (none: the whole area moves alike). */
  still?: [number, number] | [number, number, number, number];
  /** In % of the card's width. */
  reach?: number;
  /** One loop, in seconds (default 9.5 to sway, 5.5 to rise). */
  period?: number;
  /** The strongest push, in % of the card's width. */
  amount: number;
  /** The noise's grain across and down (cycles per 1/1000 of the card's width): higher is finer. */
  grain: [number, number];
  /** How much of the push is sideways and how much up-and-down (0–1 each). */
  push: [number, number];
  /** How softly the areas' edges fade, in % of the card's width. */
  soften: number;
  /** Spots inside the areas to hold still (x, y, radius in % of the card's width): painted lights that would smear. */
  keep?: [number, number, number][];
}

/**
 * Lightning in the painted sky: now and then the clouds within `areas`
 * flash bright — the painting's own clouds lit up, not a light laid over
 * them.
 */
export interface Flash {
  areas: [number, number][][];
  soften: number;
  /**
   * Light the scene from its own painted lightning (of these colours): the
   * strike is brightest beside the bolts and fades off over `spread`, instead
   * of lighting the whole of `areas` alike.
   */
  light?: Heat['light'];
  /** How far the light spreads from the bolts, in % of the card's width. */
  spread?: number;
  /** Not lightning but a steady pulse: the light swells and fades every `period` (a heart, a core of power). */
  pulse?: boolean;
  /** Seconds between strikes. */
  period: number;
  /** How bright the clouds go (1: unlit, 2: twice as bright). */
  strength: number;
}

/**
 * Heat flowing through painted lava or fire (or light through magic): waves
 * of brightness drift across `areas`, lighting only the painting's own
 * coloured light — the dark around it stays as it is.
 */
export interface Heat {
  /**
   * Which colours catch it: fire's reds, oranges and golds (default), frost's
   * blues, magic's magentas, lightning's bright pinks and whites, or
   * electricity's bright cyans.
   */
  light?: 'fire' | 'frost' | 'magenta' | 'lightning' | 'electric';
  areas: [number, number][][];
  soften: number;
  /** How much brighter the lava gets at a wave's crest (1: not at all). */
  strength: number;
  /** One drift back and forth, in seconds. */
  period: number;
  /** How fine the waves are (1: broad rolling waves; higher, a quicker shimmer). */
  grain?: number;
  /** Run the waves one way (x, y), like current along a bolt, instead of rolling back and forth. */
  toward?: [number, number];
}

/** Things that fall and tumble: petals, leaves or snow. */
interface Fallers {
  shape: 'petal' | 'leaf' | 'snow';
  from: Area;
  count: number;
  /** The longest fall, in cqw; each piece falls 70–100% of it. */
  fall: number;
  /** Sideways drift over the fall, in cqw (a range). */
  drift: [number, number];
  /** Width and height, in cqw. */
  size: [number, number];
  /** Colour pairs (light, dark), one picked per piece. */
  colors: [string, string][];
  /** How long one fall takes, in seconds (a range). */
  period: [number, number];
}

/**
 * Particles breathed out: puffing from `from` along `travel`, scattering
 * a little, and fading as they go — frost or embers on a breath.
 */
interface Jets {
  from: Area;
  count: number;
  /** How far each one travels (x, y in cqw); each goes 75–110% of it. */
  travel: [number, number];
  /** Sideways scatter, in cqw (either way). */
  scatter: number;
  /** Diameter range, in cqw. */
  size: [number, number];
  colors: string[];
  /** One puff's life, in seconds (a range). */
  period: [number, number];
}

interface LivingArtSpec {
  glows: Glow[];
  sway?: Sway[];
  flash?: Flash;
  heat?: Heat;
  motes?: { areas: { area: Area; count: number; rise: number; wander: number }[]; colors: string[] };
  fallers?: Fallers[];
  jets?: Jets[];
  /** A sheen of light sweeping across the card now and then. */
  sheen?: string;
}

/** Autumn leaf colours: (light, dark) pairs. */
const AUTUMN: [string, string][] = [
  ['#ffc56b', '#d9480f'],
  ['#ffdd8a', '#e8590c'],
  ['#ff9466', '#b3261e'],
  ['#f7c948', '#c2410c'],
];

/** The painted fires either side of Ragnar, traced clear of his hip armour and the vine frames. */
const RAGNAR_FIRES: [number, number][][] = [
  [
    [5.6, 50],
    [7.6, 47.6],
    [10, 46.8],
    [13.4, 47.4],
    [14.2, 50.5],
    [13.2, 53],
    [11.7, 54.2],
    [11.4, 55.2],
    [11.8, 56],
    [10, 55.9],
    [7.5, 56.6],
    [5.6, 56.7],
  ],
  [
    [38.6, 48],
    [41.5, 47],
    [43, 47.2],
    [43.2, 48.8],
    [46.4, 49.1],
    [46.4, 50.8],
    [44.2, 51.3],
    [41.6, 50.7],
    [39.6, 49.9],
    [38.6, 49.8],
  ],
];

/** Each Lord's living art on its Ascended side, keyed by the start of its name. */
const SPECS: Record<string, LivingArtSpec> = {
  // Elowen, Verdant Mother: the green-gold wisp of magic rising from her
  // raised hand flows upward, curling as it goes, and glows and breathes
  // with her palm; the four orange motes painted round her pulse; fireflies
  // drift up through the forest and the canopy above the rules; petals
  // fall from her crown.
  Elowen: {
    glows: [
      // Her palm and fingertips, and the wisp above them.
      { x: 41, y: 28.5, size: 30, color: 'rgba(255, 228, 120, 0.85)', period: 4.2 },
      { x: 42.5, y: 20, size: 38, color: 'rgba(170, 240, 110, 0.6)', period: 5.6, delay: 1.3 },
      // The motes painted into the scene.
      { x: 34, y: 14.2, size: 11, color: 'rgba(255, 175, 60, 1)', period: 2.7 },
      { x: 51.7, y: 18, size: 11, color: 'rgba(255, 175, 60, 1)', period: 3.3, delay: 0.8 },
      { x: 36.2, y: 27.9, size: 11, color: 'rgba(255, 175, 60, 1)', period: 3.9, delay: 1.9 },
      { x: 29.5, y: 36, size: 11, color: 'rgba(255, 175, 60, 1)', period: 4.6, delay: 0.4 },
    ],
    sway: [
      {
        motion: 'rise',
        areas: [
          // The green tendrils and the gold ribbon, from above her fingertips
          // up to under the name frame — kept off the rules box's left edge.
          [
            [39, 15],
            [44, 14.9],
            [48, 15.4],
            [48.6, 19],
            [47.6, 22],
            [45.5, 22.8],
            [43.6, 23.6],
            [43.2, 27],
            [42.8, 29.2],
            [41, 29.4],
            [38.6, 29.4],
            [36.4, 26],
            [36.6, 21],
            [37.8, 17],
          ],
          // The fainter green arc looping behind it, above the rules box.
          [
            [48.5, 15.3],
            [53, 15.1],
            [56.5, 16.3],
            [57, 19.5],
            [55, 22],
            [50.5, 22.2],
            [48.6, 20.5],
          ],
        ],
        still: [41, 30],
        reach: 11,
        amount: 2.4,
        // Broad curls, so each bend reads even at board size.
        grain: [0.0105, 0.005],
        push: [0.9, 0.45],
        soften: 0.6,
        // The orange mote painted in the loop (wide, or the pixels round it
        // would pull copies of it in), and the swirl's eye — a vortex turns
        // round a still centre.
        keep: [
          [51.7, 18, 4.2],
          [39.6, 22.4, 2],
        ],
      },
    ],
    motes: {
      areas: [
        // The forest round her, left of the rules.
        { area: { x: [7, 37], y: [34, 70] }, count: 15, rise: 14, wander: 5 },
        { area: { x: [8, 35], y: [14, 32] }, count: 6, rise: 6, wander: 4 },
        // The canopy strip between the name and the rules.
        { area: { x: [48, 86], y: [15, 20.5] }, count: 7, rise: 2.5, wander: 6 },
      ],
      colors: ['#ffc061', '#ffd98a', '#f7a640', '#e9f59a'],
    },
    fallers: [
      {
        shape: 'petal',
        from: { x: [6, 27], y: [16.5, 20.5] },
        count: 8,
        fall: 44,
        drift: [-4, 6],
        size: [2.7, 1.8],
        colors: [['#ffd3de', '#f07ea2']],
        period: [9, 14],
      },
    ],
    sheen: 'rgba(255, 246, 205, 0.5)',
  },

  // Fraela, Weaver of Harmony: an autumn spirit woven of roots. Her long
  // orange hair stirs in the wind; the warm sky behind her head, her crown
  // of branches and berries and the leaf at her chest glow and breathe;
  // autumn leaves tumble down the sky and past her, golden dust hangs in
  // the air, and an amber sheen sweeps across.
  Fraela: {
    glows: [
      // The warm sky behind her head.
      { x: 40, y: 17, size: 50, color: 'rgba(255, 214, 140, 0.5)', period: 6.2 },
      // Her crown, and the leaf at her chest.
      { x: 31, y: 20.5, size: 17, color: 'rgba(255, 160, 70, 0.8)', period: 3.4, delay: 0.6 },
      { x: 33, y: 32, size: 13, color: 'rgba(200, 235, 110, 0.75)', period: 4.4, delay: 1.5 },
    ],
    sway: [
      {
        motion: 'sway',
        areas: [
          // Over her left shoulder, out to the card's edge.
          [
            [27.5, 24],
            [22, 25.5],
            [14, 26.5],
            [7, 28],
            [4.6, 31],
            [5, 35.5],
            [9, 38],
            [16, 37.5],
            [21, 35.5],
            [24.5, 31.5],
            [27, 28.5],
          ],
          // Streaming out to her right, above the rules box (kept off its frame).
          [
            [33, 24],
            [40, 24.8],
            [48, 26],
            [56, 25.6],
            [62, 26],
            [66, 28],
            [63.5, 29.6],
            [55, 29.8],
            [46, 29.8],
            [43.5, 31.5],
            [43, 36],
            [39.5, 36.5],
            [37, 31],
            [33.5, 28.5],
          ],
        ],
        // Her orange hair, not her face, ears or shoulders.
        only: [2.4, -0.6, -3, -0.15],
        still: [26.5, 25],
        reach: 34,
        amount: 2.4,
        // Ripples finer along the strands (across) than over them (down).
        grain: [0.011, 0.0045],
        push: [0.35, 1],
        soften: 1.2,
      },
    ],
    motes: {
      areas: [
        // Golden dust in the sky above the rules, and round her.
        { area: { x: [6, 88], y: [14, 29] }, count: 12, rise: 3, wander: 6 },
        { area: { x: [8, 37], y: [34, 72] }, count: 8, rise: 10, wander: 4 },
      ],
      colors: ['#ffd27a', '#ffb347', '#fff0b8', '#ff9a4d'],
    },
    fallers: [
      // Down the sky and past her, left of the rules.
      {
        shape: 'leaf',
        from: { x: [5, 34], y: [13.5, 19] },
        count: 9,
        fall: 70,
        drift: [-6, 3],
        size: [3.6, 2.4],
        colors: AUTUMN,
        period: [10, 15],
      },
      // Across the sky above the rules, blown leftward, gone before the rules box.
      {
        shape: 'leaf',
        from: { x: [50, 88], y: [12.5, 15] },
        count: 6,
        fall: 19,
        drift: [-14, -5],
        size: [3.4, 2.2],
        colors: AUTUMN,
        period: [7, 10],
      },
    ],
    sheen: 'rgba(255, 222, 170, 0.45)',
  },

  // Ragnar, the Highfang: a war-chief raging in a winter storm. The storm
  // clouds behind his raised axes churn, and now and then lightning lights
  // them from within; the fires burning behind him lick upward and flare
  // (the painted flames themselves, with nothing laid over them); snow
  // drives down across the scene, a few slower flakes drifting by his sides.
  Ragnar: {
    glows: [],
    sway: [
      // The storm clouds: between his axes, and over the rules box (clear of
      // the vine frame's hanging leaves).
      {
        motion: 'sway',
        areas: [
          [
            [21, 15.4],
            [41, 15.4],
            [42, 18],
            [41.5, 22.5],
            [44, 26],
            [42.5, 28],
            [36, 27.5],
            [31, 27],
            [26, 27.5],
            [21, 28],
            [16.5, 27.5],
            [15.8, 24.5],
            [18, 21.5],
            [21, 19],
          ],
          [
            [61, 15.6],
            [89.5, 15.6],
            [89.5, 28.6],
            [62.5, 28.6],
            [61, 24],
          ],
        ],
        period: 13,
        amount: 1.6,
        grain: [0.006, 0.0045],
        push: [1, 0.6],
        soften: 1.2,
      },
      // The fires, licking upward.
      {
        motion: 'rise',
        areas: RAGNAR_FIRES,
        period: 1.8,
        amount: 0.8,
        grain: [0.03, 0.014],
        push: [0.6, 1],
        soften: 0.6,
      },
    ],
    flash: {
      areas: [
        [
          [21, 15.6],
          [41, 15.6],
          [42, 18],
          [41.5, 22.5],
          [44, 26],
          [42.5, 28],
          [36, 27.5],
          [31, 27],
          [26, 27.5],
          [21, 28],
          [16.5, 27.5],
          [15.8, 24.5],
          [18, 21.5],
          [21, 19],
        ],
        [
          [60, 15.6],
          [89.5, 15.6],
          [89.5, 28.6],
          [60.5, 28.8],
          [59.5, 23],
        ],
      ],
      soften: 1.2,
      period: 11,
      strength: 1.9,
    },
    // The fires' own light, flaring.
    heat: {
      light: 'fire',
      areas: RAGNAR_FIRES,
      soften: 0.6,
      strength: 1.45,
      period: 2.6,
      grain: 2,
    },
    fallers: [
      // Snow driving down across him, left of the rules.
      {
        shape: 'snow',
        from: { x: [6, 44], y: [13, 40] },
        count: 24,
        fall: 44,
        drift: [-7, -1],
        size: [1.1, 1.1],
        colors: [['#f6f9ff', '#f6f9ff']],
        period: [6, 10],
      },
      // A few bigger flakes drifting slowly down either side of him, under
      // his raised arms, melting away as they reach the fires.
      {
        shape: 'snow',
        from: { x: [8, 19], y: [30, 37] },
        count: 5,
        fall: 24,
        drift: [-2, 2],
        size: [1.6, 1.6],
        colors: [['#f6f9ff', '#f6f9ff']],
        period: [8, 12],
      },
      {
        shape: 'snow',
        from: { x: [37.5, 41.5], y: [30, 36] },
        count: 3,
        fall: 22,
        drift: [-2, 0],
        size: [1.6, 1.6],
        colors: [['#f6f9ff', '#f6f9ff']],
        period: [8, 12],
      },
      // And through the sky above the rules box, gone before it.
      {
        shape: 'snow',
        from: { x: [56, 90], y: [13, 16] },
        count: 9,
        fall: 17,
        drift: [-6, -2],
        size: [1, 1],
        colors: [['#f6f9ff', '#f6f9ff']],
        period: [3.5, 5.5],
      },
    ],
  },

  // Vekk, the Infinite Coil: a coiled horror in a sea of molten rock. The
  // tentacles of his crown writhe about his still head, his seven eyes burn and pulse,
  // waves of heat roll through the lava, the flames behind him lick upward,
  // and embers drift up off it all.
  Vekk: {
    glows: [
      // His eyes: the great one in the middle, three either side.
      { x: 30, y: 27.7, size: 5.5, color: 'rgba(255, 40, 60, 0.95)', period: 2.4 },
      { x: 26.6, y: 28.1, size: 4, color: 'rgba(255, 40, 60, 0.9)', period: 2.9, delay: 0.5 },
      { x: 24.6, y: 29.5, size: 3.6, color: 'rgba(255, 40, 60, 0.85)', period: 3.3, delay: 1.2 },
      { x: 27.5, y: 31, size: 3.6, color: 'rgba(255, 40, 60, 0.85)', period: 2.7, delay: 1.8 },
      { x: 33.3, y: 28.2, size: 4, color: 'rgba(255, 40, 60, 0.9)', period: 3.1, delay: 0.9 },
      { x: 34.6, y: 29.5, size: 3.6, color: 'rgba(255, 40, 60, 0.85)', period: 2.6, delay: 2.1 },
      { x: 32.3, y: 31, size: 3.6, color: 'rgba(255, 40, 60, 0.85)', period: 3.5, delay: 0.3 },
    ],
    sway: [
      // The tentacles of his crown, writhing out from his skull — it and his
      // great coils hold still, as do the rocks. Kept well inside the frame:
      // the push reaches past an area's edge.
      {
        motion: 'sway',
        areas: [
          [
            [7, 16],
            [12, 15.4],
            [42, 15.4],
            [46, 18],
            [50, 16.4],
            [56, 18],
            [57.6, 23],
            [48, 23.4],
            [44, 22.4],
            [40, 24],
            [36, 24.6],
            [32, 24],
            [26, 24.2],
            [21, 23],
            [14, 20.6],
            [7, 20],
          ],
        ],
        // The dark hide, not the fire behind it.
        only: [-2.6, 0, 2.2, 0.9],
        still: [29.5, 28],
        reach: 20,
        toward: [0.1, -1],
        period: 8,
        amount: 1.5,
        grain: [0.009, 0.009],
        push: [1, 0.35],
        soften: 1,
      },
      // The flames behind him, top right, licking upward.
      {
        motion: 'rise',
        areas: [
          [
            [56, 14.2],
            [91.6, 14.2],
            [91.6, 25.2],
            [57, 25.6],
          ],
        ],
        only: [2.5, 0, -2.5, -0.4],
        period: 2.6,
        amount: 0.9,
        grain: [0.022, 0.011],
        push: [0.55, 1],
        soften: 0.7,
      },
    ],
    heat: {
      areas: [
        [
          [5.8, 13.9],
          [92, 13.9],
          [92, 25.6],
          [46.5, 26.2],
          [45.4, 29],
          [45.4, 82],
          [23.5, 82],
          [23, 72.5],
          [5.8, 70.5],
        ],
      ],
      soften: 1,
      strength: 1.55,
      period: 9,
    },
    motes: {
      areas: [
        // Embers off the lava round him, and off the flames above the rules.
        { area: { x: [7, 43], y: [38, 80] }, count: 14, rise: 12, wander: 4 },
        { area: { x: [56, 90], y: [17, 25] }, count: 8, rise: 6, wander: 4 },
      ],
      colors: ['#ff8a2a', '#ff6a1a', '#ffa040', '#ff4a14'],
    },
  },

  // ---- Arcane ---------------------------------------------------------------

  // Aelorian, Silverdawn Marshall: a knight on a snowy mountainside. His
  // great blue cloak billows in the mountain wind — hung from his shoulders,
  // its folds and pale lining swinging most toward the hem, his armour and
  // shield holding still; cold light runs through the crystal in his
  // shield, his helm's crest and the runes on his chest (their own painted
  // glow, nothing laid over them); snow drifts down.
  Aelorian: {
    glows: [],
    sway: [
      {
        motion: 'sway',
        areas: [
          // Falling between his legs, under the chainmail, to the hem
          // (clear of his greaves and the stat circles).
          [
            [14, 56.5],
            [17, 56],
            [24.5, 56],
            [27, 53],
            [29, 55],
            [29.2, 60],
            [28.2, 65],
            [28.6, 70.5],
            [26, 72.5],
            [22.5, 70],
            [16, 68.8],
            [13.2, 67],
            [13, 61],
          ],
          // The fold down his left side, by the frame.
          [
            [7.6, 38],
            [10.5, 37.5],
            [11.5, 42],
            [10, 47],
            [9.5, 55],
            [7.6, 55],
          ],
        ],
        still: [20, 38],
        reach: 32,
        period: 6,
        amount: 2.6,
        // Broad, slow billows.
        grain: [0.007, 0.005],
        push: [1, 0.4],
        soften: 1,
      },
    ],
    // Cold light running up through the crystal, the crest and the runes:
    // over his whole figure, but only their bright, glowing blue catches it.
    heat: {
      light: 'electric',
      toward: [0.2, -1],
      areas: [
        [
          [9, 16.5],
          [30, 16.5],
          [30, 29],
          [47, 29],
          [47, 49],
          [9, 49],
        ],
      ],
      soften: 0.8,
      strength: 1.8,
      period: 3,
      grain: 1.8,
    },
    fallers: [
      {
        shape: 'snow',
        from: { x: [9, 44], y: [14, 40] },
        count: 18,
        fall: 36,
        drift: [-5, -1],
        size: [1, 1],
        colors: [['#f6f9ff', '#f6f9ff']],
        period: [7, 11],
      },
      {
        shape: 'snow',
        from: { x: [52, 90], y: [14, 17] },
        count: 7,
        fall: 14,
        drift: [-5, -2],
        size: [0.9, 0.9],
        colors: [['#f6f9ff', '#f6f9ff']],
        period: [3.5, 5],
      },
    ],
    sheen: 'rgba(200, 230, 255, 0.4)',
  },

  // Lorian, Codex Savant: an old archmage in a sea of arcane currents. The
  // currents pour out round his reaching hand — rising past it and curling
  // over, sweeping up and right across the top, running out beneath his
  // fingers — each carried continuously along its own course; light runs
  // along their bright streaks and the runes on his face; his eyes burn;
  // sparks drift.
  Lorian: {
    glows: [
      { x: 15.3, y: 26.3, size: 3.4, color: 'rgba(130, 220, 255, 0.95)', period: 3.2 },
      { x: 23.3, y: 26.2, size: 3.4, color: 'rgba(130, 220, 255, 0.95)', period: 3.2, delay: 0.4 },
    ],
    sway: [
      // Rising past the left of his hand (his fingers held still).
      {
        motion: 'flow',
        toward: [0.35, -1],
        areas: [
          [
            [41, 24],
            [47, 22],
            [50.5, 23.5],
            [50, 27],
            [48.5, 31.5],
            [44, 32],
            [40, 31],
            [39.5, 27],
          ],
        ],
        period: 2.4,
        amount: 4.6,
        grain: [0, 0],
        push: [1, 1],
        soften: 0.8,
        keep: [
          [53.5, 31, 2.6],
          [55.5, 29, 2.4],
        ],
      },
      // Sweeping right and up across the top, to the corner (clear of the
      // frame's jewel above, and of his hair).
      {
        motion: 'flow',
        toward: [1, -0.3],
        areas: [
          [
            [34, 17.5],
            [44, 17.5],
            [46, 19.6],
            [53, 19.6],
            [55, 17.5],
            [92, 17.5],
            [92, 22],
            [80, 24],
            [66, 24.5],
            [56, 25],
            [51, 23.5],
            [44, 22.5],
            [36, 22],
          ],
        ],
        period: 2.4,
        amount: 5,
        grain: [0, 0],
        push: [1, 1],
        soften: 0.8,
      },
      // Running out beneath his fingers, then turning up at the right.
      {
        motion: 'flow',
        toward: [1, -0.15],
        areas: [
          [
            [64, 26],
            [80, 25],
            [92, 23],
            [92, 31],
            [75, 31.2],
            [64, 31.2],
          ],
        ],
        period: 2.4,
        amount: 4.6,
        grain: [0, 0],
        push: [1, 1],
        soften: 0.8,
        keep: [[61.5, 29.5, 2.4]],
      },
    ],
    // Light running out along the currents' bright streaks and the runes on
    // his face: over all of them, but only the pale, glowing blues catch it.
    heat: {
      light: 'electric',
      toward: [1, -0.3],
      areas: [
        [
          [34, 17.5],
          [44, 17.5],
          [45, 19.6],
          [54, 19.6],
          [55, 17.5],
          [92, 17.5],
          [92, 31.5],
          [39, 32],
          [34, 23],
        ],
        [
          [13, 20],
          [28, 20],
          [28, 30],
          [13, 30],
        ],
      ],
      soften: 0.8,
      strength: 1.8,
      period: 3,
      grain: 1.6,
    },
    motes: {
      areas: [{ area: { x: [36, 88], y: [19, 29] }, count: 9, rise: 3, wander: 6 }],
      colors: ['#9be7ff', '#d6f4ff', '#6fc3ff', '#b9a8ff'],
    },
    sheen: 'rgba(190, 225, 255, 0.4)',
  },

  // Seralyth, Mirror of Frost: a crystal dragon breathing frost over a
  // winter night. A cold light pulses in its chest, shining out through its
  // own scales; its breath streams out of its jaws, waving as it goes, and on between the rules,
  // and snow and shards of ice puff out with it.
  Seralyth: {
    glows: [],
    sway: [
      // The breath leaving its jaws (still at the mouth), down to the rules.
      {
        motion: 'flow',
        toward: [1, 0.75],
        areas: [
          [
            [42.8, 30.2],
            [45.5, 30.6],
            [47.3, 31.8],
            [47.3, 36],
            [45.5, 35],
            [43.4, 32.6],
          ],
        ],
        still: [42.3, 30.8],
        reach: 3,
        period: 1.1,
        amount: 2.6,
        grain: [0, 0],
        push: [1, 1],
        soften: 0.5,
      },
      // The breath waving back and forth as it pours (held at the jaws; the
      // strip between the rules is too narrow to wave without pulling in
      // their silver edges, so it only streams).
      {
        motion: 'sway',
        areas: [
          [
            [42.8, 29.8],
            [46, 30],
            [47.6, 31.4],
            [47.6, 37],
            [45.2, 36.4],
            [43.2, 33.4],
          ],
        ],
        still: [42.3, 30.8],
        reach: 3.5,
        period: 2.4,
        amount: 2,
        // One broad wave across the whole stream.
        grain: [0.006, 0.008],
        push: [0.4, 1],
        soften: 0.5,
      },
      // And streaming on between the two rules boxes.
      {
        motion: 'flow',
        toward: [1, 0.08],
        areas: [
          [
            [49.6, 42.5],
            [72, 42.5],
            [72, 44.8],
            [49.6, 44.8],
          ],
        ],
        period: 1.4,
        amount: 2.4,
        grain: [0, 0],
        push: [1, 1],
        soften: 0.4,
      },
    ],
    // The cold light in its chest, swelling and fading through its scales.
    flash: {
      pulse: true,
      // The pale scales of his breast, below and right of the forearm
      // folded across it (the arm itself stays unlit).
      areas: [
        [
          [26.6, 40.6],
          [29.6, 39.9],
          [31.6, 39],
          [33, 39.4],
          [33.2, 41.6],
          [31.2, 43],
          [28.6, 43.4],
          [26.8, 42.6],
        ],
      ],
      soften: 0.9,
      period: 3.2,
      strength: 1.5,
    },
    jets: [
      // Puffing out of its jaws, gone before the rules.
      {
        from: { x: [42.6, 43.6], y: [30.5, 31.5] },
        count: 10,
        travel: [3.8, 2.8],
        scatter: 0.8,
        size: [0.5, 1.1],
        colors: ['#dff4ff', '#bfe6ff', '#e8e4ff', '#a9d8ff'],
        period: [1.1, 1.7],
      },
      // Carried on with the breath between the rules boxes.
      {
        from: { x: [49.6, 52], y: [42.8, 44.4] },
        count: 8,
        travel: [16, 0.4],
        scatter: 0.4,
        size: [0.5, 1],
        colors: ['#dff4ff', '#bfe6ff', '#e8e4ff', '#a9d8ff'],
        period: [2, 3],
      },
    ],
  },

  // ---- Chaos ----------------------------------------------------------------

  // Drazhul, Scourge of Drakenmarch: a dragon breathing chaos lightning. The
  // beam pours out of its jaws in one continuous stream (its own painted
  // pixels carried outward, following the beam's curve), current runs out
  // along every bolt, each strike lights the sky from the bolts themselves —
  // brightest beside them, fading off with no edge — its eye burns, and
  // sparks scatter.
  Drazhul: {
    glows: [{ x: 44.4, y: 17.4, size: 3, color: 'rgba(255, 110, 200, 0.95)', period: 2.6 }],
    sway: [
      // The beam leaving its jaws, nearly level (still at the mouth, so the
      // stream pours out of it), clear of its raised claw below.
      {
        motion: 'flow',
        toward: [1, 0.2],
        areas: [
          [
            [50, 21.5],
            [60, 21.5],
            [70, 23],
            [72, 25.5],
            [71, 29.5],
            [63, 28.5],
            [56, 27.5],
            [50, 27.5],
          ],
        ],
        still: [48.5, 24.5],
        reach: 9,
        period: 1,
        amount: 2.4,
        grain: [0, 0],
        push: [1, 1],
        soften: 1.2,
        keep: [[64, 33.5, 4]],
      },
      // And on toward the corner, angling down, above its wing.
      {
        motion: 'flow',
        toward: [1, 0.6],
        areas: [
          [
            [68, 23],
            [76, 25],
            [86, 29.5],
            [90, 32],
            [90, 36.5],
            [84, 36],
            [76, 33],
            [68, 30],
          ],
        ],
        period: 1,
        amount: 2.4,
        grain: [0, 0],
        push: [1, 1],
        soften: 1.2,
      },
    ],
    // Current running out along the bolts: the whole open scene, but only
    // the painted lightning catches it.
    heat: {
      light: 'lightning',
      toward: [1, 0.4],
      areas: [
        [
          [7.6, 17.5],
          [38, 17.5],
          [40, 19.5],
          [60, 19.5],
          [62, 17.5],
          [91.5, 17.5],
          [91.5, 41.5],
          [45.5, 41.5],
          [45.5, 81.5],
          [27, 81.5],
          [27, 72],
          [7.6, 72],
        ],
      ],
      soften: 1.2,
      strength: 1.8,
      period: 1.2,
      grain: 2.5,
    },
    // Each strike lights the sky from the bolts outward.
    flash: {
      light: 'lightning',
      spread: 12,
      areas: [
        [
          [6, 17.5],
          [38, 17.5],
          [40, 19.5],
          [60, 19.5],
          [62, 17.5],
          [92.5, 17.5],
          [92.5, 42.3],
          [46.5, 42.3],
          [46.5, 82],
          [26, 82],
          [26, 72.5],
          [6, 72.5],
        ],
      ],
      soften: 0.6,
      period: 7,
      strength: 1.6,
    },
    motes: {
      areas: [{ area: { x: [55, 90], y: [21, 38] }, count: 8, rise: 4, wander: 6 }],
      colors: ['#ff8ad8', '#ffc2ec', '#ff5cc0', '#e9a0ff'],
    },
  },

  // Xalith, the Shattered Mind: a storm of a mind in a body of roots. Violet
  // smoke curls up out of his crown (his branches hold still), the magic in his hand sways back and forth, current crackles
  // through the starburst in his chest and the arcs round his hand (only the
  // painted electricity — nothing laid over it), and sparks fly.
  Xalith: {
    glows: [],
    sway: [
      // The smoke, rising from his crown.
      {
        motion: 'rise',
        areas: [
          [
            [26.4, 16],
            [38.6, 16],
            [36, 18.4],
            [34.4, 20.4],
            [36, 23],
            [34, 26],
            [31, 28.6],
            [28.8, 27.6],
            [26.8, 24],
            [25.8, 19.6],
          ],
        ],
        // The violet smoke, not his branches or the burning sky.
        only: [0, -2, 3, -0.5],
        still: [31, 30],
        reach: 12,
        period: 4.5,
        amount: 1.5,
        grain: [0.012, 0.006],
        push: [0.8, 0.5],
        soften: 0.8,
      },
      // The arcs of lightning round his hand, crackling back and forth: the
      // bolt above his hand (left of his forearm) and the arcs below and
      // right of it — his arm and hand held still, clear of the frame.
      {
        motion: 'sway',
        areas: [
          [
            [4.4, 37.6],
            [7, 37.6],
            [9.4, 40],
            [11.4, 42.4],
            [11.4, 45.2],
            [9.8, 47.4],
            [8.2, 48.6],
            [6, 48.8],
            [4.4, 48.6],
          ],
          [
            [12.8, 51.6],
            [15, 50.4],
            [18, 50.2],
            [18.4, 52.4],
            [16.6, 53.4],
            [16.2, 57],
            [14.4, 57.4],
            [13.6, 55.2],
            [12.6, 54.6],
          ],
        ],
        period: 3.5,
        amount: 1.3,
        grain: [0.012, 0.01],
        push: [1, 0.6],
        soften: 0.5,
      },
    ],
    // Current crackling through him: his whole figure, but only the painted
    // electricity catches it.
    heat: {
      light: 'electric',
      areas: [
        [
          [6.2, 30],
          [46, 30],
          [46, 80],
          [26, 80],
          [26, 72],
          [6.2, 72],
        ],
      ],
      soften: 0.8,
      strength: 1.7,
      period: 1.6,
      grain: 3,
    },
    motes: {
      areas: [
        { area: { x: [7, 14], y: [47, 57] }, count: 5, rise: 5, wander: 3 },
        { area: { x: [27, 37], y: [19, 26] }, count: 5, rise: 3, wander: 3 },
      ],
      colors: ['#8fe3ff', '#c9a8ff', '#e0f6ff', '#b07cff'],
    },
  },

  // ---- Corruption -----------------------------------------------------------

  // Khaz, Warlord of Bone: a bone-lord before a burning city. The fires
  // behind him lick upward and their heat rolls across the sky, the eyes of
  // every skull glow, his cape and hair stream and his torn tabard sways
  // (his bone armour holding still), and embers rise.
  Khaz: {
    glows: [
      // His own eyes, and the skulls on his pauldron, his axe and his chest.
      { x: 31.3, y: 25.9, size: 2.6, color: 'rgba(255, 60, 30, 0.9)', period: 2.4 },
      { x: 33.8, y: 25.9, size: 2.6, color: 'rgba(255, 60, 30, 0.9)', period: 2.4, delay: 0.2 },
      { x: 11.7, y: 26.8, size: 2.4, color: 'rgba(255, 60, 30, 0.85)', period: 3.1, delay: 1 },
      { x: 14.6, y: 27.6, size: 2.4, color: 'rgba(255, 60, 30, 0.85)', period: 3.1, delay: 1.2 },
      { x: 58.8, y: 26.3, size: 2.4, color: 'rgba(255, 60, 30, 0.85)', period: 2.8, delay: 0.6 },
      { x: 61.4, y: 27.2, size: 2.4, color: 'rgba(255, 60, 30, 0.85)', period: 2.8, delay: 0.8 },
      { x: 32, y: 34.9, size: 2.2, color: 'rgba(255, 60, 30, 0.8)', period: 3.4, delay: 1.6 },
      { x: 33.9, y: 34.9, size: 2.2, color: 'rgba(255, 60, 30, 0.8)', period: 3.4, delay: 1.8 },
    ],
    sway: [
      // The burning city's flames, top right: the fire on top of the right
      // tower and at its edge — the dark towers themselves stay still.
      {
        motion: 'rise',
        areas: [
          [
            [84.4, 14.2],
            [92.6, 14.2],
            [92.6, 19.2],
            [90.6, 19.6],
            [89, 18.8],
            [87.6, 19.2],
            [86.6, 20.4],
            [85.4, 20],
            [84.4, 18.6],
          ],
          [
            [90.6, 24.4],
            [92.6, 24],
            [92.6, 27.6],
            [90.8, 27.6],
          ],
        ],
        period: 2,
        amount: 0.8,
        grain: [0.03, 0.014],
        push: [0.6, 1],
        soften: 0.6,
      },
      // The smoke and hair streaming behind him, either side of his horns —
      // only the dark smoke: his horns, the skull on his shoulder and its
      // bone spikes hold still.
      {
        motion: 'sway',
        areas: [
          [
            [5.5, 16],
            [12, 15.4],
            [19.6, 15.4],
            [21.6, 17.4],
            [22.8, 19.4],
            [20, 20.4],
            [17.6, 21.8],
            [15.4, 22.4],
            [11.5, 22],
            [7, 22.6],
            [5.5, 21],
          ],
          [
            [41.6, 15.6],
            [43.4, 15.6],
            [45.8, 17],
            [46, 19.6],
            [43.8, 21.4],
            [41.8, 21.6],
            [42.8, 19],
            [42.4, 17],
          ],
        ],
        only: [-2, 0, 1.2, 0.9],
        still: [31, 21],
        reach: 18,
        period: 7,
        amount: 1.4,
        grain: [0.01, 0.007],
        push: [0.6, 0.9],
        soften: 0.8,
      },
      // The torn tabard hanging from the skull at his belt, its tattered
      // strips swaying (held at the belt; clear of the skulls on his knees).
      {
        motion: 'sway',
        areas: [
          [
            [28, 48.5],
            [38.5, 48.5],
            [38.5, 58],
            [37.5, 68],
            [33, 70],
            [27.5, 68],
            [26.5, 58],
          ],
        ],
        still: [33.5, 46],
        reach: 22,
        period: 7,
        amount: 1.4,
        grain: [0.009, 0.006],
        push: [1, 0.3],
        soften: 0.8,
      },
    ],
    heat: {
      areas: [
        // The burning sky right of him (well clear of the frame's red jewel),
        // either side of his axe — the axe itself stays unlit.
        [
          [38, 16],
          [44, 16],
          [45, 17.5],
          [47.6, 17.5],
          [45.8, 19.8],
          [44.6, 24],
          [44.4, 28.6],
          [46.2, 31],
          [38, 31],
        ],
        [
          [66.6, 16],
          [72.6, 16],
          [71.8, 18.2],
          [69, 22],
          [68.4, 23.8],
          [70.8, 26.6],
          [73.6, 30.2],
          [74.6, 31],
          [92, 31],
          [92, 16],
        ],
      ],
      soften: 0.8,
      strength: 1.35,
      period: 8,
    },
    motes: {
      areas: [
        { area: { x: [40, 92], y: [22, 31] }, count: 12, rise: 6, wander: 5 },
        { area: { x: [8, 44], y: [40, 68] }, count: 8, rise: 10, wander: 4 },
      ],
      colors: ['#ffb347', '#ff7a2e', '#ffd27a', '#ff5a1f'],
    },
  },

  // Mirexa, Veil Regent: a vampire queen under a blood moon. Her white hair
  // streams in the wind, the blood moon pulses, the tendrils of blood beside
  // her curl and glisten, and the skull at her feet watches.
  Mirexa: {
    glows: [{ x: 33.3, y: 76.3, size: 3, color: 'rgba(255, 40, 40, 0.95)', period: 2.5 }],
    sway: [
      // Her hair: only the white of it, so the collar and spikes below and
      // the moon behind hold still.
      {
        motion: 'sway',
        areas: [
          [
            [8, 18.5],
            [13, 15.6],
            [44, 15.6],
            [45.6, 19],
            [44, 21.6],
            [38, 21.4],
            [34, 22.6],
            [31, 23.8],
            [26, 25],
            [20, 25.6],
            [13, 27.4],
            [12.6, 23],
            [8, 22],
          ],
          [
            [45, 20.4],
            [48.8, 21],
            [49, 24.4],
            [47.4, 27.6],
            [45, 29.4],
            [43, 27.6],
            [42.8, 25],
            [45.4, 23.8],
          ],
        ],
        only: [-2.5, 4, 1.4, -0.5],
        still: [38.5, 24],
        reach: 22,
        period: 8,
        amount: 1.7,
        grain: [0.01, 0.005],
        push: [0.4, 1],
        soften: 0.9,
      },
      // The tendrils of blood, curling up from below — the runes and the
      // rings painted behind them hold still.
      {
        motion: 'sway',
        areas: [
          [
            [60.6, 29],
            [63, 25.6],
            [66.4, 21.6],
            [74, 20],
            [79, 18.8],
            [84.6, 19],
            [84.6, 21],
            [78, 23.2],
            [77.8, 28],
            [77, 34.6],
            [61.4, 34.6],
          ],
        ],
        only: [4, -6, -1, -0.1],
        still: [70, 36],
        reach: 14,
        toward: [0.15, -1],
        period: 6,
        amount: 1.3,
        grain: [0.008, 0.008],
        push: [1, 0.4],
        soften: 0.6,
      },
    ],
    heat: {
      areas: [
        // The moon, and the tendrils.
        [
          [45, 15.6],
          [60, 15.6],
          [60, 23.5],
          [45, 23.5],
        ],
        [
          [61, 18],
          [81, 17],
          [81, 35],
          [61, 35],
        ],
      ],
      soften: 0.8,
      strength: 1.45,
      period: 6,
    },
    motes: {
      areas: [{ area: { x: [60, 82], y: [21, 33] }, count: 6, rise: 4, wander: 4 }],
      colors: ['#ff4a4a', '#c81e2a', '#ff7a6a'],
    },
    sheen: 'rgba(255, 200, 200, 0.35)',
  },

  // Valthorian, the Dark Oath: a death knight under a red sky. His long
  // white hair streams and its locks sway (his armour holding still), the
  // banner behind him flies, his runed blade glows like
  // metal from the forge and sheds embers, and his heart burns.
  Valthorian: {
    glows: [{ x: 31.4, y: 35.5, size: 5, color: 'rgba(255, 60, 40, 0.8)', period: 3 }],
    sway: [
      // His hair, streaming left from his crown along the top of the
      // painting: rippling up and down along its strands, like a flag. Only
      // the hair — its lower edge follows the top of his spiked pauldron,
      // which holds still.
      {
        motion: 'sway',
        areas: [
          [
            [7, 16.4],
            [16, 15.8],
            [23, 16.2],
            [26.5, 18.3],
            [25.5, 19.6],
            [21, 20.2],
            [15, 20.4],
            [12.5, 21.6],
            [7, 22],
          ],
        ],
        // The white hair, not the horns standing before it.
        only: [-0.5, 4, 0.5, -1.2],
        still: [28.5, 19],
        reach: 20,
        amount: 1.5,
        grain: [0.011, 0.0045],
        push: [0.3, 1],
        soften: 0.8,
      },
      // And the locks falling down behind his shoulder, left of the
      // pauldron: swaying side to side.
      {
        motion: 'sway',
        areas: [
          [
            [7, 21.5],
            [12, 21.5],
            [11.3, 24.5],
            [10.2, 27.5],
            [9.3, 31.5],
            [7, 31.5],
          ],
        ],
        only: [-0.5, 4, 0.5, -1.2],
        still: [28.5, 19],
        reach: 20,
        amount: 1.3,
        grain: [0.0045, 0.011],
        push: [1, 0.3],
        soften: 0.8,
      },
      // The banner, top right: held all down its pole, flying out from it.
      // Only its red cloth: the pole, the spar and the castle hold still.
      {
        motion: 'sway',
        areas: [
          [
            [77.6, 15.4],
            [80, 15.6],
            [85, 19],
            [89, 23],
            [93.4, 25.6],
            [93.4, 28.8],
            [78.4, 28.8],
            [77.8, 22],
          ],
        ],
        only: [4, -4, -1, -0.1],
        still: [76.8, 14, 78, 30],
        reach: 13,
        period: 7,
        amount: 1.6,
        grain: [0.009, 0.006],
        push: [0.5, 1],
        soften: 0.7,
      },
    ],
    heat: {
      areas: [
        // The blade, hilt to where it passes behind the rules.
        [
          [12, 44.5],
          [20, 46],
          [33, 50.5],
          [46, 54],
          [46, 59.5],
          [33, 56],
          [20, 51.5],
          [12, 49.5],
        ],
        // The fire in his chest.
        [
          [27, 29],
          [36, 29],
          [36, 40],
          [27, 40],
        ],
      ],
      soften: 0.8,
      strength: 1.6,
      period: 4.5,
      grain: 1.6,
    },
    motes: {
      areas: [{ area: { x: [16, 44], y: [45, 56] }, count: 9, rise: 9, wander: 3 }],
      colors: ['#ff6a3a', '#ff4a1a', '#ffa070', '#ff3a2a'],
    },
  },

  // ---- Divinity -------------------------------------------------------------

  // Curasais, Knight of Lumoria: a golden knight charging through a winter
  // storm. His white hood and scarf stream behind him, his horse's mane
  // flies (the mane only — the horse's head and neck hold still), the storm
  // clouds roll, and snow drives past.
  Curasais: {
    glows: [],
    sway: [
      // His hood's tail and the scarf streaming back from it, above his gold
      // shoulder plate (traced along its top edge) and clear of his helmet:
      // still at the helmet, flying freer toward the ends.
      {
        motion: 'sway',
        areas: [
          [
            [4.6, 16.4],
            [9, 15.8],
            [14, 16.8],
            [17.5, 15.2],
            [20.5, 14.6],
            [22, 16],
            [21.4, 18.4],
            [20, 19.8],
            [17.5, 20],
            [14, 20.9],
            [10.5, 22.2],
            [8, 23.4],
            [4.6, 24.8],
          ],
        ],
        still: [25.5, 19],
        reach: 14,
        period: 6,
        amount: 2.2,
        grain: [0.011, 0.006],
        push: [0.45, 1],
        soften: 0.7,
      },
      // The horse's mane: its locks along the top of the neck, from behind
      // the ears out to the flying tips — not the smooth neck below it, the
      // ears or the bridle (and his fist on the reins held still).
      {
        motion: 'sway',
        areas: [
          [
            [34, 24.4],
            [36, 23],
            [39, 22],
            [42, 20.4],
            [46, 19.6],
            [50, 20.4],
            [52.6, 21.8],
            [52.8, 24],
            [51.6, 26.4],
            [49.2, 28.4],
            [46, 30.2],
            [42, 31.6],
            [38.5, 32.6],
            [36, 32.8],
            [34, 31.2],
            [33.2, 28.4],
            [34.2, 27],
          ],
        ],
        still: [52.5, 25],
        reach: 13,
        period: 5.5,
        amount: 2,
        grain: [0.012, 0.006],
        push: [0.8, 0.6],
        soften: 0.7,
        keep: [[32, 31.5, 3.5]],
      },
      // The storm clouds right of the horse's head (clear of the emblem).
      {
        motion: 'sway',
        areas: [
          [
            [64, 17],
            [77, 17],
            [80, 20.5],
            [91.5, 20.5],
            [91.5, 38.5],
            [73, 38.5],
            [71, 30],
            [66, 23],
          ],
        ],
        period: 13,
        amount: 1.4,
        grain: [0.006, 0.0045],
        push: [1, 0.6],
        soften: 1.2,
      },
    ],
    fallers: [
      {
        shape: 'snow',
        from: { x: [8, 44], y: [14, 36] },
        count: 16,
        fall: 40,
        drift: [-6, -1],
        size: [1, 1],
        colors: [['#f6f9ff', '#f6f9ff']],
        period: [6, 10],
      },
      {
        shape: 'snow',
        from: { x: [56, 90], y: [14, 17] },
        count: 7,
        fall: 22,
        drift: [-6, -2],
        size: [1, 1],
        colors: [['#f6f9ff', '#f6f9ff']],
        period: [4, 6],
      },
    ],
    sheen: 'rgba(255, 235, 180, 0.45)',
  },

  // Maerion, High Protectorate: a celestial guardian among temple columns.
  // His silk ribbons ripple through the air, his robe billows, his hair
  // stirs round his still face, gold light runs along the trim of his robe
  // and ribbons (not his armour), and starlight sparkles.
  Maerion: {
    glows: [{ x: 38.4, y: 43, size: 4.5, color: 'rgba(140, 200, 255, 0.8)', period: 3.8 }],
    sway: [
      // The two ribbons above the rules, traced (the temple columns behind
      // them stay still): rippling up and down along their length.
      {
        motion: 'sway',
        areas: [
          [
            [46, 20.2],
            [50, 19],
            [55, 18.4],
            [60, 18.6],
            [65, 18.6],
            [70, 17],
            [75, 15.2],
            [80, 14.2],
            [93.5, 14],
            [93.5, 18],
            [88, 18.4],
            [85, 19.6],
            [80, 21],
            [75, 21.6],
            [70, 22.6],
            [65, 23.3],
            [60, 23.6],
            [55, 24],
            [50, 24.6],
            [46, 25],
          ],
          [
            [46.5, 30.4],
            [50, 31.8],
            [55, 33.6],
            [60, 34],
            [64, 33],
            [68, 30.6],
            [72, 27.6],
            [76, 25],
            [82, 23.2],
            [93.5, 22.2],
            [93.5, 28.4],
            [86, 29.6],
            [80, 32.2],
            [76, 35],
            [70, 38.2],
            [63, 40],
            [56, 39.8],
            [50, 38.6],
            [46.5, 37],
          ],
        ],
        period: 7,
        amount: 2,
        grain: [0.009, 0.004],
        push: [0.3, 1],
        soften: 0.6,
      },
      // His robe, billowing from the belt.
      {
        motion: 'sway',
        areas: [
          [
            [7.6, 46],
            [30, 46],
            [43.4, 48],
            [43.4, 70],
            [30, 71],
            [7.6, 70],
          ],
        ],
        still: [33, 43],
        reach: 30,
        period: 8,
        amount: 2,
        grain: [0.008, 0.006],
        push: [1, 0.3],
        soften: 1,
      },
      // His hair: the curls above his brow, down his left side and out to his
      // right — traced round his face (held still) and clear of the gold
      // collar on his shoulders.
      {
        motion: 'sway',
        areas: [
          [
            [22, 17.4],
            [25, 15.8],
            [28.5, 14.8],
            [33, 14.8],
            [37, 15.6],
            [39.6, 17.4],
            [37.5, 18.2],
            [35, 17.6],
            [32, 17.4],
            [29.5, 18],
            [27.8, 19.2],
            [26, 19],
            [24, 18.6],
          ],
          [
            [17.4, 24.4],
            [18.2, 21.5],
            [20, 19],
            [22.5, 17.6],
            [25.5, 19],
            [27.6, 19.8],
            [27.4, 22],
            [27.2, 24],
            [24.5, 24.4],
            [21, 24.4],
          ],
          [
            [37.6, 18.8],
            [40, 18],
            [43, 18.6],
            [46.5, 19.6],
            [47.5, 21.2],
            [45, 21.8],
            [43.6, 23.5],
            [44, 26.4],
            [43.4, 27.6],
            [41, 26.8],
            [38.4, 26],
            [37.6, 23.5],
            [37.6, 21],
          ],
        ],
        still: [32.5, 22.4],
        reach: 10,
        period: 6,
        amount: 1.8,
        grain: [0.014, 0.01],
        push: [0.7, 0.7],
        soften: 0.6,
        keep: [[32.6, 22.4, 4.4]],
      },
    ],
    heat: {
      // Gold light running along the trim of his robe and ribbons — the
      // cloth only, not the collar, shoulders or belt.
      areas: [
        [
          [46, 20.2],
          [50, 19],
          [55, 18.4],
          [60, 18.6],
          [65, 18.6],
          [70, 17],
          [75, 15.2],
          [80, 14.2],
          [93.5, 14],
          [93.5, 18],
          [88, 18.4],
          [85, 19.6],
          [80, 21],
          [75, 21.6],
          [70, 22.6],
          [65, 23.3],
          [60, 23.6],
          [55, 24],
          [50, 24.6],
          [46, 25],
        ],
        [
          [46.5, 30.4],
          [50, 31.8],
          [55, 33.6],
          [60, 34],
          [64, 33],
          [68, 30.6],
          [72, 27.6],
          [76, 25],
          [82, 23.2],
          [93.5, 22.2],
          [93.5, 28.4],
          [86, 29.6],
          [80, 32.2],
          [76, 35],
          [70, 38.2],
          [63, 40],
          [56, 39.8],
          [50, 38.6],
          [46.5, 37],
        ],
        [
          [7.6, 46],
          [30, 46],
          [43.4, 48],
          [43.4, 70],
          [30, 71],
          [7.6, 70],
        ],
      ],
      soften: 0.6,
      strength: 1.35,
      period: 8,
      grain: 1.2,
    },
    motes: {
      areas: [
        { area: { x: [8, 42], y: [46, 70] }, count: 10, rise: 6, wander: 4 },
        { area: { x: [50, 90], y: [21, 36] }, count: 6, rise: 3, wander: 5 },
      ],
      colors: ['#fff2c4', '#ffd98a', '#ffffff', '#e7c6ff'],
    },
    sheen: 'rgba(255, 240, 200, 0.45)',
  },

  // Seris, the Radiant: an angel of holy fire. Light rolls through the
  // flames of her wings (the wings themselves hold still — feathers don't
  // ripple), her golden hair streams in the updraft, the red cloth hanging
  // from her sash billows, and embers rise all round her.
  Seris: {
    glows: [],
    sway: [
      // Her hair: the long fall down her left side, below her sword arm (its
      // edge traced along the sleeve) and clear of her breastplate; the crown over her shoulder; the lock
      // beside her face (above her shoulder plate). Still at her face, so it never moves.
      {
        motion: 'sway',
        areas: [
          [
            [9.5, 38.5],
            [14, 35.2],
            [17.5, 36.4],
            [20, 37.4],
            [22.5, 38.8],
            [25, 40.6],
            [26.5, 42],
            [25.4, 44.5],
            [23.2, 47.5],
            [20.5, 50.5],
            [16.5, 51.5],
            [11.5, 50.2],
            [8, 47],
            [6.2, 41.5],
          ],
          [
            [19.8, 28.8],
            [20.4, 27],
            [23, 24.6],
            [26.5, 23],
            [28.4, 22.7],
            [28, 25.2],
            [27.2, 28],
            [26.2, 29.8],
            [23.5, 30.2],
            [20.6, 29.4],
          ],
          [
            [34.8, 22.4],
            [37, 23],
            [39, 24.8],
            [40.6, 27],
            [42.4, 28.6],
            [43, 29.8],
            [41.5, 30.4],
            [39.8, 30.6],
            [38.6, 29.4],
            [37.8, 27.4],
            [37, 25.6],
            [35.6, 24.4],
          ],
        ],
        still: [31.5, 27],
        reach: 13,
        period: 6,
        amount: 2,
        grain: [0.012, 0.006],
        push: [1, 0.6],
        soften: 0.6,
      },
      // Her robes, below the sash (the knot holds still): the streamers
      // sweeping out to the left round her gold tasset and over the stats,
      // the panel hanging between her legs, and the drape beside her right
      // greave — none of the gold plate, clear of the rules and the stats.
      {
        motion: 'sway',
        areas: [
          [
            [5, 52],
            [12, 51],
            [17, 51.5],
            [19, 54],
            [17.6, 62],
            [20, 63.5],
            [25, 60],
            [29, 58.5],
            [30, 62],
            [28, 67],
            [25, 70.5],
            [18, 72.4],
            [10, 72.6],
            [7, 71.5],
            [5, 66],
          ],
          [
            [30.4, 52],
            [35.6, 52],
            [36.6, 56.5],
            [35.3, 60],
            [34.8, 69],
            [33, 72.4],
            [29.4, 72.2],
            [29.6, 66],
            [31.2, 58],
          ],
          [
            [43, 57.2],
            [45.5, 58],
            [48, 60.8],
            [48, 70],
            [43.6, 70],
            [43.2, 63],
          ],
        ],
        still: [34.5, 49],
        reach: 16,
        period: 6.5,
        amount: 2.2,
        grain: [0.007, 0.009],
        push: [1, 0.5],
        soften: 0.8,
      },
    ],
    // Light rolling through the flames of her wings — only the burning
    // feathers: round her shield (with a margin, so its rim stays unlit),
    // her sword, fist and arms, and clear of her hair, face and armour.
    heat: {
      areas: [
        // Her left wing, beside the blade.
        [
          [9.4, 13.2],
          [16.5, 13.2],
          [17, 22.5],
          [15.8, 23.6],
          [11.8, 23.4],
          [10.3, 19],
        ],
        // And below her fist, under the sword arm.
        [
          [4.6, 26.6],
          [7.6, 26.2],
          [8.6, 29.8],
          [10.4, 31],
          [10.6, 34.4],
          [13.5, 35.2],
          [12, 37],
          [8, 38],
          [4.6, 38.5],
        ],
        // Her right wing, round the top and right of the shield.
        [
          [50, 22],
          [52, 15.5],
          [60, 13.8],
          [93.5, 13.8],
          [93.5, 50.5],
          [72.4, 50.5],
          [75.9, 44.8],
          [79, 38],
          [80.2, 30],
          [80.2, 25.6],
          [79, 24.6],
          [72, 22.4],
          [66, 21.2],
          [60, 22.4],
          [53.8, 24],
          [51, 27.5],
          [49.5, 29],
        ],
        // And the flames below her shield arm, left of the shield.
        [
          [46, 39.4],
          [50, 39],
          [54.8, 39],
          [56.6, 40],
          [58.2, 43.8],
          [63, 49.6],
          [64.5, 51.3],
          [47, 51.3],
          [46, 48],
        ],
      ],
      soften: 0.6,
      strength: 1.4,
      period: 6,
      grain: 1.2,
    },
    motes: {
      areas: [
        { area: { x: [8, 44], y: [30, 68] }, count: 12, rise: 12, wander: 5 },
        { area: { x: [58, 91], y: [26, 48] }, count: 8, rise: 9, wander: 4 },
      ],
      colors: ['#ffd27a', '#ffb347', '#ff8a2a', '#fff0b8'],
    },
    sheen: 'rgba(255, 225, 160, 0.5)',
  },
};

export function livingArtFor(card: CardInstance): LivingArtSpec | null {
  if (card.type !== 'NexusLord' || !card.isFlipped) return null;
  const key = Object.keys(SPECS).find((k) => card.name.startsWith(k));
  return key ? SPECS[key] : null;
}

/** A repeatable random sequence, so the scene's layout doesn't reshuffle on every render. */
function seeded(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

type Vars = CSSProperties & Record<`--${string}`, string | number>;

/**
 * The painting itself, moving where the spec says: a canvas over the art,
 * clear wherever nothing moves (so the card's own image shows there).
 */
function MovingPainting({ motion, src }: { motion: PaintingMotion; src: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    return startPaintingMotion(host, src, motion);
  }, [motion, src]);
  return <div ref={ref} className="living-art-moving" />;
}

export function LivingArt({ spec, src }: { spec: LivingArtSpec; src?: string }) {
  const { motes, fallers, jets } = useMemo(() => {
    const r = seeded(7919);
    const between = ([a, b]: [number, number]) => a + r() * (b - a);
    const motes: Vars[] = [];
    spec.motes?.areas.forEach(({ area, count, rise, wander }) => {
      for (let i = 0; i < count; i++) {
        const period = 6 + r() * 6;
        const size = 1.8 + r() * 1.8;
        motes.push({
          left: `${between(area.x)}%`,
          top: `${between(area.y)}%`,
          width: `${size}cqw`,
          height: `${size}cqw`,
          '--c': spec.motes!.colors[Math.floor(r() * spec.motes!.colors.length)],
          '--dx1': `${(r() - 0.5) * 2 * wander}cqw`,
          '--dy1': `${-rise * (0.35 + r() * 0.3)}cqw`,
          '--dx2': `${(r() - 0.5) * 2 * wander}cqw`,
          '--dy2': `${-rise * (0.8 + r() * 0.4)}cqw`,
          '--o': (0.75 + r() * 0.25).toFixed(2),
          animationDuration: `${period.toFixed(2)}s, ${(1.1 + r() * 1.6).toFixed(2)}s`,
          animationDelay: `${(-r() * period).toFixed(2)}s, ${(-r() * 2).toFixed(2)}s`,
        });
      }
    });
    const fallers: { shape: Fallers['shape']; style: Vars }[] = [];
    spec.fallers?.forEach((f) => {
      for (let i = 0; i < f.count; i++) {
        const period = between(f.period);
        const [c1, c2] = f.colors[Math.floor(r() * f.colors.length)];
        const k = 0.85 + r() * 0.3;
        fallers.push({
          shape: f.shape,
          style: {
            left: `${between(f.from.x)}%`,
            top: `${between(f.from.y)}%`,
            width: `${f.size[0] * k}cqw`,
            height: `${f.size[1] * k}cqw`,
            '--fall': `${f.fall * (0.7 + r() * 0.3)}cqw`,
            '--drift': `${between(f.drift)}cqw`,
            '--spin': `${(r() < 0.5 ? -1 : 1) * (160 + r() * 200)}deg`,
            '--sway': `${1.5 + r() * 2}cqw`,
            '--c1': c1,
            '--c2': c2,
            animationDuration: `${period.toFixed(2)}s`,
            animationDelay: `${(-(i / f.count) * period - r()).toFixed(2)}s`,
          },
        });
      }
    });
    const jets: Vars[] = [];
    spec.jets?.forEach((j) => {
      for (let i = 0; i < j.count; i++) {
        const period = between(j.period);
        const k = 0.75 + r() * 0.35;
        const size = between(j.size);
        jets.push({
          left: `${between(j.from.x)}%`,
          top: `${between(j.from.y)}%`,
          width: `${size}cqw`,
          height: `${size}cqw`,
          '--c': j.colors[Math.floor(r() * j.colors.length)],
          '--dx': `${j.travel[0] * k}cqw`,
          '--dy': `${j.travel[1] * k + (r() - 0.5) * 2 * j.scatter}cqw`,
          '--o': (0.7 + r() * 0.3).toFixed(2),
          '--spin': `${(r() < 0.5 ? -1 : 1) * (90 + r() * 180)}deg`,
          animationDuration: `${period.toFixed(2)}s`,
          animationDelay: `${(-(i / j.count) * period - r() * 0.3).toFixed(2)}s`,
        });
      }
    });
    return { motes, fallers, jets };
  }, [spec]);

  return (
    <div className="living-art" aria-hidden="true">
      {src && (spec.sway || spec.heat || spec.flash) && <MovingPainting motion={spec} src={src} />}
      {spec.glows.map((g, i) => (
        <span
          key={`g${i}`}
          className="living-art-glow"
          style={{
            left: `${g.x}%`,
            top: `${g.y}%`,
            width: `${g.size}cqw`,
            height: `${g.size}cqw`,
            '--c': g.color,
            animationDuration: `${g.period}s`,
            animationDelay: `${-(g.delay ?? 0)}s`,
          } as Vars}
        />
      ))}
      {motes.map((m, i) => (
        <span key={`m${i}`} className="living-art-mote" style={m} />
      ))}
      {fallers.map((f, i) => (
        <span key={`p${i}`} className={`living-art-faller is-${f.shape}`} style={f.style}>
          <span />
        </span>
      ))}
      {jets.map((j, i) => (
        <span key={`j${i}`} className={`living-art-jet${i % 3 === 0 ? ' is-ice' : ''}`} style={j} />
      ))}
      {spec.sheen && <span className="living-art-sheen" style={{ '--c': spec.sheen } as Vars} />}
    </div>
  );
}
