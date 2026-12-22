import { EffectsControl } from '../components/EffectsControl';
import { SoundControls } from '../components/SoundControls';
import { Dialog } from './Dialog';
import { usePlayStore } from './playStore';

/** The setup screen's settings: the game's sound levels, and whether the stage moves. */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const motion = usePlayStore((s) => s.motion);
  const setMotion = usePlayStore((s) => s.setMotion);
  return (
    <Dialog id="pl-dialog" className="pl-settings" labelledBy="pl-dialogName" onClose={onClose}>
      <div id="pl-content">
        <p className="pl-eyebrow">Leylines of Power</p>
        <h2 id="pl-dialogName">Settings</h2>
        <div className="pl-prefs">
          <SoundControls />
          <div>
            <p className="pl-hint">Effects during a game</p>
            <EffectsControl />
          </div>
          <button type="button" className="pl-pref" aria-pressed={motion} onClick={() => setMotion(!motion)}>
            Motion effects {motion ? 'on' : 'off'}
          </button>
          <p className="pl-hint">Motion effects are the setup screen’s drifting embers and fades. Play area colors are in the Settings window during a game.</p>
        </div>
      </div>
    </Dialog>
  );
}
