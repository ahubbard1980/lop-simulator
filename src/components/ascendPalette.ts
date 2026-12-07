// One colour story per affinity for everything an ascended Nexus Lord sets
// off — the flip's burst of light (LordFlip.tsx) and the particles over its
// half of the board (AscendedField.tsx) — and a Champion's entrance flare
// (championEntrance.ts); matching the Lord's own aura
// (LordAura.tsx): electric violet-pink Chaos, ember-and-smoke Corruption,
// green-and-bark Primal, pale silver-blue Arcane, gold Divinity, and a
// turning rainbow for Prismatic.

export type AscendKind = 'chaos' | 'corruption' | 'primal' | 'arcane' | 'divinity' | 'prismatic';

const KINDS: AscendKind[] = ['chaos', 'corruption', 'primal', 'arcane', 'divinity', 'prismatic'];

export function ascendKind(affinity: string | undefined): AscendKind | null {
  return KINDS.find((k) => k === affinity?.toLowerCase()) ?? null;
}

/** The main glow colour, and the particle colours drawn from. */
export const ASCEND_COLORS: Record<AscendKind, { glow: string; particles: string[] }> = {
  chaos: { glow: '#e07aff', particles: ['#ff6fc8', '#c77dff', '#ffd6fb', '#e07aff'] },
  corruption: { glow: '#ff5a1f', particles: ['#ff7a2a', '#ff3d1a', '#ffb067', '#ff5a1f'] },
  primal: { glow: '#7fd36a', particles: ['#a8e07a', '#d8c98a', '#7fd36a', '#c9f0a0'] },
  arcane: { glow: '#8fcaff', particles: ['#bfe3ff', '#8fcaff', '#e8f4ff', '#a9d6ff'] },
  divinity: { glow: '#ffd66b', particles: ['#ffe08a', '#fff1c2', '#f5c542', '#ffd66b'] },
  prismatic: { glow: '#ff9ff3', particles: ['#ff8a8a', '#ffd36b', '#8affb4', '#8ac7ff', '#d28aff'] },
};
