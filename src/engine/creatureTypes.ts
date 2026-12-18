import { CARD_DRAFTS_SNAPSHOT } from '../data/cardDraftsSnapshot';
import type { CardInstance } from './types';

// What a creature is: the types on its card (Elf, Soldier, Skeleton…). Cards
// in play don't carry them, so they're looked up by name in the published
// card data; a token or an unpublished card also counts as what it's called
// ("Dragon Whelp" is a Dragon and a Whelp).

const CREATURES = new Set(['Creature', 'Champion', 'Ancient', 'Token']);
export const isCreature = (card: Pick<CardInstance, 'type'>): boolean => CREATURES.has(card.type);

let quick: Set<string> | null = null;
/** A Chant that can be cast in response: an Interrupt. */
export function isInterrupt(card: Pick<CardInstance, 'type' | 'name'>): boolean {
  quick ??= new Set(CARD_DRAFTS_SNAPSHOT.filter((c) => c.type === 'Chant' && c.secondaryTypes.includes('Interrupt')).map((c) => c.name));
  return card.type === 'Chant' && quick.has(card.name);
}

let byName: Map<string, Set<string>> | null = null;

function printedTypes(name: string): Set<string> {
  if (!byName) {
    byName = new Map();
    for (const entry of CARD_DRAFTS_SNAPSHOT) {
      if (!/Creature|Token/.test(entry.type)) continue;
      const words = byName.get(entry.name) ?? new Set<string>();
      // "Solaren Soldier", "Dragon Whelp": each word counts.
      entry.secondaryTypes.flatMap((t) => t.split(/\s+/)).forEach((w) => words.add(w.toLowerCase()));
      byName.set(entry.name, words);
    }
  }
  return byName.get(name) ?? new Set();
}

/** Turned into a 1/1 chaotic Spawn with no abilities until end of turn (Xalith). */
export const isMorphed = (card: CardInstance): boolean => !!card.temp?.some((t) => t.spawn);

/** Is this creature any of these types ("Elf", "Soldier")? */
export function isType(card: CardInstance, ...types: string[]): boolean {
  if (!isCreature(card)) return false;
  const also = card.types?.map((t) => t.toLowerCase()) ?? [];
  if (isMorphed(card)) return types.some((t) => t === 'Spawn' || also.includes(t.toLowerCase()));
  if (/This is all Creature types/i.test(card.rulesText ?? '')) return true;
  const printed = printedTypes(card.name);
  const named = card.type === 'Token' || printed.size === 0 ? card.name.toLowerCase().split(/\s+/) : [];
  return types.some((t) => {
    const want = t.toLowerCase();
    return printed.has(want) || named.includes(want) || also.includes(want);
  });
}

/** Every type printed on it, or given to it. */
export const creatureTypesOf = (card: CardInstance): string[] =>
  [...new Set([...printedTypes(card.name), ...(card.types ?? [])].map((t) => t.replace(/^./, (l) => l.toUpperCase())))];

/** Its affinity as it stands. */
export const affinityOf = (card: CardInstance): string | undefined => (isMorphed(card) ? 'Chaos' : (card.became?.affinity ?? card.affinity));

let lords: Map<string, { intelligence: number; leadership: number }> | null = null;

/** A Nexus Lord's printed Intelligence or Leadership, on the side it's showing. */
export function lordStat(lord: CardInstance, stat: 'intelligence' | 'leadership'): number {
  if (!lords) {
    lords = new Map();
    for (const entry of CARD_DRAFTS_SNAPSHOT) {
      if (!entry.type.startsWith('Nexus Lord')) continue;
      lords.set(`${entry.name}|${entry.type.endsWith('Back')}`, { intelligence: entry.intelligence ?? 0, leadership: entry.leadership ?? 0 });
    }
  }
  return (lords.get(`${lord.name}|${lord.isFlipped}`) ?? lords.get(`${lord.name}|false`))?.[stat] ?? 0;
}
