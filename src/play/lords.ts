import type { CSSProperties } from 'react';
import type { Affinity } from '../data/affinities';
import { getNexusLordTemplates } from '../data/cardPools';
import type { CardTemplate } from '../data/placeholderCards';
import { STARTER_DECKS } from '../deck/starterDecks';
import type { StarterDeck } from '../deck/types';

// The Nexus Lords as the setup screen shows them. Who exists, their names and
// their cards come from the game's own card data (getNexusLordTemplates);
// this file only adds how each one is presented: the painting, where its face
// sits, the size of the name and a line about how the deck plays.
//
// A Lord with no entry below (a new one from the Card Editor) still works: it
// joins its affinity's row and its card stands in for the painting.

export interface AffinityGroup {
  affinity: Affinity;
  tint: string;
}

/** The affinities in roster order, with the colour each wears on these screens. */
export const ROSTER: AffinityGroup[] = [
  { affinity: 'Divinity', tint: '#ffd27d' },
  { affinity: 'Corruption', tint: '#fa8871' },
  { affinity: 'Arcane', tint: '#8dd9fc' },
  { affinity: 'Primal', tint: '#aad685' },
  { affinity: 'Chaos', tint: '#f09fea' },
];

export function tintOf(affinity: Affinity): string {
  return ROSTER.find((g) => g.affinity === affinity)?.tint ?? '#efcc87';
}

interface LordLook {
  /** A painting wide enough to fill the stage edge to edge. */
  wide?: boolean;
  /** Where the face sits across the painting, in %. */
  focal: number;
  /** Where the crop sits down the painting, in %. */
  head?: number;
  /** The name's size on the stage, in vw. */
  nameSize: number;
  /** The face on the card image, for the round-up portraits: background size, x and y, in %. */
  crop: [number, number, number];
  /** How the deck plays, in two short sentences. */
  summary: string;
}

const LOOKS: Record<string, LordLook> = {
  seris: {
    wide: true, focal: 69.7, nameSize: 6.8, crop: [282.93, 19.33, 21.94],
    summary: 'Shelter your allies with Wards. Turn every life you gain into a stronger front line.',
  },
  curasais: {
    focal: 42, nameSize: 4.99, crop: [341.18, 18.29, 16.62],
    summary: 'Rally the knights of Lumoria. Give them the strength to charge and still hold the gate.',
  },
  maerion: {
    focal: 50, nameSize: 4.88, crop: [305.27, 8.97, 17.52],
    summary: 'Turn attackers away before they strike. Cast divine spells for less until it’s time to pass judgment.',
  },
  valthorian: {
    wide: true, focal: 67, nameSize: 3.96, crop: [351.51, 32.13, 17.24],
    summary: 'Strip the choices from your rival’s hand. Seize their army for one decisive turn.',
  },
  mirexa: {
    focal: 45, nameSize: 5.67, crop: [386.67, 28.11, 16.56],
    summary: 'Mark your hunters with Blood. Each strike drains life from the enemy and restores your own.',
  },
  khaz: {
    focal: 48, head: 0, nameSize: 6.7, crop: [282.93, 16.89, 18.21],
    summary: 'Raise a second army from the fallen. Turn each loss into another soldier for the march.',
  },
  seralyth: {
    wide: true, focal: 69, nameSize: 4.73, crop: [365.62, 31.17, 17.55],
    summary: 'Freeze the enemy line. Take the initiative with a host of icy Reflections.',
  },
  lorian: {
    focal: 45, nameSize: 5.8, crop: [292.5, 18.83, 18.26],
    summary: 'See the next draw before your rival does. Find the spell that turns the entire battle.',
  },
  aelorian: {
    focal: 49, head: 0, nameSize: 4.66, crop: [354.54, 8.93, 18.06],
    summary: 'Lead the Elves and Soldiers of Silverdawn. Build up their ranks with every attack.',
  },
  elowen: {
    wide: true, focal: 74, nameSize: 5.25, crop: [292.5, 17.97, 18.3],
    summary: 'Raise a garden with each new ally. Channel its power to summon towering creatures.',
  },
  ragnar: {
    focal: 44, nameSize: 5.46, crop: [335.72, 23.63, 16.87],
    summary: 'Lead the Ursari into battle. Give your pack the fury to strike the turn they arrive.',
  },
  fraela: {
    focal: 48, nameSize: 5.66, crop: [292.92, 14.25, 18.77],
    summary: 'Grow your allies together. Move their strength where your rival least expects it.',
  },
  xalith: {
    wide: true, focal: 74, nameSize: 5.61, crop: [254.35, 9.86, 19.77],
    summary: 'Bend the dice in your favor. Reduce even the mightiest foe to a helpless Spawn.',
  },
  drazhul: {
    wide: true, focal: 68, nameSize: 4.8, crop: [390, 35.63, 18.28],
    summary: 'Fill the skies with Dragon Whelps. Let each fallen Dragon fuel the next burst of flame.',
  },
  vekk: {
    focal: 44, nameSize: 6.7, crop: [265.53, 16.48, 41.06],
    summary: 'Slip past the enemy line with a swarm of Spawns. Tear reality open to make room for more.',
  },
};

export interface Lord {
  /** The first name in lower case: 'seris'. */
  slug: string;
  /** 'Seris' */
  name: string;
  /** 'the Radiant' */
  epithet: string;
  /** 'Seris, the Radiant': the card's name, which decks refer to. */
  fullName: string;
  affinity: Affinity;
  tint: string;
  card: CardTemplate;
  /** The painting behind the setup screen, if this Lord has one. */
  art: string | null;
  look: LordLook;
}

function toLord(card: CardTemplate, tint: string): Lord {
  const comma = card.name.indexOf(',');
  const name = comma === -1 ? card.name : card.name.slice(0, comma);
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const known = LOOKS[slug];
  return {
    slug,
    name,
    epithet: comma === -1 ? '' : card.name.slice(comma + 1).trim(),
    fullName: card.name,
    affinity: card.affinity,
    tint,
    card,
    art: known ? `/play/art/${slug}.webp` : null,
    look: known ?? { focal: 50, nameSize: Math.min(6.7, 38 / Math.max(5, name.length)), crop: [300, 18, 19], summary: '' },
  };
}

/** Every Lord that can be played, in roster order. */
export const LORDS: Lord[] = ROSTER.flatMap(({ affinity, tint }) => {
  const order = Object.keys(LOOKS);
  const rank = (l: Lord) => (order.includes(l.slug) ? order.indexOf(l.slug) : order.length);
  return getNexusLordTemplates(affinity)
    .map((card) => toLord(card, tint))
    .sort((a, b) => rank(a) - rank(b));
});

export const FIRST_LORD = LORDS.find((l) => l.slug === 'seris') ?? LORDS[0];

export function lordBySlug(slug: string | null | undefined): Lord | undefined {
  return slug ? LORDS.find((l) => l.slug === slug) : undefined;
}

export function lordByName(fullName: string | null | undefined): Lord | undefined {
  return fullName ? LORDS.find((l) => l.fullName === fullName) : undefined;
}

/** The starter deck that ships for a Lord. */
export function starterFor(lord: Lord): StarterDeck | null {
  return STARTER_DECKS.find((d) => d.nexusLordName === lord.fullName) ?? null;
}

/** "Seris Starter": starter decks are stored under the Lord's full name. */
export function starterTitle(lord: Lord): string {
  return `${lord.name} Starter`;
}

/** The Lord's face, cut from the card image. */
export function portraitStyle(lord: Lord): CSSProperties {
  const [size, x, y] = lord.look.crop;
  return { backgroundImage: `url("${lord.card.imageUrl}")`, backgroundSize: `${size}% auto`, backgroundPosition: `${x}% ${y}%` };
}
