import { useState } from 'react';
import type { Division, GameState } from '../engine/types';
import { bestDivision, divisionProblem } from '../engine/rules/combat';
import { resistanceOf, statsOf } from '../engine/stats';
import { affinityOf } from '../engine/creatureTypes';
import { hoverSoundFor, playSfx, SFX } from '../audio/sfx';

// A creature's combat damage, shared among what it's fighting (Comprehensive
// Rules 9): one card for each, with how much it gets and how much would
// destroy it. It opens with what most players would do already filled in:
// destroy as many as it can and, with Stampede, send the rest through.

export function DividePanel({ state, division: d, title, onDone }: { state: GameState; division: Division; title: string; onDone: (ids: string[]) => void }) {
  const [given, setGiven] = useState<Record<string, number>>(() => bestDivision(d));
  const to = [...d.among, ...(d.through ? [d.through] : [])];
  const used = to.reduce((n, id) => n + (given[id] ?? 0), 0);
  const left = d.total - used;
  const ids = to.flatMap((id) => Array<string>(given[id] ?? 0).fill(id));
  const problem = left > 0 ? `${left} damage left to give` : divisionProblem(state, d, ids);
  const bump = (id: string, by: number) => {
    playSfx(SFX.click);
    setGiven({ ...given, [id]: Math.max(0, (given[id] ?? 0) + by) });
  };
  const source = state.cards[d.cardId];
  return (
    <div className="ability-prompt has-cards" role="region" aria-label={title}>
      <div className="ability-cards divide-cards">
        {to.map((id) => {
          const card = state.cards[id];
          if (!card) return null;
          const n = given[id] ?? 0;
          const player = id === d.through;
          // Resistance and Ward take their share before any of it counts.
          const ward = Object.entries(card.counters).reduce((sum, [k, v]) => (/^ward$/i.test(k) ? sum + v : sum), 0);
          const stops = player ? 0 : ward + (source ? resistanceOf(state, card, affinityOf(source)) : 0);
          const dies = !player && n - stops >= d.lethal[id];
          const stats = player ? null : statsOf(state, card);
          return (
            <div key={id} className={`divide-card${dies ? ' is-dying' : ''}${player ? ' is-player' : ''}`}>
              <img src={card.isFlipped ? (card.backImageUrl ?? card.imageUrl) : card.imageUrl} alt={card.name} draggable={false} />
              <span className="divide-name">{player ? state.players[card.owner].name : card.name}</span>
              <span className="divide-need">{player ? 'What’s left over (Stampede)' : dies ? 'Destroyed' : `${d.lethal[id] + stops} to destroy${stops ? ` (${stops} stopped)` : ''}${stats ? ` · ${stats.attack}/${stats.defense}` : ''}`}</span>
              <span className="divide-step" role="group" aria-label={`Damage to ${card.name}`}>
                <button type="button" onClick={() => bump(id, -1)} disabled={n <= 0} aria-label="Less">
                  −
                </button>
                <b aria-live="polite">{n}</b>
                <button type="button" onClick={() => bump(id, 1)} disabled={left <= 0} aria-label="More">
                  +
                </button>
              </span>
            </div>
          );
        })}
      </div>
      <div className="ability-bar">
        <div className="ability-words">
          <span className="ability-title">{source?.name ?? title}</span>
          <span className="ability-text">
            Divide its {d.total} damage.{d.through ? ' Every blocker needs enough to destroy it before any goes through.' : ''}
          </span>
        </div>
        <div className="ability-buttons">
          {problem && <span className="ability-count is-wrong">{problem}</span>}
          <button type="button" className="ability-btn" onPointerOver={hoverSoundFor} onClick={() => (playSfx(SFX.click), setGiven(bestDivision(d)))}>
            Reset
          </button>
          <button type="button" className="ability-btn is-main" disabled={!!problem} onPointerOver={hoverSoundFor} onClick={() => (playSfx(SFX.click), onDone(ids))}>
            Deal Damage
          </button>
        </div>
      </div>
    </div>
  );
}
