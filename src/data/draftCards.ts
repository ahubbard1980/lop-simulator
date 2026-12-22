import type { CardType } from '../engine/types';
import type { Affinity } from './affinities';
import type { Rarity } from './rarity';
import type { PrimaryCardType } from '../net/cardDrafts';
import type { CardTemplate } from './placeholderCards';
import type { NexusLordOption, NexusLordSide } from './nexusLordCards';
import { CARD_DRAFTS_SNAPSHOT } from './cardDraftsSnapshot';

// The Card Editor's drafts are the source of truth for card data going
// forward: scripts/syncCardDrafts.mjs snapshots every Published draft
// (workflow: Draft -> Ready -> Published) into cardDraftsSnapshot.ts, and
// this module merges that snapshot over the static hand-transcribed pools
// at load. A draft that
// edits an existing card (matched by cardKey, the same "<affinity>::<name>"
// convention as src/deck/cardPool.ts's cardKey — not imported from there to
// keep this module out of that one's import cycle) replaces it in place;
// a brand-new draft is appended to its pool. Static cards with no draft
// survive untouched, so the editor doesn't need to cover the whole catalog
// before becoming authoritative.
export interface CardDraftSnapshotEntry {
  /** "<affinity>::<name>" of the live card this draft edits, or null for a
   * brand-new card. */
  cardKey: string | null;
  /** The draft's own id — stable across renames, so an alternate-art
   * printing's artId (see CardTemplate.artId) never shifts. */
  draftId?: string;
  name: string;
  type: PrimaryCardType;
  secondaryTypes: string[];
  affinity: Affinity;
  cost?: number;
  /** Display values — "X" (X/X tokens) is as valid as a number. */
  power?: number | string;
  toughness?: number | string;
  /** Nexus Lord stats — the face's value circles (Attack back-face only). */
  attack?: number;
  intelligence?: number;
  leadership?: number;
  health?: number;
  /** Nexus Lord floating-box texts in visual top-to-bottom order — combined
   * with rulesText (the bottom plaque) into the face's reference rules text
   * when the lord merges into the game (see applyDraftsToNexusLords). */
  nlBoxTexts?: string[];
  rarity?: Rarity;
  set?: string;
  entersReady?: boolean;
  rulesText?: string;
  flavorText?: string;
  showFlavorText: boolean;
  status: string;
  /** The draft's own rendered card image, downloaded by the sync script
   * into public/cards/published/. Every published card renders its own
   * picture — there's no falling back to an older baked image (missing art
   * is handled by giving the draft placeholder art in the editor). */
  imageUrl?: string;
}

// Editor taxonomy -> engine CardType. Nexus Lords map to null (skipped, see
// above); everything else is a direct or collapsing rename.
const ENGINE_TYPE_BY_PRIMARY: Record<PrimaryCardType, CardType | null> = {
  Creature: 'Creature',
  'Champion Creature': 'Champion',
  'Ancient Creature': 'Ancient',
  Enchantment: 'Enchantment',
  'Ancient Enchantment': 'Ancient Enchantment',
  Chant: 'Chant',
  Relic: 'Relic',
  'Ancient Relic': 'Ancient Relic',
  'Creature - Token': 'Token',
  Token: 'Token',
  'Nexus Lord': null,
  'Nexus Lord Back': null,
  'Basic Leyline': 'Leyline',
  'Imbued Leyline': 'Leyline',
};

// Which static pool a draft merges into.
export type DraftPoolCategory = 'spell' | 'leyline' | 'token';
function categoryOf(type: PrimaryCardType): DraftPoolCategory {
  if (type === 'Basic Leyline' || type === 'Imbued Leyline') return 'leyline';
  if (type === 'Creature - Token' || type === 'Token') return 'token';
  return 'spell';
}

function templateKey(affinity: Affinity, name: string): string {
  return `${affinity}::${name}`;
}

function draftToTemplate(entry: CardDraftSnapshotEntry): CardTemplate | null {
  const type = ENGINE_TYPE_BY_PRIMARY[entry.type] ?? null;
  if (!type) return null;
  const template: CardTemplate = { name: entry.name, type, affinity: entry.affinity };
  if (entry.cost !== undefined) template.cost = entry.cost;
  // The engine's stats are numbers — a non-numeric printed value like "X"
  // has no fixed stat, so it's omitted here exactly like the live pool's
  // existing X/X token (Chaos Spawn), whose rules text carries the meaning.
  if (typeof entry.power === 'number') template.power = entry.power;
  if (typeof entry.toughness === 'number') template.toughness = entry.toughness;
  if (entry.power === 'X' || entry.toughness === 'X') template.xStats = true;
  if (entry.rulesText) template.rulesText = entry.rulesText;
  if (entry.flavorText && entry.showFlavorText) template.flavorText = entry.flavorText;
  if (entry.set) template.set = entry.set;
  if (entry.entersReady !== undefined) template.entersReady = entry.entersReady;
  if (entry.imageUrl) template.imageUrl = entry.imageUrl;
  if (entry.draftId) template.draftId = entry.draftId;
  // A Basic Leyline is identified live by having NO rarity (see
  // cardPool.ts's isBasicLeyline), so the draft's rarity field is dropped
  // for basics and defaulted for imbued ones to preserve that invariant.
  if (entry.type === 'Basic Leyline') {
    // no rarity
  } else if (entry.type === 'Imbued Leyline') {
    template.rarity = entry.rarity ?? 'Uncommon';
  } else if (entry.rarity) {
    template.rarity = entry.rarity;
  }
  return template;
}

function applyDrafts(pool: CardTemplate[], entries: CardDraftSnapshotEntry[]): CardTemplate[] {
  if (entries.length === 0) return pool;
  const next = [...pool];
  // Some printed names legitimately repeat within an affinity (the two
  // Primal Ursari tokens) — each same-key draft consumes the NEXT matching
  // pool slot instead of all piling onto the first, so both live entries
  // get replaced rather than one being replaced twice. Each draft carries
  // its own full data + render, so which duplicate lands on which slot
  // doesn't matter.
  const consumed = new Set<number>();
  // Drafts that edit a live card claim their own slot first, so a brand-new
  // draft that happens to share the name (an alternate art) can't take it.
  const ordered = [...entries.filter((e) => e.cardKey), ...entries.filter((e) => !e.cardKey)];
  for (const entry of ordered) {
    const template = draftToTemplate(entry);
    if (!template) continue;
    const key = entry.cardKey ?? templateKey(template.affinity, template.name);
    const idx = next.findIndex((card, i) => !consumed.has(i) && templateKey(card.affinity, card.name) === key);
    // The draft wins outright, its own rendered image included — published
    // cards always ship their editor render (see the sync script), so the
    // old baked picture is never kept as a fallback.
    if (idx >= 0) {
      next[idx] = template;
      consumed.add(idx);
    } else {
      next.push(template);
    }
  }
  return tagRepeatPrintings(next, entries);
}

// A name printed more than once within an affinity — alternate arts of a
// basic Leyline or token, or two different tokens that share a name — needs
// one deck/lookup key per printing (see cardKey in deck/cardPool.ts). The
// printing a draft edits in place by that exact key (or, failing that, the
// static card) stays primary with the plain key, so decks saved before the
// second art existed still resolve to the card they meant; every other
// printing gets an artId derived from its draft id, which is stable however
// the pool is ordered. A repeat with no draft id has nothing stable to key
// on and is left as-is (the lookup keeps whichever comes last).
function tagRepeatPrintings(pool: CardTemplate[], entries: CardDraftSnapshotEntry[]): CardTemplate[] {
  const cardKeyByDraftId = new Map(entries.filter((e) => e.draftId).map((e) => [e.draftId!, e.cardKey]));
  const groups = new Map<string, number[]>();
  pool.forEach((card, i) => {
    const key = templateKey(card.affinity, card.name);
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  const out = [...pool];
  groups.forEach((indices, key) => {
    if (indices.length < 2) return;
    const rank = (i: number) => {
      const { draftId } = pool[i];
      if (!draftId) return 1; // static card
      return cardKeyByDraftId.get(draftId) === key ? 0 : 2;
    };
    const primary = [...indices].sort((a, b) => rank(a) - rank(b) || a - b)[0];
    indices.forEach((i) => {
      const { draftId } = pool[i];
      if (i !== primary && draftId) out[i] = { ...pool[i], artId: `art-${draftId.slice(0, 8)}` };
    });
  });
  return out;
}

const entriesByCategory: Record<DraftPoolCategory, CardDraftSnapshotEntry[]> = {
  spell: [],
  leyline: [],
  token: [],
};
CARD_DRAFTS_SNAPSHOT.forEach((entry) => {
  if (entry.type === 'Nexus Lord' || entry.type === 'Nexus Lord Back') return;
  entriesByCategory[categoryOf(entry.type)].push(entry);
});

// A draft can re-home a live card — change its affinity (a Divinity relic
// becoming Prismatic) or its pool category (a spell becoming a token). The
// draft itself merges into its NEW bucket, but the original static entry
// would be left stranded in the old pool under the old identity, so every
// pool getter first drops static cards whose key is claimed by a draft
// that now lives in a different bucket.
const claimedKeyBucket = new Map<string, string>();
(['spell', 'leyline', 'token'] as const).forEach((category) => {
  entriesByCategory[category].forEach((entry) => {
    if (entry.cardKey) claimedKeyBucket.set(entry.cardKey, `${category}:${entry.affinity}`);
  });
});
function withoutRelocated(pool: CardTemplate[], bucketOf: (card: CardTemplate) => string): CardTemplate[] {
  return pool.filter((card) => {
    const claimed = claimedKeyBucket.get(templateKey(card.affinity, card.name));
    return claimed === undefined || claimed === bucketOf(card);
  });
}

// Merged-pool caches — the snapshot is static per build, so each pool only
// needs merging once however often the getters run (deck-builder lists call
// them per render).
const spellPoolCache = new Map<Affinity, CardTemplate[]>();
export function applyDraftsToSpellPool(pool: CardTemplate[], affinity: Affinity): CardTemplate[] {
  const cached = spellPoolCache.get(affinity);
  if (cached) return cached;
  const merged = applyDrafts(
    withoutRelocated(pool, () => `spell:${affinity}`),
    entriesByCategory.spell.filter((e) => e.affinity === affinity),
  );
  spellPoolCache.set(affinity, merged);
  return merged;
}

let leylinePoolCache: CardTemplate[] | null = null;
export function applyDraftsToLeylinePool(pool: CardTemplate[]): CardTemplate[] {
  leylinePoolCache ??= applyDrafts(
    withoutRelocated(pool, (card) => `leyline:${card.affinity}`),
    entriesByCategory.leyline,
  );
  return leylinePoolCache;
}

let tokenPoolCache: CardTemplate[] | null = null;
export function applyDraftsToTokenPool(pool: CardTemplate[]): CardTemplate[] {
  tokenPoolCache ??= applyDrafts(
    withoutRelocated(pool, (card) => `token:${card.affinity}`),
    entriesByCategory.token,
  );
  return tokenPoolCache;
}

// ---- Nexus Lords ----
// A lord is two drafts (front face type 'Nexus Lord', ascended back
// 'Nexus Lord Back'), paired by cardKey base ("<affinity>::<name>" with the
// ::front/::back suffix stripped; new lords pair by affinity+name). A lord
// only merges when BOTH faces are published with renders — a one-faced
// lord would be unplayable, so an incomplete pair just leaves the static
// entry (if any) in place until the other face ships.

function nlSideFromEntry(entry: CardDraftSnapshotEntry, back: boolean): NexusLordSide {
  return {
    imageUrl: entry.imageUrl!,
    // The face's full reference text: floating boxes top-to-bottom, then
    // the bottom plaque — mirroring how the printed card reads. (The game
    // never lays this text out; the render already has it baked in.)
    rulesText: [...(entry.nlBoxTexts ?? []), entry.rulesText ?? ''].filter(Boolean).join('\n'),
    intelligence: entry.intelligence ?? 0,
    leadership: entry.leadership ?? 0,
    health: entry.health ?? 0,
    ...(back && entry.attack !== undefined ? { attack: entry.attack } : {}),
  };
}

// Lords whose printed name has changed, from the name their cardKey keeps
// ("Arcane::Aelorian, Silverdawn Marshall") to today's. Saved decks hold the
// Lord's full name, so decks from before the change are read through this.
const renamedLords = new Map<string, string>();
for (const entry of CARD_DRAFTS_SNAPSHOT) {
  if (entry.type !== 'Nexus Lord' || !entry.cardKey) continue;
  const original = entry.cardKey.slice(entry.cardKey.indexOf('::') + 2).replace(/::front$/, '');
  if (original !== entry.name) renamedLords.set(original, entry.name);
}

/** A Nexus Lord's name as it's printed today, given that or the one it had before. */
export function currentLordName(name: string): string {
  return renamedLords.get(name) ?? name;
}

/** The name a renamed Nexus Lord's cardKey still carries (its drafts' identity), given today's name. */
export function originalLordName(name: string): string {
  for (const [original, now] of renamedLords) if (now === name) return original;
  return name;
}

let nexusLordCache: Partial<Record<Affinity, NexusLordOption[]>> | null = null;
export function applyDraftsToNexusLords(
  base: Partial<Record<Affinity, NexusLordOption[]>>,
): Partial<Record<Affinity, NexusLordOption[]>> {
  if (nexusLordCache) return nexusLordCache;
  const pairs = new Map<string, { front?: CardDraftSnapshotEntry; back?: CardDraftSnapshotEntry }>();
  for (const entry of CARD_DRAFTS_SNAPSHOT) {
    if (entry.type !== 'Nexus Lord' && entry.type !== 'Nexus Lord Back') continue;
    const key = entry.cardKey?.replace(/::(front|back)$/, '') ?? templateKey(entry.affinity, entry.name);
    const pair = pairs.get(key) ?? {};
    pair[entry.type === 'Nexus Lord Back' ? 'back' : 'front'] = entry;
    pairs.set(key, pair);
  }
  const next: Partial<Record<Affinity, NexusLordOption[]>> = {};
  for (const [affinity, options] of Object.entries(base) as [Affinity, NexusLordOption[]][]) {
    next[affinity] = [...options];
  }
  for (const [key, pair] of pairs) {
    if (!pair.front?.imageUrl || !pair.back?.imageUrl) continue;
    const { front, back } = pair;
    const option: NexusLordOption = {
      name: front.name,
      affinity: front.affinity,
      set: front.set ?? back.set ?? 'Awakening',
      front: nlSideFromEntry(front, false),
      back: nlSideFromEntry(back, true),
    };
    const list = (next[front.affinity] ??= []);
    // Matched by the lord's ORIGINAL name (the cardKey base) so a renamed
    // lord replaces its old entry instead of appearing beside it.
    const originalName = key.slice(key.indexOf('::') + 2);
    const idx = list.findIndex((o) => o.name === originalName);
    if (idx >= 0) list[idx] = option;
    else list.push(option);
  }
  nexusLordCache = next;
  return next;
}
