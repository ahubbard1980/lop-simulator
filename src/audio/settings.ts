import { create } from 'zustand';

// The player's sound settings, kept in this browser (localStorage). Each
// level is 0–1 and scales the mix the game ships with, so 1 everywhere is
// the game as tuned. Music and sound effects each answer to their own level
// and to Master; Sound Off silences everything without losing the levels.

export interface SoundSettings {
  master: number;
  music: number;
  sfx: number;
  muted: boolean;
}

const DEFAULTS: SoundSettings = { master: 1, music: 1, sfx: 1, muted: false };
const STORAGE_KEY = 'lop-sim-sound-v1';

const clamp01 = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback);

function load(): SoundSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const saved = JSON.parse(raw) as Partial<SoundSettings>;
    return {
      master: clamp01(saved.master, DEFAULTS.master),
      music: clamp01(saved.music, DEFAULTS.music),
      sfx: clamp01(saved.sfx, DEFAULTS.sfx),
      muted: typeof saved.muted === 'boolean' ? saved.muted : DEFAULTS.muted,
    };
  } catch {
    return DEFAULTS;
  }
}

interface SoundSettingsState extends SoundSettings {
  setLevel: (which: 'master' | 'music' | 'sfx', value: number) => void;
  setMuted: (muted: boolean) => void;
}

export const useSoundSettings = create<SoundSettingsState>((set, get) => {
  const save = () => {
    const { master, music, sfx, muted } = get();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ master, music, sfx, muted }));
    } catch {
      // Private mode / storage full: the settings still apply this session.
    }
  };
  return {
    ...load(),
    setLevel: (which, value) => {
      set({ [which]: clamp01(value, 1) } as Pick<SoundSettings, typeof which>);
      save();
    },
    setMuted: (muted) => {
      set({ muted });
      save();
    },
  };
});

/** What the music plays at, as a share of its tuned level. */
export function musicScale(): number {
  const s = useSoundSettings.getState();
  return s.muted ? 0 : s.master * s.music;
}

/** What sound effects play at, as a share of their tuned level. */
export function sfxScale(): number {
  const s = useSoundSettings.getState();
  return s.muted ? 0 : s.master * s.sfx;
}
