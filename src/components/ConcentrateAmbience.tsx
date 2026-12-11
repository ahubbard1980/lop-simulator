import { useEffect } from 'react';
import { useGameStore } from '../engine/store';
import { MUSIC, duckMusic, useMusic } from '../audio/music';
import { GAME_VOLUME } from '../audio/volume';

// The Concentrate phase's sound (engine/concentrate.ts): while it lasts, the
// board's music dips a little (duckMusic) and a meditative drone fades in
// over it from its start; when the phase ends — New Turn or Back Up — the
// drone fades away and the music comes back up.

/**
 * The drone's level: its body sits ~2dB over the ducked game music
 * (Board.tsx plays that at GAME_VOLUME * 0.45, ducked to 0.6 of it).
 */
const DRONE_VOLUME = GAME_VOLUME * 0.5;

export function ConcentrateAmbience() {
  const concentrating = useGameStore((s) => !!s.state?.concentrate);
  return concentrating ? <Drone /> : null;
}

function Drone() {
  useMusic(MUSIC.concentrate, DRONE_VOLUME, { fromStart: true, ducks: false });
  useEffect(() => duckMusic(), []);
  return null;
}
