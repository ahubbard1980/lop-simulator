import { playerName, pushLog, tallyOf } from '../boardOps';
import type { Action } from '../actions';
import { isCreature } from '../creatureTypes';
import { lordOf, other } from '../effects';
import { cannotAttack, has, huntsThrough, isBound, isUnblockable, resistanceOf, statsOf, takesFirst } from '../stats';
import type { Attack, CardInstance, CombatState, Division, GameState, PlayerId } from '../types';
import { tookAction } from './cast';
import { gainLife, hurt, type Hit } from './damage';
import { emit } from './events';
import { makeItem } from './run';

// Combat, step by step (Comprehensive Rules 9):
//
//   attackers → responses → blockers → responses → Swiftstrike damage →
//   everyone else's damage → the end of combat
//
// This says who may attack and block, and deals the damage. flow.ts moves it
// from one step to the next, with the response windows in between.

// ---------- Who can fight ----------

const onField = (c: CardInstance | undefined): c is CardInstance => !!c && c.zone === 'field' && isCreature(c) && !c.attachedTo;

/** Why this creature can't attack now, or null. */
export function whyNoAttack(state: GameState, c: CardInstance): string | null {
  if (!onField(c)) return 'Only creatures attack';
  if (c.attackedTurn === state.turn) return 'It has already attacked this turn';
  if (c.exhausted) return 'It’s exhausted';
  if (isBound(state, c)) return 'It’s Bound this turn';
  if (cannotAttack(state, c)) return 'It can’t attack';
  return null;
}

export const attackersOf = (state: GameState, player: PlayerId): CardInstance[] =>
  Object.values(state.cards).filter((c) => c.owner === player && onField(c) && !whyNoAttack(state, c));

/** What a creature with Hunt can attack in place of the enemy: creatures there since before this turn. */
export const preyFor = (state: GameState, hunter: CardInstance): CardInstance[] =>
  has(state, hunter, 'Hunt') ? Object.values(state.cards).filter((c) => c.owner !== hunter.owner && onField(c) && c.arrivedTurn !== state.turn) : [];

/** Can this player declare combat now — with something worth attacking with? */
export function canDeclare(state: GameState, player: PlayerId): boolean {
  if (state.scripted || state.combat || state.pending?.length || state.leylineStep || state.turnTriggers?.length || state.concentrate || state.ending) return false;
  if (state.mode !== 'goldfish' && state.actionHolder !== player) return false;
  return couldAttack(state, player);
}

/** …as far as their creatures go. */
export const couldAttack = (state: GameState, player: PlayerId): boolean => !state.turnUse?.[player]?.fought && attackersOf(state, player).some((c) => (statsOf(state, c)?.attack ?? 1) > 0);

/** Why this creature can't block that attacker, or null. */
export function whyNoBlock(state: GameState, blocker: CardInstance, attacker: CardInstance): string | null {
  const attack = state.combat?.attacks.find((a) => a.cardId === attacker.id);
  if (!attack) return 'It isn’t attacking';
  if (attack.prey) return 'A hunting creature can’t be blocked';
  if (!onField(blocker) || blocker.owner === attacker.owner) return 'Only your creatures can block';
  if (blocker.exhausted) return 'It’s exhausted';
  if (blocker.temp?.some((t) => t.cantBlock)) return 'It can’t block this turn';
  const only = state.turnUse?.[blocker.owner]?.onlyBlock;
  if (only && !only.includes(blocker.id)) return 'Only the pile the die chose can block this turn';
  if (state.combat!.attacks.some((a) => a.prey === blocker.id)) return 'It’s being hunted';
  if (isUnblockable(state, attacker)) return `${attacker.name} can’t be blocked`;
  if (has(state, attacker, 'Soar') && !has(state, blocker, 'Soar') && !has(state, blocker, 'Reach')) return 'Only Soar or Reach can block Soar';
  if (has(state, attacker, 'Impose') && (statsOf(state, blocker)?.attack ?? 0) <= 1) return 'Impose: attack 1 or less can’t block it';
  return null;
}

/** Creatures that could block something. */
export function blockersOf(state: GameState): CardInstance[] {
  const c = state.combat;
  if (!c) return [];
  const attackers = c.attacks.map((a) => state.cards[a.cardId]).filter(Boolean);
  return Object.values(state.cards).filter((b) => b.owner === other(c.player) && onField(b) && attackers.some((a) => !whyNoBlock(state, b, a)));
}

/** The player choosing blockers now, if it's that moment. */
export const blockingPlayer = (state: GameState): PlayerId | null => (state.combat?.step === 'blocking' && !state.pending?.length ? other(state.combat.player) : null);

// ---------- Declaring ----------

export function declareAttackers(draft: GameState, action: Extract<Action, { type: 'DECLARE_ATTACKERS' }>) {
  const player = draft.mode === 'goldfish' ? (draft.cards[action.attacks[0]?.cardId]?.owner ?? action.player) : action.player;
  if (!canDeclare(draft, player)) return;
  const seen = new Set<string>();
  const attacks: Attack[] = [];
  for (const { cardId, prey } of action.attacks) {
    const c = draft.cards[cardId];
    if (!c || c.owner !== player || seen.has(cardId) || whyNoAttack(draft, c)) return;
    if (prey && !preyFor(draft, c).some((p) => p.id === prey)) return;
    seen.add(cardId);
    attacks.push({ cardId, blockers: [], ...(prey ? { prey } : {}) });
  }
  const use = tallyOf(draft, player);
  const alone = !draft.acted;
  if (alone) tookAction(draft, player, 'combat');
  draft.actedSincePass = true;
  delete draft.passedOut;
  if (draft.mode !== 'goldfish') draft.acted = true;
  use.fought = true;
  use.attacked = [...(use.attacked ?? []), ...attacks.map((a) => a.cardId)];
  draft.combat = { id: action.id, player, step: 'attacked', attacks, struck: [], ...(alone ? { alone } : {}) };
  draft.arrows = {};
  delete draft.blows;
  for (const a of attacks) {
    const c = draft.cards[a.cardId];
    if (!has(draft, c, 'Steadfast')) c.exhausted = true;
    c.attackedTurn = draft.turn;
  }
  const enemy = playerName(draft, other(player));
  const at = attacks.filter((a) => !a.prey).map((a) => draft.cards[a.cardId].name);
  const hunts = attacks.filter((a) => a.prey).map((a) => `${draft.cards[a.cardId].name} hunts ${draft.cards[a.prey!].name}`);
  pushLog(draft, player, attacks.length ? `${playerName(draft, player)} attacks: ${[at.length ? `${at.join(', ')} ${at.length === 1 ? 'attacks' : 'attack'} ${enemy}` : '', ...hunts].filter(Boolean).join('; ')}` : `${playerName(draft, player)} declares combat with no attackers`);
  if (attacks.length) emit(draft, { e: 'attack', player, cards: attacks.map((a) => a.cardId) });
}

export function declareBlockers(draft: GameState, action: Extract<Action, { type: 'DECLARE_BLOCKERS' }>) {
  const { combat } = draft;
  const player = blockingPlayer(draft);
  if (!combat || !player || (draft.mode !== 'goldfish' && action.player !== player)) return;
  const seen = new Set<string>();
  for (const { cardId, attacker } of action.blocks) {
    const b = draft.cards[cardId];
    const a = draft.cards[attacker];
    if (!b || !a || seen.has(cardId) || whyNoBlock(draft, b, a)) return;
    seen.add(cardId);
  }
  for (const { cardId, attacker } of action.blocks) combat.attacks.find((a) => a.cardId === attacker)!.blockers.push(cardId);
  action.blocks.forEach(({ cardId }) => (draft.cards[cardId].exhausted = true));
  combat.step = 'blocked';
  const said = combat.attacks.filter((a) => a.blockers.length).map((a) => `${a.blockers.map((id) => draft.cards[id].name).join(' and ')} ${a.blockers.length === 1 ? 'blocks' : 'block'} ${draft.cards[a.cardId].name}`);
  pushLog(draft, player, said.length ? said.join('; ') : `${playerName(draft, player)} doesn’t block`);
}

// ---------- Staying in combat ----------

/** Whoever has left the field, or changed sides, is out of it. */
export function leaveCombat(draft: GameState): boolean {
  const { combat } = draft;
  if (!combat) return false;
  const mine = (id: string) => onField(draft.cards[id]) && draft.cards[id].owner === combat.player;
  const theirs = (id: string) => onField(draft.cards[id]) && draft.cards[id].owner !== combat.player;
  let changed = false;
  if (combat.attacks.some((a) => !mine(a.cardId))) {
    combat.attacks = combat.attacks.filter((a) => mine(a.cardId));
    changed = true;
  }
  for (const a of combat.attacks) {
    if (a.blockers.every(theirs)) continue;
    a.blockers = a.blockers.filter(theirs);
    changed = true;
  }
  return changed;
}

// ---------- Damage ----------

/** Damage it still needs to be destroyed: 1 from something with Venom. */
function lethal(state: GameState, target: CardInstance, venom: boolean): number {
  const left = (statsOf(state, target)?.defense ?? 1) - (target.damage ?? 0);
  return Math.max(0, venom ? Math.min(1, left) : left);
}

const ward = (c: CardInstance) => Object.entries(c.counters).reduce((n, [k, v]) => (/^ward$/i.test(k) ? n + v : n), 0);

/** What a creature's damage can be divided among. */
function division(state: GameState, striker: CardInstance, among: CardInstance[], total: number, through?: CardInstance): Division {
  const venom = has(state, striker, 'Venom');
  const first = among.filter((c) => takesFirst(state, c)).map((c) => c.id);
  return {
    cardId: striker.id,
    player: striker.owner,
    among: among.map((c) => c.id),
    total,
    lethal: Object.fromEntries(among.map((c) => [c.id, lethal(state, c, venom)])),
    ...(through ? { through: through.id } : {}),
    ...(first.length ? { first } : {}),
  };
}

/** The division most players would make: destroy as many as it can, then (Stampede) the rest goes through. */
export function bestDivision(d: Division): Record<string, number> {
  const out: Record<string, number> = {};
  let left = d.total;
  const order = d.among.slice().sort((a, b) => Number(!d.first?.includes(a)) - Number(!d.first?.includes(b)) || d.lethal[a] - d.lethal[b]);
  for (const id of order) {
    const n = Math.min(left, d.lethal[id]);
    if (n) out[id] = n;
    left -= n;
  }
  if (left > 0) {
    const to = d.through && d.among.every((id) => (out[id] ?? 0) >= d.lethal[id]) ? d.through : order.at(-1)!;
    out[to] = (out[to] ?? 0) + left;
  }
  return out;
}

/** What's wrong with dividing it this way, or null. */
export function divisionProblem(state: GameState, d: Division, ids: string[]): string | null {
  const n = (id: string) => ids.filter((x) => x === id).length;
  const met = (id: string) => n(id) >= d.lethal[id];
  if (d.first?.length && !d.first.every(met) && ids.some((id) => !d.first!.includes(id))) return `${state.cards[d.first[0]]?.name} must be given lethal damage first`;
  if (d.through && n(d.through) > 0 && !d.among.every(met)) return 'Every blocker needs lethal damage before any goes through';
  return null;
}

/** Is there a real decision in it? */
function worthAsking(state: GameState, d: Division): boolean {
  if (d.total <= 0) return false;
  const all = d.among.reduce((n, id) => n + d.lethal[id], 0);
  const source = state.cards[d.cardId];
  const stops = d.among.some((id) => ward(state.cards[id]) > 0 || resistanceOf(state, state.cards[id], source.affinity) > 0);
  if (d.among.length === 1) return !!d.through && stops && d.total > all;
  return d.total < all || (stops && d.total > all);
}

/**
 * One damage step: everyone with Swiftstrike, or everyone who hasn't struck.
 * False if it has to stop and ask how someone's damage is divided.
 */
export function strike(draft: GameState, swift: boolean): boolean {
  const combat = draft.combat!;
  const enemy = lordOf(draft, other(combat.player));
  const strikes = (id: string) => onField(draft.cards[id]) && !combat.struck.includes(id) && (!swift || has(draft, draft.cards[id], 'Swiftstrike'));
  const hits: Hit[] = [];
  /** Practice's opponent has no Lord's card to take it. */
  const bare: { from: CardInstance; n: number }[] = [];
  const struck = new Set<string>();
  const ask: Division[] = [];
  const attackOf = (c: CardInstance) => Math.max(0, statsOf(draft, c)?.attack ?? 0);
  const give = (source: CardInstance, to: string, n: number) => n > 0 && hits.push({ source: { ...source }, by: source.owner, to, n, combat: true });
  const share = (d: Division) => {
    const set = combat.shares?.[d.cardId];
    if (!set && worthAsking(draft, d)) return void ask.push(d);
    const source = draft.cards[d.cardId];
    Object.entries(set ?? bestDivision(d)).forEach(([id, n]) => give(source, id, n));
  };

  for (const a of combat.attacks) {
    const c = draft.cards[a.cardId];
    if (strikes(c.id)) {
      struck.add(c.id);
      const n = attackOf(c);
      if (a.prey) {
        const prey = draft.cards[a.prey];
        if (onField(prey)) {
          if (huntsThrough(draft, c) && enemy) share(division(draft, c, [prey], n, enemy));
          else give(c, prey.id, n);
        }
      } else if (!a.blockers.length) {
        if (enemy) give(c, enemy.id, n);
        else if (n > 0) bare.push({ from: c, n });
      } else {
        const blockers = a.blockers.map((id) => draft.cards[id]);
        const through = has(draft, c, 'Stampede') ? enemy : undefined;
        if (blockers.length === 1 && !through) give(c, blockers[0].id, n);
        else share(division(draft, c, blockers, n, through));
      }
    }
    for (const id of a.blockers) {
      if (!strikes(id)) continue;
      struck.add(id);
      give(draft.cards[id], a.cardId, attackOf(draft.cards[id]));
    }
  }
  // The hunted fight back, splitting one total among whoever hunts them.
  for (const prey of new Set(combat.attacks.flatMap((a) => (a.prey ? [a.prey] : [])))) {
    if (!strikes(prey)) continue;
    struck.add(prey);
    const c = draft.cards[prey];
    const hunters = combat.attacks.filter((a) => a.prey === prey).map((a) => draft.cards[a.cardId]);
    if (hunters.length === 1) give(c, hunters[0].id, attackOf(c));
    else share(division(draft, c, hunters, attackOf(c)));
  }

  if (ask.length) {
    const [d] = ask;
    const c = draft.cards[d.cardId];
    const item = makeItem(`${combat.id}.divide.${c.id}`, d.player, c, 'note', `Divide ${c.name}’s ${d.total} damage`, [], { phase: 'resolve' });
    item.doing.ask = { kind: 'divide', prompt: `Divide ${d.total} damage${d.through ? ' — Stampede: whatever is left over goes to the enemy' : ''}`, division: d };
    (draft.pending ??= []).unshift(item);
    return false;
  }
  if (struck.size) {
    if (swift) pushLog(draft, combat.player, 'Swiftstrike damage');
    combat.struck.push(...struck);
    delete combat.shares;
    hurt(draft, hits, (blow) => (draft.blows ??= []).push({ id: `${combat.id}.${swift ? 'swift' : 'all'}`, hits: [...blow, ...bare.map((b) => ({ from: b.from.id, to: '', n: b.n }))] }));
    for (const { from, n } of bare) {
      const p = draft.players[other(combat.player)];
      p.health = Math.max(0, p.health - n);
      pushLog(draft, combat.player, `${from.name} inflicts ${n} damage on ${p.name} (${p.health})`);
      if (has(draft, from, 'Absorb')) gainLife(draft, combat.player, n);
    }
  }
  return true;
}

/** Is there anyone with Swiftstrike in it? */
export const anySwift = (state: GameState, combat: CombatState): boolean =>
  combat.attacks.some((a) => [a.cardId, ...a.blockers, ...(a.prey ? [a.prey] : [])].some((id) => onField(state.cards[id]) && has(state, state.cards[id], 'Swiftstrike')));
