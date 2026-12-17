import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import { lordMenu, type MenuEntry } from '../engine/pending';
import type { PlayerId } from '../engine/types';
import { lordCardEl } from './lordGeometry';
import { hoverSoundFor, playSfx, SFX } from '../audio/sfx';

// A Nexus Lord's abilities, opened by clicking the Lord (engine/pending.ts
// lordMenu): its Edict, Signature or Ultimate and anything else it can do,
// each with its cost, the ones that can't be used now greyed out with the
// reason. Choosing one pays for it and, if it needs something chosen, goes on
// to AbilityPrompt to choose it on the board.

const GROUPS: { title: string; kinds: MenuEntry['ability']['kind'][] }[] = [
  { title: '', kinds: ['edict', 'signature', 'ultimate', 'ability'] },
  { title: 'These happen on their own. Use one here only if the game missed it.', kinds: ['trigger'] },
];
const KIND_LABEL: Partial<Record<MenuEntry['ability']['kind'], string>> = { edict: 'Edict', signature: 'Signature', ultimate: 'Ultimate' };

export function LordMenu() {
  const open = useUIStore((s) => s.lordMenu);
  if (!open) return null;
  return <Menu player={open} key={open} />;
}

function Menu({ player }: { player: PlayerId }) {
  const state = useGameStore((s) => s.state);
  const dispatch = useGameStore((s) => s.dispatch);
  const close = useUIStore((s) => s.closeLordMenu);
  const lord = state && Object.values(state.cards).find((c) => c.owner === player && c.zone === 'nexusLord');
  const menu = useMemo(() => (state ? lordMenu(state, player) : null), [state, player]);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Beside the Lord's card, on screen.
  const lordId = lord?.id;
  const flipped = lord?.isFlipped;
  useLayoutEffect(() => {
    const place = () => {
      const card = lordId ? lordCardEl(lordId) : null;
      const el = ref.current;
      if (!card || !el) return;
      const c = card.getBoundingClientRect();
      const h = el.offsetHeight;
      setPos({ left: Math.max(8, c.left - el.offsetWidth - 16), top: Math.max(8, Math.min(c.top, window.innerHeight - h - 8)) });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [lordId, menu]);

  // Ascending turns the abilities over with the card.
  const face = useRef(flipped);
  useEffect(() => {
    if (face.current !== flipped) close();
  }, [flipped, close]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      // The Lord's own click toggles it.
      if (ref.current?.contains(t) || (lordId && t?.closest(`[data-card-id="${CSS.escape(lordId)}"]`))) return;
      close();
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
  }, [close, lordId]);

  if (!lord || !menu || !state) return null;

  const use = (entry: MenuEntry) => {
    if (entry.why) return;
    playSfx(SFX.click);
    close();
    const { ability } = entry;
    // A trigger chooses afterwards, from the queue.
    if (ability.picks?.length && ability.kind !== 'trigger') useUIStore.getState().startAiming({ cardId: lord.id, ability: entry.key });
    else dispatch({ type: 'LORD_ABILITY', player, cardId: lord.id, ability: entry.key });
  };

  const { ascend } = menu;
  const spends = menu.entries.some((e) => (e.ability.kind === 'edict' || e.ability.kind === 'ultimate') && !e.why);
  return (
    <div ref={ref} className="lord-menu" role="dialog" aria-label={`${lord.name}: abilities`} style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}>
      <div className="lord-menu-head">
        <span className="lord-menu-name">{lord.name.split(',')[0]}</span>
        <span className="lord-menu-focus">{state.players[player].focus} Focus</span>
      </div>
      {GROUPS.map(({ title, kinds }) => {
        const entries = menu.entries.filter((e) => kinds.includes(e.ability.kind));
        if (!entries.length) return null;
        return (
          <div key={title} className={`lord-menu-group${title ? ' is-triggers' : ''}`}>
            {title && <div className="lord-menu-title">{title}</div>}
            {entries.map((entry) => (
              <button key={entry.key} type="button" className={`lord-ability is-${entry.ability.kind}`} aria-disabled={!!entry.why} onPointerOver={entry.why ? undefined : hoverSoundFor} onClick={() => use(entry)}>
                {entry.focus > 0 && (
                  <span className="lord-ability-cost" title={`${entry.focus} Focus`}>
                    {entry.focus}
                  </span>
                )}
                <span className="lord-ability-body">
                  <span className="lord-ability-name">
                    {entry.ability.name}
                    {KIND_LABEL[entry.ability.kind] && !entry.ability.name.startsWith(KIND_LABEL[entry.ability.kind]!) && <em>{KIND_LABEL[entry.ability.kind]}</em>}
                    {!!entry.ability.resonance && <em>{entry.ability.resonance} Resonance</em>}
                    {entry.ability.counters && (
                      <em>
                        {entry.ability.counters[1]} {entry.ability.counters[0]}
                      </em>
                    )}
                  </span>
                  <span className="lord-ability-text">{entry.ability.text}</span>
                  {entry.why && <span className="lord-ability-why">{entry.why}</span>}
                </span>
              </button>
            ))}
          </div>
        );
      })}
      {ascend && (
        <button
          type="button"
          className={`lord-ascend${ascend.ready ? ' is-ready' : ''}`}
          aria-disabled={!!ascend.why}
          onClick={() => {
            if (ascend.why) return;
            playSfx(SFX.click);
            close();
            dispatch({ type: 'LORD_ABILITY', player, cardId: lord.id, ability: 'front.ascend' });
          }}
        >
          <span className="lord-ability-name">
            {ascend.ready ? 'Ascend' : 'Ascension'}
            {ascend.need && (
              <em>
                {ascend.have} of {ascend.need}
              </em>
            )}
          </span>
          {ascend.need && (
            <span className="lord-ascend-bar" aria-hidden="true">
              {Array.from({ length: ascend.need }, (_, i) => (
                <i key={i} className={i < ascend.have ? 'is-full' : undefined} />
              ))}
            </span>
          )}
          <span className="lord-ability-text">
            {ascend.text}{ascend.need ? ' (counted for you)' : ''}. Reward: {ascend.reward}
          </span>
        </button>
      )}
      {spends && <div className="lord-menu-note">One Edict or Ultimate each turn. Using one means you can’t Concentrate this turn.</div>}
    </div>
  );
}
