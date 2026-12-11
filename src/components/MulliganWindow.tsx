import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import type { CardInstance, PlayerId } from '../engine/types';
import type { ActionInput } from '../engine/actions';
import { CardView } from './CardView';
import { ZoneCorners } from './ZoneCorners';
import { BOARD_CARD_W, MD_W, useBoardLayout } from './boardScale';
import { ARRIVE_STAGGER_MS, drawSounds, handArrivals, openingHandover } from './handArrivals';
import { useNetCatchingUp } from './revealState';
import { mulliganHeld } from '../engine/match';
import { SFX, cardDrawSound, hoverSoundFor, playSfx, preloadSfx } from '../audio/sfx';

// Online, a client that has just attached (a refresh, a rejoin, a restart)
// starts from the game's opening state and catches up on what's been played
// a moment later — without this, a player who refreshed mid-game would see
// their opening-hand window (and the status pill) pop up and vanish again
// (useNetCatchingUp).

// The opening-hand mulligan (LoP: put any number of cards on the bottom of
// your deck, then draw that many). At the start of a game each player's
// opening hand is dealt into this window over their half of the board
// instead of straight into their hand:
//
//  - Click cards to mark them to go back (they sink and glow ember-red).
//  - Mulligan: the marked cards flip back into the deck pile, then the kept
//    ones glide down into the hand while the replacements are drawn (Hand's
//    usual draw showcase — they come out of the deck like any draw).
//  - Keep Hand: every card glides down into the hand.
//
// Pending/done lives in game state (PlayerState.mulligan) so it replays,
// undoes and syncs online like everything else; MulliganStatus shows who's
// still choosing at the board's centre line.

const DEAL_MS = 620;
const DEAL_STAGGER_MS = 120;
const RETURN_MS = 560;
const RETURN_STAGGER_MS = 70;
const CLOSE_MS = 320;

function deckPile(): DOMRect | null {
  const el = document.querySelector('.board-half-bottom .pile-zone-deck .pile-stack');
  const r = el?.getBoundingClientRect();
  return r && r.width ? r : null;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function cardEl(root: HTMLElement | null, id: string): HTMLElement | null {
  return root?.querySelector<HTMLElement>(`[data-mulligan-card="${CSS.escape(id)}"]`) ?? null;
}

export function MulliganWindow() {
  const viewer = useUIStore((s) => s.activeViewer);
  const catchingUp = useNetCatchingUp();
  const statePending = useGameStore((s) => s.state?.players[viewer]?.mulligan === 'pending');
  // In a match, the mulligan comes after the Initiative has been chosen.
  const choosing = useGameStore((s) => mulliganHeld(s.state?.match));
  const pending = statePending && !catchingUp && !choosing;
  const allCards = useGameStore((s) => s.state?.cards);
  const dispatch = useGameStore((s) => s.dispatch);
  const { s } = useBoardLayout();

  const hand = useMemo<CardInstance[]>(
    () =>
      allCards
        ? Object.values(allCards)
            .filter((c) => c.owner === viewer && c.zone === 'hand')
            .sort((a, b) => a.zoneIndex - b.zoneIndex)
        : [],
    [allCards, viewer],
  );

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  // While closing, the window keeps showing the hand as it was when the
  // choice was made (the real hand has already changed underneath).
  const [closing, setClosing] = useState<CardInstance[] | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const shown = closing ?? hand;
  const open = pending || closing !== null;

  useEffect(() => preloadSfx(SFX.handDrop), []);

  // A fresh mulligan (game start, restart, an undo back past it) starts clean.
  useEffect(() => {
    if (pending) {
      setSelected(new Set());
      setBusy(false);
    }
  }, [pending]);

  // Deal-in: the opening hand flips up out of the deck pile into the window.
  const dealtFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!pending || hand.length === 0) return;
    const key = hand.map((c) => c.id).join(',');
    if (dealtFor.current === key) return;
    dealtFor.current = key;
    // A card sound as each card leaves the deck.
    hand.forEach((_, i) => window.setTimeout(() => playSfx(cardDrawSound(i, hand.length)), 120 + i * DEAL_STAGGER_MS));
    const deck = deckPile();
    if (!deck || prefersReducedMotion()) return;
    hand.forEach((c, i) => {
      const el = cardEl(rowRef.current, c.id);
      if (!el) return;
      const r = el.getBoundingClientRect();
      const dx = deck.left + deck.width / 2 - (r.left + r.width / 2);
      const dy = deck.top + deck.height / 2 - (r.top + r.height / 2);
      const k = deck.width / r.width;
      el.animate(
        [
          { transform: `translate(${dx}px, ${dy}px) scale(${k}) rotateY(-90deg)`, opacity: 0, offset: 0 },
          { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 40 * s}px) scale(${(k + 1) / 2}) rotateY(0deg)`, opacity: 1, offset: 0.45 },
          { transform: 'translate(0px, 0px) scale(1) rotateY(0deg)', opacity: 1, offset: 1 },
        ],
        { duration: DEAL_MS, delay: 120 + i * DEAL_STAGGER_MS, easing: 'cubic-bezier(0.3, 0.7, 0.25, 1)', fill: 'backwards' },
      );
    });
  }, [pending, hand, s]);
  useEffect(() => {
    if (!pending) dealtFor.current = null;
  }, [pending]);

  if (!open || shown.length === 0) return null;

  const toggle = (id: string) => {
    if (busy) return;
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Hand the kept cards over to the hand (noting where each is, so Hand
  // flies them in from here), apply the choice, and fade the window out.
  const finish = (action: ActionInput, returned: Set<string>) => {
    const snapshot = hand;
    snapshot.forEach((c) => {
      if (returned.has(c.id)) return;
      const r = cardEl(rowRef.current, c.id)?.querySelector('.card-view')?.getBoundingClientRect();
      if (r && r.width) handArrivals.set(c.id, r);
    });
    // A card sound for every card going into the hand: the kept ones in step
    // with their flights down, then a mulligan's replacements, evenly spaced.
    // The hand's own draw sounds hold off so they don't double up.
    drawSounds.quietUntil = performance.now() + 500;
    Object.assign(openingHandover, { player: viewer, at: performance.now(), kept: snapshot.length - returned.size, replacements: returned.size });
    snapshot.forEach((_, i) => window.setTimeout(() => playSfx(cardDrawSound(i, snapshot.length)), i * ARRIVE_STAGGER_MS));
    setClosing(snapshot);
    dispatch(action);
    window.setTimeout(() => {
      setClosing(null);
      setSelected(new Set());
      setBusy(false);
    }, CLOSE_MS);
  };

  const keep = () => {
    if (busy) return;
    setBusy(true);
    finish({ type: 'KEEP_HAND', player: viewer }, new Set());
  };

  const mulligan = () => {
    if (busy || selected.size === 0) return;
    setBusy(true);
    const ids = hand.filter((c) => selected.has(c.id)).map((c) => c.id);
    const deck = deckPile();
    const returned = new Set(ids);
    if (!deck || prefersReducedMotion()) {
      finish({ type: 'MULLIGAN', player: viewer, cardIds: ids }, returned);
      return;
    }
    // The marked cards flip face-down as they drop back into the deck pile.
    ids.forEach((id, i) => {
      const el = cardEl(rowRef.current, id);
      if (!el) return;
      const r = el.getBoundingClientRect();
      const dx = deck.left + deck.width / 2 - (r.left + r.width / 2);
      const dy = deck.top + deck.height / 2 - (r.top + r.height / 2);
      const k = deck.width / r.width;
      el.animate(
        [
          { transform: 'translate(0px, 18px) scale(1) rotateY(0deg)', opacity: 1, offset: 0 },
          { transform: `translate(${dx * 0.4}px, ${dy * 0.4 - 30 * s}px) scale(${(k + 1) / 2}) rotateY(-60deg)`, opacity: 1, offset: 0.45 },
          { transform: `translate(${dx}px, ${dy}px) scale(${k}) rotateY(-90deg)`, opacity: 0.2, offset: 1 },
        ],
        { duration: RETURN_MS, delay: i * RETURN_STAGGER_MS, easing: 'cubic-bezier(0.5, 0, 0.3, 1)', fill: 'forwards' },
      );
    });
    window.setTimeout(
      () => finish({ type: 'MULLIGAN', player: viewer, cardIds: ids }, returned),
      RETURN_MS + (ids.length - 1) * RETURN_STAGGER_MS + 40,
    );
  };

  const cardScale = (BOARD_CARD_W.hand / MD_W) * s;
  const n = selected.size;
  return (
    <div className={`mulligan-layer${closing ? ' is-closing' : ''}`}>
      <div className="mulligan-backdrop" />
      <div className="mulligan-window" role="dialog" aria-label="Opening hand">
        <ZoneCorners className="zone-corners-flush" />
        <div className="mulligan-head">
          <span className="mulligan-rule" />
          <h2>Opening Hand</h2>
          <span className="mulligan-rule mulligan-rule-r" />
        </div>
        <p className="mulligan-hint">
          Choose any cards to put on the bottom of your deck — you'll draw that many new ones.
        </p>
        <div ref={rowRef} className={`mulligan-cards${closing ? ' is-gone' : ''}`}>
          {shown.map((card) => {
            const isOut = selected.has(card.id);
            return (
              <button
                key={card.id}
                type="button"
                data-mulligan-card={card.id}
                className={`mulligan-card${isOut ? ' is-out' : ''}`}
                aria-pressed={isOut}
                aria-label={`${card.name}${isOut ? ' — going to the bottom of your deck' : ''}`}
                onClick={() => toggle(card.id)}
                disabled={busy}
              >
                <CardView card={card} size="md" scale={cardScale} showCounters={false} forceUpright />
                <span className="mulligan-card-tag" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 5v13M6 12l6 6 6-6" />
                  </svg>
                  Bottom
                </span>
              </button>
            );
          })}
        </div>
        <div className="mulligan-foot">
          <div className="mulligan-tally">
            {n === 0 ? (
              'Click cards to send them back'
            ) : (
              <>
                Keeping <b>{shown.length - n}</b> · returning <b className="mulligan-tally-out">{n}</b>
              </>
            )}
          </div>
          <div className="mulligan-actions" onPointerOver={hoverSoundFor}>
            <button type="button" className="mulligan-btn mulligan-btn-mull" disabled={busy || n === 0} onClick={mulligan}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 7h11a5 5 0 0 1 0 10H8" />
                <path d="M8 3L4 7l4 4" />
              </svg>
              Mulligan{n > 0 ? ` ${n}` : ''}
            </button>
            <button type="button" className="btn-gold btn-ornate mulligan-btn mulligan-btn-keep" disabled={busy} onClick={keep}>
              Keep Hand
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Who's still choosing their opening hand, on the board's centre line —
 * for you while your window is open, and so you can see the other player
 * is still deciding online. Once everyone's done it reads "game on" for a
 * moment, then goes.
 */
export function MulliganStatus() {
  const viewer = useUIStore((s) => s.activeViewer);
  const players = useGameStore((s) => s.state?.players);
  const entries = useMemo(
    () =>
      players
        ? (Object.values(players).filter((p) => p.mulligan) as { id: PlayerId; name: string; mulligan: 'pending' | 'done' }[])
        : [],
    [players],
  );
  const catchingUp = useNetCatchingUp();
  const choosing = useGameStore((s) => mulliganHeld(s.state?.match));
  const pending = catchingUp || choosing ? [] : entries.filter((p) => p.mulligan === 'pending');
  const anyPending = pending.length > 0;
  const [finale, setFinale] = useState(false);
  const wasPending = useRef(anyPending);
  useEffect(() => {
    // Catching up isn't anyone finishing — no "game on" for it.
    if (catchingUp || choosing) {
      wasPending.current = false;
      setFinale(false);
      return;
    }
    if (wasPending.current && !anyPending) {
      setFinale(true);
      const t = window.setTimeout(() => setFinale(false), 1800);
      wasPending.current = anyPending;
      return () => window.clearTimeout(t);
    }
    wasPending.current = anyPending;
  }, [anyPending, catchingUp, choosing]);

  if (!anyPending && !finale) return null;

  const mine = pending.some((p) => p.id === viewer);
  const others = pending.filter((p) => p.id !== viewer);
  const text = !anyPending
    ? 'Opening hands set — game on'
    : mine && others.length > 0
      ? 'Both players are choosing their opening hands'
      : mine
        ? 'Choosing your opening hand'
        : `${others[0].name} is choosing their opening hand`;

  return (
    <div className={`mulligan-status${anyPending ? '' : ' is-done'}`} role="status" aria-live="polite">
      <span className="mulligan-status-icon" aria-hidden="true">
        {anyPending ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 3h12M6 21h12" />
            <path d="M7 3c0 5 5 6 5 9s-5 4-5 9M17 3c0 5-5 6-5 9s5 4 5 9" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        )}
      </span>
      <span className="mulligan-status-text">{text}</span>
      {anyPending && entries.length > 1 && (
        <span className="mulligan-status-seats">
          {entries.map((p) => (
            <span key={p.id} className={`mulligan-seat${p.mulligan === 'done' ? ' is-ready' : ''}`}>
              {p.id === viewer ? 'You' : p.name}
              <i>{p.mulligan === 'done' ? 'ready' : 'choosing'}</i>
            </span>
          ))}
        </span>
      )}
      {anyPending && (
        <span className="mulligan-status-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}
    </div>
  );
}
