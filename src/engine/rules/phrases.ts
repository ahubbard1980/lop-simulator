import { AFFINITY_WORDS, NUMBERS } from './words';
import type { Cond, Filter, Num, Stat } from './parts';

// Reading the small phrases card text is built from: amounts, conditions, and
// what something can be. All of them take text already through plain().

export const STAT: Record<string, Stat> = { INT: 'intelligence', LDR: 'leadership' };

/** "X, where X is half of your INT, rounded down" — the part after "where X is". */
export function readAmount(text: string): Num | null {
  const s = text.trim().replace(/[.,]$/, '');
  let m: RegExpExecArray | null;
  if (/^\d+$/.test(s)) return Number(s);
  if ((m = /^(?:equal to )?(twice )?(half (?:of )?)?your (INT|LDR) ?,? ?(?:rounded (up|down))? ?(?:\+ ?(\d+))?$/.exec(s)))
    return { of: 'stat', stat: STAT[m[3]], ...(m[1] ? { times: 2 } : {}), ...(m[2] ? { half: (m[4] as 'up') ?? 'down' } : {}), ...(m[5] ? { plus: Number(m[5]) } : {}) };
  if (/^(?:equal to )?the (?:result|roll)$/i.test(s)) return { of: 'roll' };
  if (/^the amount of focus you spent this turn$/i.test(s)) return { of: 'focusSpent' };
  if (/^the number of actions the enemy has taken this turn$/i.test(s)) return { of: 'enemyActions' };
  if (/^the number of cards drawn this way$/i.test(s)) return { of: 'tally', name: 'drawn' };
  if (/^the sacrificed creature's attack$/i.test(s)) return { of: 'tally', name: 'sacrificedAttack' };
  if ((m = /^the number of ([\w+/-]+) counters on that creature$/i.exec(s))) return { of: 'countersOnIt', name: m[1] };
  return null;
}

/** "two", "3", "a", "X" (with what X is). */
export function readCount(word: string, x: Num | null): Num | null {
  const w = word.toLowerCase();
  if (w === 'x') return x;
  if (w === 'that many') return { of: 'tally', name: 'dice' };
  if (/^\d+$/.test(w)) return Number(w);
  return NUMBERS[w] ?? null;
}

const KINDS: Record<string, string> = {
  creature: 'creature', creatures: 'creature', permanent: 'permanent', permanents: 'permanent', enchantment: 'enchantment', enchantments: 'enchantment',
  relic: 'relic', relics: 'relic', leyline: 'leyline', leylines: 'leyline', chant: 'chant', chants: 'chant', ritual: 'ritual', spell: 'spell', spells: 'spell', armament: 'armament',
  card: 'card', cards: 'card', edict: 'edict', enemy: 'enemy', enemies: 'enemy', nexus: 'enemy',
};

/** "an exhausted enemy creature with cost 3 or less" (without its "a" / "up to two"). */
export function readFilter(text: string, x: Num | null = null): Filter | null {
  let s = ` ${text.trim().replace(/[.,]$/, '')} `;
  const f: Filter = { kinds: [] };
  const take = (re: RegExp, then: (m: RegExpExecArray) => void) => {
    const m = re.exec(s);
    if (!m) return false;
    then(m);
    s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`;
    return true;
  };
  const amount = (t: string): Num | null => (t.trim() === 'X' ? x : readAmount(t));
  let ok = true;
  // Where and whose
  take(/ (?:in|from) your dustrealm /i, () => Object.assign(f, { zone: 'dustrealm', side: 'yours' }));
  take(/ (?:in|from) (?:an enemy's|their) dustrealm /i, () => Object.assign(f, { zone: 'dustrealm', side: 'enemy' }));
  take(/ you control /i, () => (f.side = 'yours'));
  take(/ (?:controlled by an enemy|(?:that )?an enemy controls|they control|you don't control) /i, () => (f.side = 'enemy'));
  // How much it costs, its attack, its counters
  take(/ with total resonance cost (?:equal to or less than|less than or equal to) (your INT|your LDR|\d+) /i, (m) => {
    const n = amount(m[1]);
    if (n === null) ok = false;
    else f.totalCost = n;
  });
  take(/ with (?:resonance )?(cost|attack) (less than or equal to|equal to or less than|less than) (your INT|your LDR|\d+) /i, (m) => {
    const n = amount(m[2 + 1]);
    if (n === null) ok = false;
    else f[m[1].toLowerCase() as 'cost'] = { max: n, ...(m[2].toLowerCase() === 'less than' ? { under: true } : {}) };
  });
  take(/ with (?:resonance )?cost (\d+) or less /i, (m) => (f.cost = { max: Number(m[1]) }));
  take(/ with an? ([\w+/-]+) counters?(?: on (?:it|them))? /i, (m) => (f.counter = m[1]));
  // What sort
  take(/ attacking or blocking /i, () => (f.fighting = ['attacking', 'blocking']));
  take(/ attacking /i, () => (f.fighting = ['attacking']));
  take(/ blocking /i, () => (f.fighting = ['blocking']));
  while (take(/ non-(token|champion|leyline) /i, (m) => (f.non ??= []).push(m[1].toLowerCase() as 'token'))) /* each */;
  take(/ non-(divine|corrupt|arcane|primal|chaotic|prismatic) /i, (m) => (f.notAffinity = AFFINITY_WORDS[m[1].toLowerCase()]));
  take(/ (divine|corrupt|arcane|primal|chaotic|prismatic) /i, (m) => (f.affinity = AFFINITY_WORDS[m[1].toLowerCase()]));
  take(/ exhausted /i, () => (f.exhausted = true));
  take(/ (?:another|other) /i, () => (f.others = true));
  take(/ tokens? /i, () => (f.token = true));
  if (!ok) return null;
  // What's left: the things themselves.
  s = s.trim().replace(/\s+/g, ' ');
  const enemyThing = /^enemy (?!or\b)(.+)$/i.exec(s);
  if (enemyThing && !f.side) {
    f.side = 'enemy';
    s = enemyThing[1];
  }
  if (!s && f.token) return { ...f, kinds: ['creature'] };
  for (const word of s.split(/\s*,\s*(?:or |and )?|\s+or\s+|\s+and\s+/)) {
    const w = word.replace(/^(?:an?|the) /i, '').trim();
    const enemy = /^enemy (creatures?|leylines?)$/i.exec(w);
    if (enemy) {
      // "an enemy or enemy creature": the player, or one of theirs.
      f.side = 'enemy';
      f.kinds.push(KINDS[enemy[1].toLowerCase()]);
    } else if (KINDS[w.toLowerCase()]) f.kinds.push(KINDS[w.toLowerCase()]);
    else if (/^[A-Z][\w'-]*(?: [A-Z][\w'-]*)*$/.test(w)) {
      f.types = f.types ? `${f.types}, ${w}` : w;
      if (!f.kinds.includes('creature')) f.kinds.push('creature');
    } else {
      // "primal Plant" left in lower case, or "creature card"
      const m = /^(creature|chant|leyline) cards?$/i.exec(w);
      if (!m) return null;
      f.kinds.push(m[1].toLowerCase());
    }
  }
  return f.kinds.length ? f : null;
}

/** Conditions: what follows "if", "while", "as long as" or "unless". Several joined by "and" all have to hold. */
export function readCond(text: string): Cond[] | null {
  const out: Cond[] = [];
  for (const part of text.trim().replace(/[.,]$/, '').split(/\s+and\s+(?=those|your|you )/i)) {
    const c = readOne(part.trim());
    if (!c) return null;
    out.push(c);
  }
  return out;
}

function readOne(s: string): Cond | null {
  let m: RegExpExecArray | null;
  if ((m = /^your (INT|LDR) ?is (\d+) or greater$/i.exec(s))) return { is: 'stat', stat: STAT[m[1]], atLeast: Number(m[2]) };
  if ((m = /^your (INT|LDR) ?is greater than the enemy's (?:INT|LDR)$/i.exec(s))) return { is: 'statOverEnemy', stat: STAT[m[1]] };
  if ((m = /^you have (\d+) or more life$/i.exec(s))) return { is: 'life', atLeast: Number(m[1]) };
  if ((m = /^you (?:have )?spent (\d+) or more focus this turn$/i.exec(s))) return { is: 'focusSpent', atLeast: Number(m[1]) };
  if ((m = /^you have (\d+) or more focus(?: in your pool)?$/i.exec(s))) return { is: 'focus', atLeast: Number(m[1]) };
  if ((m = /^you have less than (\d+) focus(?: in your pool)?$/i.exec(s))) return { is: 'focus', under: Number(m[1]) };
  if (/^they have no focus$/i.test(s)) return { is: 'noFocus' };
  if ((m = /^you (?:have )?gained (\d+) or more life this turn$/i.exec(s))) return { is: 'healed', atLeast: Number(m[1]) };
  if (/^you have gained life this turn$/i.test(s)) return { is: 'healed', atLeast: 1 };
  if (/^you (?:have )?learned(?: this turn)?$/i.test(s)) return { is: 'learned' };
  if (/^you (?:have )?siphoned(?: this turn)?$/i.test(s)) return { is: 'siphoned' };
  if (/^you (?:have )?summoned a creature(?: this turn)?$/i.test(s)) return { is: 'summoned' };
  if (/^you (?:have )?rolled a dic?e(?: this turn)?$/i.test(s)) return { is: 'rolled' };
  if ((m = /^the result of a dic?e you rolled was (\d+) or higher$/i.exec(s))) return { is: 'rolled', atLeast: Number(m[1]) };
  if (/^its controller gained focus this turn$/i.test(s)) return { is: 'enemyGainedFocus' };
  if (/^you have not activated edicts or ultimates this turn$/i.test(s)) return { is: 'noEdicts' };
  if (/^you have (?:the )?initiative$/i.test(s)) return { is: 'initiative' };
  if (/^the enemy has (?:the )?initiative$/i.test(s)) return { is: 'initiative', enemy: true };
  if (/^(?:the|an) enemy attacked this turn$/i.test(s)) return { is: 'enemyAttacked' };
  if (/^the enemy attacked first$/i.test(s)) return { is: 'enemyAttackedFirst' };
  if (/^combat is the first action the enemy took this turn$/i.test(s)) return { is: 'enemyOpenedWithCombat' };
  if (/^(?:an opponent|the enemy) took an action before you$/i.test(s)) return { is: 'enemyWentFirst' };
  if (/^this (?:is|was) your first action this turn$/i.test(s)) return { is: 'opener' };
  if (/^(?:the Intervene cost was paid|you paid the Intervene cost)$/i.test(s)) return { is: 'intervened' };
  if (/^you paid the additional cost$/i.test(s)) return { is: 'paidMore' };
  if (/^you paid its resonance cost$/i.test(s)) return { is: 'paidForIt' };
  if (/^you do$/i.test(s)) return { is: 'did' };
  if (/^those creatures are exhausted$/i.test(s)) return { is: 'itIs', what: { kinds: ['permanent'], exhausted: true } };
  if (/^this is (ready|exhausted)$/i.test(s)) return { is: 'thisExhausted', ...(/ready/i.test(s) ? { not: true } : {}) };
  if (/^you attacked with this$/i.test(s)) return { is: 'thisAttacked' };
  if (/^you control the creature$/i.test(s)) return { is: 'youControlHost' };
  if ((m = /^this has (\d+) or more ([\w+/-]+) counters on it$/i.exec(s))) return { is: 'thisHasCounters', name: m[2], atLeast: Number(m[1]) };
  if ((m = /^it has an? ([\w+/-]+) counter(?: on it)?$/i.exec(s))) return { is: 'itHasCounter', name: /^mutate$/i.test(m[1]) ? '-1/-1 Mutate' : m[1] };
  if ((m = /^it's (divine|corrupt|arcane|primal|chaotic|prismatic)$/i.exec(s))) return { is: 'itIs', what: { kinds: ['card'], affinity: AFFINITY_WORDS[m[1].toLowerCase()] } };
  if ((m = /^you control (?:(\d+) or more|an?) (.+)$/i.exec(s))) {
    const what = readFilter(`${m[2]} you control`);
    return what && { is: 'control', what, atLeast: Number(m[1] ?? 1) };
  }
  return null;
}
