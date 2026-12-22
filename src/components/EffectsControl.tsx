import { EFFECTS_CHOICES, useEffects } from '../effects';

const SAYS: Record<string, string> = {
  auto: 'Eases the background off if the game can’t keep up.',
  full: 'Everything, as smooth as your screen allows.',
  balanced: 'Auras and other background movement run at a lower rate. Cards and combat don’t change.',
  low: 'Auras hold still, without their smoke and sparks. Best for older computers.',
};

/** How much the background moves (effects.ts), in both settings windows. */
export function EffectsControl() {
  const choice = useEffects((s) => s.choice);
  const level = useEffects((s) => s.level);
  const choose = useEffects((s) => s.choose);
  return (
    <div className="effects-control">
      <div className="effects-choices" role="group" aria-label="Effects">
        {EFFECTS_CHOICES.map((c) => (
          <button key={c.id} type="button" aria-pressed={choice === c.id} onClick={() => choose(c.id)}>
            {c.label}
          </button>
        ))}
      </div>
      <div className="effects-says">
        {SAYS[choice]}
        {choice === 'auto' && level !== 'full' && ` Now on ${level === 'low' ? 'Low' : 'Balanced'}.`}
      </div>
    </div>
  );
}
