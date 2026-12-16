import type { CardInstance, GameState, PlayerId } from './types';

// Keyword checks the reducer itself relies on, kept free of the card pools
// (cardEffects.ts reads those) so the reducer stays a small, pure module.

// The ascended clause: "{ascendedchaos}…" (also printed "{acenddedprimal}"),
// running to the end of its paragraph.
const ASCENDED_RE = /\{a[a-z]*ded[a-z]*\}([^\n]*)/i;
// Reminder text: "Rush*(This enters the field ready and isn't Bound.)*".
const REMINDER_RE = /\*?\([^)]*\)\*?/g;
// A reminder with the card's next sentence straight after it, on the same
// line: "Prepared *(…)* When you cast a divine card, gain 1 life."
const REMINDER_END_RE = /\*?\([^)]*\)\*?(?=[ \t]*[A-Z])/g;
// "{ascendedchaos}This has Rush." — the whole clause, nothing conditional.
const ASCENDED_RUSH_RE = /^\s*This (?:has|gains) Rush\s*(?:\.|$)/i;

/** A card's text without its ascended clause, and that clause on its own. */
export function splitAscended(text: string): { base: string; ascended: string | null } {
  const m = text.match(ASCENDED_RE);
  if (!m) return { base: text, ascended: null };
  return { base: text.replace(m[0], ''), ascended: m[1] };
}

/**
 * Does this card attach to the one it's dropped on? A Sigil (a plain
 * Enchantment — an Ancient one stands alone) or an Armament (a Relic that
 * Arms: "Arm 2", "Armed creature gets…"), onto a creature, another
 * permanent, or a Nexus Lord.
 */
export function isAttachment(card: Pick<CardInstance, 'type' | 'rulesText'>): boolean {
  if (card.type === 'Enchantment') return true;
  return card.type === 'Relic' && /\barm(?:ed)?\b/i.test(card.rulesText ?? '');
}

/** Whether `player`'s Nexus Lord is on its ascended (back) side. */
export function isAscended(state: GameState, player: PlayerId): boolean {
  return Object.values(state.cards).some((c) => c.zone === 'nexusLord' && c.owner === player && c.isFlipped);
}

/**
 * The keywords a card prints on its opening line: "Rush, Stampede",
 * "Rush*(This enters the field ready…)*", or (older text) "Rush. When …".
 */
function keywordLine(text: string): string[] {
  const first = text.replace(REMINDER_END_RE, '\n').replace(REMINDER_RE, '').split(/\n|\./)[0];
  return first.split(',').map((k) => k.trim().toLowerCase());
}

/**
 * Whether a card has Rush ("This enters the field ready and isn't Bound."):
 * printed as a keyword, or granted by its own ascended clause while its
 * controller's Nexus Lord is ascended. Rush that hangs on a condition ("If
 * the enemy attacked this turn, this has Rush.") or is granted by another
 * card is left to the player.
 */
export function hasRush(rulesText: string | undefined, ascended: boolean): boolean {
  if (!rulesText) return false;
  const { base, ascended: clause } = splitAscended(rulesText);
  if (keywordLine(base).includes('rush')) return true;
  return ascended && clause !== null && ASCENDED_RUSH_RE.test(clause.replace(REMINDER_RE, ''));
}

/**
 * Whether a creature comes into play ready: it has Rush, or prints Prepared
 * ("This enters ready and is Bound."). Being Bound is the players' to keep.
 * Prepared granted by another card is left to them too.
 */
export function arrivesReady(rulesText: string | undefined, ascended: boolean): boolean {
  return hasRush(rulesText, ascended) || (!!rulesText && keywordLine(splitAscended(rulesText).base).includes('prepared'));
}
