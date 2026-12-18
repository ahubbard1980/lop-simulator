import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { abilityMenu, type AbilityEntry } from '../engine/rules/cast';
import { canDeclare, whyNoAttack } from '../engine/rules/combat';
import type { CardInstance } from '../engine/types';
import { hoverSoundFor, playSfx, SFX } from '../audio/sfx';
import { startAttack } from './playCards';

// What a card in play can do, opened by clicking it (engine/rules/cast.ts
// abilityMenu): its abilities, each with its cost, the ones that can't be used
// now greyed out with the reason; attacking; and turning it by hand. Looks like
// the Nexus Lord's menu (LordMenu.tsx).

export function AbilityMenu() {
  const open = useUIStore((s) => s.cardMenu);
  const card = useGameStore((s) => (open ? s.state?.cards[open] : undefined));
  if (!open || !card || (card.zone !== 'field' && card.zone !== 'leylineRow')) return null;
  return <Menu key={open} card={card} />;
}

const costsOf = (a: AbilityEntry): string[] => {
  const cost = a.part.cost ?? {};
  return [
    ...(a.resonance ? [`${a.resonance} Resonance`] : []),
    ...(cost.exhaust ? ['Exhaust'] : []),
    ...(cost.counter ? [`Remove a ${cost.counter} counter`] : []),
    ...(cost.sacrifice ? ['Sacrifice'] : []),
    ...(a.immediate ? ['On the spot'] : []),
  ];
};

function Menu({ card }: { card: CardInstance }) {
  const state = useGameStore((s) => s.state)!;
  const dispatch = useGameStore((s) => s.dispatch);
  const close = useUIStore((s) => s.closeCardMenu);
  const entries = useMemo(() => abilityMenu(state, card.owner, card), [state, card]);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Beside the card, whichever side has room.
  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      const at = Array.from(document.querySelectorAll<HTMLElement>(`[data-card-id="${CSS.escape(card.id)}"]`)).find((e) => e.closest('.player-area'));
      if (!el || !at) return;
      const c = at.getBoundingClientRect();
      const right = c.right + 12 + el.offsetWidth < window.innerWidth - 8;
      setPos({ left: right ? c.right + 12 : Math.max(8, c.left - el.offsetWidth - 12), top: Math.max(8, Math.min(c.top, window.innerHeight - el.offsetHeight - 8)) });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [card.id, entries]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target instanceof Node ? e.target : null)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [close]);

  const does = (run: () => void) => () => {
    playSfx(SFX.click);
    close();
    run();
  };
  const attacks = canDeclare(state, card.owner) && !whyNoAttack(state, card);
  return (
    <div ref={ref} className="lord-menu card-menu" role="dialog" aria-label={`${card.name}: abilities`} style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}>
      <div className="lord-menu-head">
        <span className="lord-menu-name">{card.name}</span>
      </div>
      {attacks && (
        <button type="button" className="lord-ability is-attack" onPointerOver={hoverSoundFor} onClick={does(() => startAttack(state, card.owner, card.id))}>
          <span className="lord-ability-body">
            <span className="lord-ability-name">Attack</span>
          </span>
        </button>
      )}
      {entries.map((a) => (
        <button
          key={a.key}
          type="button"
          className="lord-ability"
          aria-disabled={!!a.why}
          onPointerOver={a.why ? undefined : hoverSoundFor}
          onClick={a.why ? undefined : does(() => dispatch({ type: 'ACTIVATE', player: card.owner, cardId: card.id, key: a.key }))}
        >
          {a.focus > 0 && (
            <span className="lord-ability-cost" title={`${a.focus} Focus`}>
              {a.focus}
            </span>
          )}
          <span className="lord-ability-body">
            <span className="lord-ability-name">
              {a.edict ? 'Edict' : 'Ability'}
              {costsOf(a).map((c) => (
                <em key={c}>{c}</em>
              ))}
            </span>
            <span className="lord-ability-text">{a.label}</span>
            {a.why && <span className="lord-ability-why">{a.why}</span>}
          </span>
        </button>
      ))}
      <button type="button" className="card-menu-turn" onPointerOver={hoverSoundFor} onClick={does(() => dispatch({ type: 'TAP_CARD', player: card.owner, cardId: card.id, exhausted: !card.exhausted }))}>
        {card.exhausted ? 'Ready it by hand' : 'Exhaust it by hand'}
      </button>
    </div>
  );
}
