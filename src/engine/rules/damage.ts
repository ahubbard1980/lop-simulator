import { playerName, pushLog, tallyOf } from '../boardOps';
import { affinityOf, isCreature } from '../creatureTypes';
import { has, mutatesInstead, resistanceOf } from '../stats';
import type { CardInstance, GameState, PlayerId } from '../types';
import { emit, snap } from './events';
import { swapDamage } from './lasting';

// Damage, all in one place (Comprehensive Rules 10). Everything dealt at the
// same moment goes through together: each source's damage is cut by
// Resistance, then by Ward counters, then inflicted; Absorb gains its player
// that much life in the same breath, added up into one gain.
//
// Nothing dies here. Damage is marked, and the checks that follow
// (checks.ts) destroy what has taken too much.

export interface Hit {
  /** What deals it, as it is now (or was, if it has left play). */
  source?: CardInstance;
  /** Whose source it is. */
  by: PlayerId;
  /** A creature, or a Nexus Lord's card for its player. */
  to: string;
  n: number;
  combat?: boolean;
  /** Any replacement of its amount has already been settled (lasting.ts). */
  decided?: boolean;
}

/** A player gains life: one event, however many things gave it. */
export function gainLife(draft: GameState, player: PlayerId, n: number) {
  if (n <= 0) return;
  const p = draft.players[player];
  p.health += n;
  const use = tallyOf(draft, player);
  use.healed = (use.healed ?? 0) + n;
  pushLog(draft, player, `${p.name} gains ${n} life (${p.health})`);
}

interface Live extends Hit {
  target: CardInstance;
  venom: boolean;
  absorb: boolean;
  left: number;
  stopped: string[];
  /** Puts Mutate counters instead of damage (§10.5: after Resistance and Ward). */
  mutate?: boolean;
}

/** Deals all of this at once. Returns how much each thing actually took. */
export function hurt(draft: GameState, hits: Hit[], shown?: (hits: { from: string; to: string; n: number }[]) => void): Map<string, number> {
  const taken = new Map<string, number>();
  const live: Live[] = [];
  // What it comes to is settled before anything prevents any of it.
  for (const hit of swapDamage(draft, hits)) {
    const target = draft.cards[hit.to];
    if (!target || hit.n <= 0 || (target.zone !== 'field' && target.zone !== 'nexusLord')) continue;
    const { source } = hit;
    const inPlay = source && draft.cards[source.id]?.zone === 'field' ? draft.cards[source.id] : source;
    const mutate = !!inPlay && target.zone === 'field' && inPlay.zone === 'field' && mutatesInstead(draft, inPlay, !!hit.combat);
    const keyword = (k: string) => !!inPlay && inPlay.zone === 'field' && has(draft, inPlay, k);
    live.push({ ...hit, target, left: hit.n, venom: !mutate && keyword('Venom'), absorb: !mutate && keyword('Absorb'), stopped: [], ...(mutate ? { mutate } : {}) });
  }

  // Resistance, against each source on its own.
  for (const h of live) {
    const stops = Math.min(h.left, resistanceOf(draft, h.target, h.source && affinityOf(h.source)));
    if (stops > 0) {
      h.left -= stops;
      h.stopped.push(`Resistance prevents ${stops}`);
    }
  }
  // Ward: as many counters as are needed. Against several sources at once,
  // they go where they do their controller the most good: Venom, then Absorb.
  for (const id of new Set(live.map((h) => h.to))) {
    const target = draft.cards[id];
    const ward = Object.keys(target.counters).find((k) => /^ward$/i.test(k));
    if (!ward) continue;
    const mine = live.filter((h) => h.to === id).sort((a, b) => Number(b.venom) - Number(a.venom) || Number(b.absorb) - Number(a.absorb));
    for (const h of mine) {
      const uses = Math.min(h.left, target.counters[ward] ?? 0);
      if (!uses) continue;
      h.left -= uses;
      h.stopped.push(`${uses} Ward counter${uses === 1 ? '' : 's'} prevent${uses === 1 ? 's' : ''} ${uses}`);
      if (target.counters[ward] > uses) target.counters[ward] -= uses;
      else delete target.counters[ward];
    }
  }

  // What Mutates instead, of what got past Resistance and Ward: counters, not damage.
  const mutated = live.filter((h) => h.mutate && h.left > 0);
  for (const h of mutated) {
    h.target.counters['-1/-1 Mutate'] = (h.target.counters['-1/-1 Mutate'] ?? 0) + h.left;
    pushLog(draft, h.by, `${h.source?.name ?? 'It'} puts ${h.left} Mutate counter${h.left === 1 ? '' : 's'} on ${h.target.name} instead of damaging it`);
  }
  shown?.(live.map((h) => ({ from: h.source?.id ?? '', to: h.to, n: h.mutate ? 0 : h.left })));
  const absorbed: Partial<Record<PlayerId, number>> = {};
  for (const h of live) if (h.absorb && h.left > 0) absorbed[h.by] = (absorbed[h.by] ?? 0) + h.left;
  (['p1', 'p2'] as const).forEach((p) => gainLife(draft, p, absorbed[p] ?? 0));

  for (const h of live) {
    if (mutated.includes(h)) continue;
    const { target, left, by, source } = h;
    const who = source?.name.split(',')[0] ?? playerName(draft, by);
    const why = h.stopped.length ? ` (${h.stopped.join(', ')})` : '';
    if (target.zone === 'nexusLord') {
      const p = draft.players[target.owner];
      p.health = Math.max(0, p.health - left);
      pushLog(draft, by, `${who} inflicts ${left} damage on ${p.name}${why} (${p.health})`);
      if (target.owner !== by && left > 0) {
        const use = tallyOf(draft, by);
        use.dealt = (use.dealt ?? 0) + left;
      }
    } else {
      pushLog(draft, by, `${who} inflicts ${left} damage on ${target.name}${why}`);
      if (left > 0 && isCreature(target)) {
        target.damage = (target.damage ?? 0) + left;
        if (h.venom) target.venomed = true;
        if (source) (target.hurtBy ??= []).push(source.id);
      }
    }
    if (left <= 0) continue;
    taken.set(target.id, (taken.get(target.id) ?? 0) + left);
    emit(draft, { e: 'damage', ...(source ? { source: snap(source) } : {}), by, target: snap(target), n: left, combat: !!h.combat });
  }
  return taken;
}
