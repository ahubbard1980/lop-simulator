import type { CardInstance, GameState, PlayerId } from './types';
import { arrivesReady, hasRush, isAscended } from './keywords';
import { isSeated } from './leylineStep';
import { isCreature, isMorphed, isType } from './creatureTypes';

// Is a player out of things to do with the Action this turn?
//
// When they are, passing them the Action only makes them pass it straight
// back, so the reducer doesn't (PASS_ACTION): the Action stays where it is,
// they're shown as out of actions, and the other player's next pass begins
// Concentrate.
//
// A player has an option while any of these holds:
//   • a card they can pay for: in hand (Leylines aside — those are played in
//     the Leyline step or Concentrate), or castable from a Dustrealm;
//   • a creature that can attack, and their one combat of the turn unused;
//   • their Lord's Edict, with the Focus for it, and no Lord Action taken;
//   • an ascended Lord's Signature they can pay for;
//   • an activated ability on one of their cards (a Champion's Edict, "{exhaust}:
//     …", "Sacrifice this: …"), or one their Lord or an Enchantment lends it.
//
// The sandbox knows what is on the cards and on the board, not everything the
// players know, so every guess leans one way: in doubt, they still have an
// option, and nothing changes from passing by hand. If it's wrong the other
// way, the player says so ("I can still act", STILL_ACTING) and isn't called
// out of actions again this turn.
//
// This runs inside the reducer, so it reads nothing but the state. What a
// turn has used up is kept in GameState.turnUse (reducer.ts noteUse).

export { isCreature };

const NUMBERS: Record<string, number> = { a: 1, an: 1, another: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };
const toNumber = (word: string): number => NUMBERS[word.toLowerCase()] ?? (Number(word) || 1);

/** Reminder text, which explains a keyword rather than adding to the card. */
const withoutReminders = (text: string) => text.replace(/\*?\([^)]*\)\*?/g, ' ');

/** A card's rules as they stand: a Lord's current side. */
const liveText = (card: CardInstance) => (card.zone === 'nexusLord' && card.isFlipped ? card.backRulesText : card.rulesText) ?? '';

// ---------- Activated abilities ----------

interface Ability {
  exhaust: boolean;
  resonance: number;
  focus: number;
  /** Any other price, in words: "Sacrifice this", "Remove a Blood Counter". */
  price: string;
  effect: string;
  /** Used from the Dustrealm rather than from play. */
  fromDust: boolean;
}

/** "{ascendedchaos}", also printed "{acenddedprimal}". */
const ASCENDED = /^\{a[a-z]*ded[a-z]*\}\s*/i;
const PRICE = /^(?:sacrifice|remove|banish|discard|lose|pay)\b/i;

/** One ability out of a paragraph ("{exhaust}, {resonance:2}: Learn 1."), or null if it isn't an activated one. */
function parseAbility(paragraph: string, ascended: boolean): Ability | null {
  let text = paragraph.replace(/^[\s*]+/, '');
  if (ASCENDED.test(text)) {
    if (!ascended) return null;
    text = text.replace(ASCENDED, '');
  }
  text = text.replace(/^\{action[a-z]*\}:?\s*/i, '');
  // Concentrate abilities belong to the next phase.
  if (/^\*?concentrate/i.test(text)) return null;
  const arm = text.match(/^Arm (\d+)/);
  if (arm) return { exhaust: false, resonance: Number(arm[1]), focus: 0, price: '', effect: 'Arm', fromDust: false };
  // The colon that ends the cost, not one inside an icon ("{focus:2}").
  const plain = text.replace(/\{([a-z]+):(\w+)\}/gi, (_, icon, n) => `{${icon} ${n}}`);
  const at = plain.indexOf(':');
  if (at < 0) return null;
  const cost = plain.slice(0, at);
  const effect = plain.slice(at + 1).trim();
  const icons = /\{(?:exhaust|resonance \w+|focus \w+)\}/i.test(cost);
  const price = cost
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,]+|[\s,]+$/g, '');
  if (price ? !PRICE.test(price) : !icons) return null;
  return {
    exhaust: /\{exhaust\}/i.test(cost),
    resonance: Number(cost.match(/\{resonance (\d+)\}/i)?.[1] ?? 0),
    focus: Number(cost.match(/\{(?:white)?focus (\d+)\}/i)?.[1] ?? 0),
    price,
    effect,
    fromDust: /from your dustrealm/i.test(price) || /^if this is in your dustrealm/i.test(effect),
  };
}

const parsed = new Map<string, Ability[]>();
/** Every activated ability a text prints. The same few hundred texts come up over and over, so each is read once. */
function abilitiesIn(text: string, ascended: boolean): Ability[] {
  const key = `${ascended ? 1 : 0}${text}`;
  let found = parsed.get(key);
  if (!found) {
    found = withoutReminders(text)
      .split('\n')
      .map((p) => parseAbility(p, ascended))
      .filter((a): a is Ability => a !== null);
    parsed.set(key, found);
  }
  return found;
}

/** `Plants you control have "{exhaust}: Channel {resonance:1}."` — who, and what they get. */
const LENDS = /([A-Z][\w' ]*?)(?: tokens?)? you control have\s*["“]([^"”]+)["”](\s*until end of turn)?/g;

const CHANNEL = /^channel \{resonance (\d+)\}|^add (\d+) to your resonance/i;
/** "{exhaust}: Gain 1 Focus. Do this if you have gained life this turn." — no Action, and Concentrate allows it. */
const FREE_FOCUS = /^gain 1 focus\. do this/i;

// ---------- One player's side of the board ----------

interface Side {
  state: GameState;
  player: PlayerId;
  /** Their cards in play: field, Leyline Row and Lord. */
  inPlay: CardInstance[];
  lord: CardInstance | undefined;
  ascended: boolean;
  abilities: (card: CardInstance) => Ability[];
}

function sideOf(state: GameState, player: PlayerId): Side {
  const inPlay = Object.values(state.cards).filter(
    (c) => c.owner === player && (c.zone === 'field' || c.zone === 'leylineRow' || c.zone === 'nexusLord'),
  );
  const ascended = isAscended(state, player);
  // One lent "until end of turn" (Elowen's Edict) is there once Focus has been spent on it.
  const edictUsed = !!state.turnUse?.[player]?.lordActed || (state.turnUse?.[player]?.focus ?? 0) > 0;
  const lent: { to: string; text: string }[] = [];
  for (const card of inPlay) {
    for (const line of withoutReminders(liveText(card)).split('\n')) {
      if (ASCENDED.test(line.trim()) && card.zone !== 'nexusLord' && !ascended) continue;
      for (const m of line.matchAll(LENDS)) {
        if (!m[3] || edictUsed) lent.push({ to: m[1].replace(/s$/, '').toLowerCase(), text: m[2] });
      }
    }
  }
  return {
    state,
    player,
    inPlay,
    lord: inPlay.find((c) => c.zone === 'nexusLord'),
    ascended,
    abilities: (card) => isMorphed(card) ? [] : [
      ...(card.zone === 'nexusLord' ? [] : abilitiesIn(card.rulesText ?? '', ascended)),
      ...lent.filter((l) => card.zone === 'field' && (card.name.toLowerCase().includes(l.to) || isType(card, ...l.to.split(' ').slice(-1)))).flatMap((l) => abilitiesIn(l.text, ascended)),
    ],
  };
}

/** Came into play this turn and not free of Bound: it can't attack, or exhaust for its own ability. */
function isBound(side: Side, card: CardInstance): boolean {
  if (!isCreature(card) || card.arrivedTurn !== side.state.turn || card.temp?.some((t) => t.keyword === 'Rush')) return false;
  if (hasRush(card.rulesText, side.ascended) || /\bRush\b/.test(withoutReminders(card.rulesText ?? ''))) return false;
  // Something of theirs may have given it Rush: "Chaotic creatures you
  // control gain Rush", "conjure two 1/1 chaotic Spawns with Rush".
  if (card.exhausted || arrivesReady(card.rulesText, side.ascended)) return true;
  return !Object.values(side.state.cards).some(
    (c) =>
      c.owner === side.player &&
      c.id !== card.id &&
      c.zone !== 'hand' &&
      c.zone !== 'deck' &&
      /(?:gains?|with|have|has) Rush\b/.test(withoutReminders(liveText(c)).replace(/This (?:has|gains) Rush/g, '')),
  );
}

const canExhaust = (side: Side, card: CardInstance) => !card.exhausted && !isBound(side, card);

/** What this card can Channel right now, and whether it has to exhaust to. */
function channels(side: Side, card: CardInstance): number {
  let most = 0;
  for (const a of side.abilities(card)) {
    const m = a.effect.match(CHANNEL);
    if (!m || (a.exhaust && !canExhaust(side, card))) continue;
    if (a.focus > focusOf(side) || (a.focus > 0 && !a.exhaust)) continue;
    most = Math.max(most, Number(m[1] ?? m[2]));
  }
  return most;
}

const focusOf = (side: Side) => side.state.players[side.player].focus;
const usedThisTurn = (side: Side) => side.state.turnUse?.[side.player];

/** Resonance they could pay with: what they've Channeled and not spent, and everything still ready to Channel. */
function resonanceOf(side: Side): number {
  const leylines = side.inPlay.filter((c) => c.zone === 'leylineRow');
  const primal = leylines.filter((c) => c.affinity === 'Primal').length;
  // Totem of the Ancient Pulse: "If you control 6 or more leylines, Primal leylines you control channel {resonance:2}."
  const pulse = side.ascended && leylines.length >= 6 && side.inPlay.some((c) => /Primal leylines you control channel \{resonance:2\}/i.test(c.rulesText ?? ''));
  // Elowen ascended: "If you control 8 or more Primal Leylines, Plants … channel {resonance:2} instead."
  const eight = primal >= 8 && /Plants you control channel \{resonance:2\} instead/i.test(side.lord ? liveText(side.lord) : '');
  let total = side.state.players[side.player].resonance + (usedThisTurn(side)?.channeled ?? 0);
  for (const card of side.inPlay) {
    if (card.zone === 'leylineRow') {
      if (!card.exhausted) total += pulse && card.affinity === 'Primal' ? 2 : 1;
      continue;
    }
    const n = channels(side, card);
    total += eight && n === 1 && /plant/i.test(card.name) ? 2 : n;
  }
  // Thalara's Edict: some creature of theirs Channels until end of turn.
  if ((usedThisTurn(side)?.focus ?? 0) > 0 && side.inPlay.some((c) => /it gains "\{exhaust\}: Channel/i.test(c.rulesText ?? ''))) total += 1;
  return total;
}

// ---------- Casting ----------

const BASIC_AFFINITIES = new Set(['Prismatic', undefined]);

/** The least this card could cost them now. */
function leastCost(side: Side, card: CardInstance): number {
  let cost = card.cost ?? 0;
  const own = card.rulesText ?? '';
  if (/This costs\b[^.]*\bless\b/i.test(own) || /\bthis costs\b[^.]*\bless to (?:cast|summon)/i.test(own)) {
    const floor = /to a minimum of \{resonance:(\d+)\}/i.exec(own);
    const each = /\{resonance:(\d+)\} ?less[^.]*\bfor each\b/i.test(own);
    const fixed = /costs \{resonance:(\d+)\} ?less/i.exec(own);
    if (each) cost = Math.min(cost, Number(floor?.[1] ?? 0));
    else cost -= fixed ? Number(fixed[1]) : 3; // "costs X less": X is at most half of an Intelligence
  }
  // "The next divine spell you cast this turn cost {resonance:1}less to
  // cast." — a Lord's Edict (Maerion), so only once it's been used.
  for (const c of side.inPlay) {
    // Used from the menu, it's kept exactly (TurnUse.divineLess).
    if (c.id === card.id || (c.zone === 'nexusLord' && (usedThisTurn(side)?.lordActed || !lordActed(side)))) continue;
    const m = /\b(divine )?spells? you cast[^.]*costs? \{resonance:(\d+)\} ?less/i.exec(liveText(c));
    if (m && (!m[1] || card.affinity === 'Divinity')) cost -= Number(m[2]);
  }
  if (card.affinity === 'Divinity') cost -= usedThisTurn(side)?.divineLess ?? 0;
  return Math.max(0, cost);
}

function canCast(side: Side, card: CardInstance, resonance: number, anyAffinity = false): boolean {
  if (card.type === 'Leyline' || card.type === 'NexusLord' || card.type === 'Token') return false;
  if (leastCost(side, card) > resonance) return false;
  if (/cast this only if you have not activated edicts/i.test(card.rulesText ?? '') && (usedThisTurn(side)?.focus ?? 0) > 0) return false;
  // A spell needs a Leyline of its affinity in play, even an exhausted one.
  const leylines = side.inPlay.filter((c) => c.zone === 'leylineRow');
  return leylines.some((l) => anyAffinity || BASIC_AFFINITIES.has(card.affinity) || l.affinity === card.affinity || l.affinity === 'Prismatic');
}

function hasCastable(side: Side, resonance: number): boolean {
  const all = Object.values(side.state.cards);
  const mine = all.filter((c) => c.owner === side.player);
  if (mine.some((c) => c.zone === 'hand' && canCast(side, c, resonance))) return true;

  const dust = mine.filter((c) => c.zone === 'dustrealm');
  const bodies = dust.filter(isCreature).length;
  const cheaper = side.inPlay.some((c) => /Creatures with Reassemble require banishing one fewer/i.test(c.rulesText ?? '')) ? 1 : 0;
  for (const c of dust) {
    const text = c.rulesText ?? '';
    // "Reassemble 2 (You may cast this from your dustrealm by banishing two other creature cards …)"
    const again = /\bReassemble (\d+)/.exec(text);
    if (again && bodies - (isCreature(c) ? 1 : 0) >= Math.max(1, Number(again[1]) - cheaper) && canCast(side, c, resonance)) return true;
    // "Consecrate 2 … You may cast this from your dustrealm this turn."
    const blessed = /\bConsecrate (\d+)/.exec(text);
    if (blessed && /cast this from your dustrealm this turn/i.test(text) && (usedThisTurn(side)?.healed ?? 0) >= Number(blessed[1]) && canCast(side, c, resonance)) return true;
    for (const a of abilitiesIn(text, side.ascended)) if (a.fromDust && a.resonance <= resonance && a.focus <= focusOf(side)) return true;
  }
  // Valthorian ascended: a card discarded to his Edict, out of the enemy's Dustrealm.
  if (side.lord && /from an enemy.s Dustrealm/i.test(liveText(side.lord)) && lordActed(side)) {
    if (all.some((c) => c.owner !== side.player && c.zone === 'dustrealm' && canCast(side, c, resonance, true))) return true;
  }
  return false;
}

// ---------- Combat ----------

function canAttack(side: Side, card: CardInstance): boolean {
  if (card.zone !== 'field' || !isCreature(card) || card.attachedTo || card.exhausted || isBound(side, card)) return false;
  if (isMorphed(card)) return true;
  const text = withoutReminders(card.rulesText ?? '');
  if (/This cannot attack/i.test(text) && !(side.ascended && /\{a[a-z]*ded[a-z]*\}This can attack/i.test(text))) return false;
  if (card.power !== 0) return true;
  // A 0-attack creature (a Plant) has nothing to attack with, unless
  // something might be raising its attack.
  return (
    Object.keys(card.counters).some((k) => k.startsWith('+')) ||
    card.temp?.some((t) => (t.power ?? 0) > 0) ||
    side.inPlay.some((c) => c.attachedTo === card.id || /(?:gets?|gains?|have|has) \+[1-9X]/.test(liveText(c)))
  );
}

/** Exhausting this creature, or pointing it at the enemy, could only be an attack. */
export function looksLikeAttack(state: GameState, card: CardInstance): boolean {
  if (card.zone !== 'field' || !isCreature(card)) return false;
  const side = sideOf(state, card.owner);
  return canAttack(side, card) && !side.abilities(card).some((a) => a.exhaust);
}

/** How much Resonance exhausting this permanent Channels (0 if it doesn't). */
export function channelOf(state: GameState, card: CardInstance): number {
  if (card.zone === 'leylineRow') return card.resonanceLocked ? 0 : 1;
  if (card.zone !== 'field') return 0;
  const side = sideOf(state, card.owner);
  // Elowen ascended, with 8 Primal Leylines: her Plants Channel 2.
  const twice =
    isType(card, 'Plant') &&
    /Plants you control channel \{resonance:2\} instead/i.test(side.lord ? liveText(side.lord) : '') &&
    side.inPlay.filter((c) => c.zone === 'leylineRow' && c.affinity === 'Primal').length >= 8;
  return (twice ? 2 : 1) * side.abilities(card).reduce((n, a) => {
    const m = a.exhaust && !a.focus ? a.effect.match(CHANNEL) : null;
    return m ? Math.max(n, Number(m[1] ?? m[2])) : n;
  }, 0);
}

// ---------- The Lord ----------

const EDICT = /\{(?:white)?focus:(\d+)\}/i;

/** The Edict's cost on one side of a Lord, with whatever raises or lowers it. */
function edictCost(side: Side, text: string | undefined): number | null {
  const m = EDICT.exec(text ?? '');
  return m ? costNow(side, Number(m[1]), true) : null;
}

/** A printed Edict or Ultimate cost, with whatever raises or lowers it. */
function costNow(side: Side, printed: number, edict: boolean): number {
  let cost = printed;
  for (const c of Object.values(side.state.cards)) {
    if (c.zone !== 'field') continue;
    const rules = c.rulesText ?? '';
    // Throne of Burden, Herald of Final Covenant.
    const more = c.owner !== side.player && /Enemy (?:edicts|ultimates) and (?:edicts|ultimates) cost (\d+) (?:more|additional)/i.exec(rules);
    if (more) cost += Number(more[1]);
    // Helm of Foresight, worn by the Lord.
    if (edict && c.attachedTo === side.lord?.id && /edicts cost 1 less focus/i.test(rules)) cost = Math.max(1, cost - 1);
  }
  // A Frosted Lord's abilities cost 1 more.
  return cost + ((side.lord?.counters.Frost ?? 0) > 0 ? 1 : 0);
}

/**
 * Has their Lord acted this turn (one Edict or Ultimate a turn)? All the
 * sandbox sees is Focus being spent, so: yes, once they've spent at least an
 * Edict's worth — unless their Champions' own Focus abilities could account
 * for every bit of it.
 */
function lordActed(side: Side): boolean {
  if (usedThisTurn(side)?.lordActed) return true;
  const spent = usedThisTurn(side)?.focus ?? 0;
  if (!spent || !side.lord) return false;
  const costs = [edictCost(side, side.lord.rulesText), edictCost(side, side.lord.backRulesText)].filter((n): n is number => n !== null);
  if (!costs.length || spent < Math.min(...costs)) return false;
  const others = Object.values(side.state.cards)
    .filter((c) => c.owner === side.player && (c.zone === 'field' || (c.zone === 'dustrealm' && c.type === 'Champion')))
    .flatMap((c) => abilitiesIn(c.rulesText ?? '', side.ascended).map((a) => a.focus))
    .filter((n) => n > 0);
  const reach = new Set([0]);
  for (let n = 1; n <= spent; n++) if (others.some((c) => reach.has(n - c))) reach.add(n);
  return !reach.has(spent);
}

/** Has this player's Lord used its one Edict or Ultimate of the turn? */
export const lordHasActed = (state: GameState, player: PlayerId): boolean => lordActed(sideOf(state, player));

/** What an Edict or Ultimate printed at this much Focus costs them now. */
export const lordCost = (state: GameState, player: PlayerId, printed: number, edict: boolean): number => costNow(sideOf(state, player), printed, edict);

const countersNamed = (card: CardInstance, name: string) =>
  Object.entries(card.counters).reduce((n, [k, v]) => (k.toLowerCase().includes(name.trim().toLowerCase()) ? n + v : n), 0);

/** An ascended Lord's Signature with a price: "*Scourge Breath* - Remove three Cinder counters: …". */
function canUseSignature(side: Side): boolean {
  const { lord } = side;
  if (!lord?.isFlipped) return false;
  for (const line of (lord.backRulesText ?? '').split('\n')) {
    const m = /^\s*\*[^*]+\*\s*[-–—]\s*(Remove|Sacrifice)\s+(\w+)\s+([^:.]+)/i.exec(line);
    if (!m) continue;
    const [, verb, count, what] = m;
    const creatures = side.inPlay.filter((c) => c.zone === 'field' && isCreature(c));
    if (/sacrifice/i.test(verb)) {
      const kind = /(\w+?)s? you control/i.exec(what)?.[1].toLowerCase();
      if (creatures.some((c) => !kind || kind === 'creature' || c.name.toLowerCase().includes(kind) || (c.rulesText ?? '').toLowerCase().includes(kind))) return true;
      continue;
    }
    const name = what.split(/\s+counters?/i)[0];
    const on = /creatures you control/i.test(what) ? creatures : [lord];
    if (on.reduce((n, c) => n + countersNamed(c, name), 0) >= toNumber(count)) return true;
  }
  return false;
}

// ---------- Everything else in play ----------

function canPayPrice(side: Side, card: CardInstance, price: string): boolean {
  if (!price) return true;
  const creatures = side.inPlay.filter((c) => c.zone === 'field' && isCreature(c)).length;
  if (/sacrifice another creature/i.test(price)) return creatures >= (isCreature(card) ? 2 : 1);
  if (/sacrifice (?:a|one) creature/i.test(price)) return creatures >= 1;
  const counter = /remove (\w+) ([\w+/-]+) counters?/i.exec(price);
  if (counter) return countersNamed(card, counter[2]) >= toNumber(counter[1]);
  return true;
}

function hasAbility(side: Side, resonance: number): boolean {
  // A Leyline whose free Focus they may have earned ("Gain 1 Focus. Do this
  // if you have Learned this turn") could be what pays for an Edict.
  return side.inPlay.some((card) =>
    side.abilities(card).some((a) => {
      if (a.fromDust || CHANNEL.test(a.effect) || FREE_FOCUS.test(a.effect)) return false;
      if (a.exhaust && !canExhaust(side, card)) return false;
      // Exhausted for its own ability, it isn't there to Channel.
      const pool = resonance - (a.exhaust && !card.exhausted ? (card.zone === 'leylineRow' ? 1 : channels(side, card)) : 0);
      return a.resonance <= pool && a.focus <= freeFocus(side) && canPayPrice(side, card, a.price);
    }),
  );
}

/** Their Focus, counting any a ready Leyline might give them on the spot. */
function freeFocus(side: Side): number {
  return focusOf(side) + side.inPlay.filter((c) => c.zone === 'leylineRow' && !c.exhausted && abilitiesIn(c.rulesText ?? '', side.ascended).some((a) => FREE_FOCUS.test(a.effect))).length;
}

/** What `player` could still do with the Action, or null if there's nothing. */
export function optionLeft(state: GameState, player: PlayerId): 'card' | 'attack' | 'edict' | 'signature' | 'ability' | null {
  const side = sideOf(state, player);
  const resonance = resonanceOf(side);
  if (hasCastable(side, resonance)) return 'card';
  if (!usedThisTurn(side)?.attacked?.length && side.inPlay.some((c) => canAttack(side, c))) return 'attack';
  const cost = side.lord ? edictCost(side, liveText(side.lord)) : null;
  if (cost !== null && cost <= freeFocus(side) && !lordActed(side)) return 'edict';
  if (canUseSignature(side)) return 'signature';
  if (hasAbility(side, resonance)) return 'ability';
  return null;
}

/**
 * Is the Action being kept from this player: shown as out of actions, or
 * Goldfish's empty seat? The other player's next pass then begins Concentrate.
 */
export function actionSkips(state: GameState, player: PlayerId): boolean {
  if (state.scripted) return false;
  return !!state.noActions?.includes(player) || !isSeated(state, player);
}

/** Nothing left to play, attack with or activate this turn. */
export function outOfActions(state: GameState, player: PlayerId): boolean {
  // The tutorial scripts its own passing; and a player who said they can still act is believed.
  if (state.scripted || state.turnUse?.[player]?.stillActing) return false;
  return optionLeft(state, player) === null;
}
