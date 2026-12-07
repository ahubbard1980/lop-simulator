import { useEffect, useMemo, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import type { CardInstance, PlayerId } from '../engine/types';
import { CardView } from './CardView';
import { ZoneCorners } from './ZoneCorners';
import { BOARD_CARD_W, MD_W, useBoardLayout } from './boardScale';
import { handArrivals } from './handArrivals';
import { useLiveReveal, useNetCatchingUp, useOnline, useShownReveal } from './revealState';

// Reveal hand (cardMenu.ts → REVEAL_HAND): the revealer's whole hand lifts
// out of their hand into this window for the other player — same frame and
// feel as the opening-hand window (MulliganWindow.tsx), over the revealer's
// half of the board. The viewer may pick one card for its owner to discard:
// it flies to that player's Dustrealm (the pile's own landing, PileZone) and
// the rest glide back into the hand (handArrivals). Or hand it all back.
//
// Online only the player it was revealed to gets the window; the revealer
// sees a status pill (RevealStatus) and keeps their cards in hand, glowing to
// show they're revealed. Locally (Goldfish) whoever is at the screen gets it.

const CLOSE_MS = 320;

function cardEl(root: HTMLElement | null, id: string): HTMLElement | null {
  return root?.querySelector<HTMLElement>(`[data-reveal-card="${CSS.escape(id)}"]`) ?? null;
}

export function RevealedHandWindow() {
  const viewer = useUIStore((s) => s.activeViewer);
  const shownReveal = useShownReveal();
  const reveal = shownReveal?.reveal ?? null;
  const allCards = useGameStore((s) => s.state?.cards);
  const players = useGameStore((s) => s.state?.players);
  const dispatch = useGameStore((s) => s.dispatch);
  const { s } = useBoardLayout();

  const hand = useMemo<CardInstance[]>(
    () => (shownReveal && allCards ? shownReveal.ids.map((id) => allCards[id]).filter((c): c is CardInstance => !!c) : []),
    [shownReveal, allCards],
  );

  const [picked, setPicked] = useState<string | null>(null);
  // While closing, the window keeps showing the cards as they were (the
  // real hand has already changed underneath) — minus the discard, which is
  // already on its way to the Dustrealm.
  const [closing, setClosing] = useState<{ cards: CardInstance[]; from: PlayerId } | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const handBackRef = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const revealKey = reveal ? `${reveal.from}:${reveal.cardIds.join(',')}` : null;
  const open = !!reveal && hand.length > 0;

  // A new reveal starts with nothing picked.
  useEffect(() => {
    setPicked(null);
  }, [revealKey]);
  useEffect(() => {
    if (picked && !hand.some((c) => c.id === picked)) setPicked(null);
  }, [hand, picked]);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  // Opening: keyboard focus moves into the window (off the board behind it).
  useEffect(() => {
    if (open) handBackRef.current?.focus({ preventScroll: true });
  }, [open, revealKey]);

  const shown = closing?.cards ?? hand;
  const from = closing?.from ?? reveal?.from;
  if (!from || (!closing && (!reveal || hand.length === 0))) return null;

  const finish = (discardCardId?: string) => {
    if (closing) return;
    const snapshot = hand.filter((c) => c.id !== discardCardId);
    // Note where each returning card is, so the hand flies them home from here.
    snapshot.forEach((c) => {
      const r = cardEl(rowRef.current, c.id)?.querySelector('.card-view')?.getBoundingClientRect();
      if (r && r.width) handArrivals.set(c.id, r);
    });
    setClosing({ cards: snapshot, from });
    dispatch({ type: 'END_REVEAL', player: viewer, revealId: reveal?.id, ...(discardCardId ? { discardCardId } : {}) });
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      setClosing(null);
      setPicked(null);
      // A card something else moved out of the hand meanwhile never lands
      // there to use up its flight — don't leave it waiting for next time.
      snapshot.forEach((c) => handArrivals.delete(c.id));
    }, CLOSE_MS);
  };

  const ownerName = players?.[from]?.name ?? from;
  const isOwnHand = from === viewer;
  const cardScale = (BOARD_CARD_W.hand / MD_W) * s;
  const pickedCard = shown.find((c) => c.id === picked);
  return (
    <div
      className={`mulligan-layer reveal-layer${isOwnHand ? '' : ' reveal-layer-top'}${closing ? ' is-closing' : ''}`}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          finish();
        }
      }}
    >
      <div className="mulligan-backdrop" />
      <div className="mulligan-window reveal-window" role="dialog" aria-modal="true" aria-label={`${ownerName}'s revealed hand`}>
        <ZoneCorners className="zone-corners-flush" />
        <div className="mulligan-head">
          <span className="mulligan-rule" />
          <h2>{isOwnHand ? 'Revealed Hand' : `${ownerName}'s Hand`}</h2>
          <span className="mulligan-rule mulligan-rule-r" />
        </div>
        <p className="mulligan-hint">
          {isOwnHand
            ? 'Your revealed hand. You may choose one card to discard.'
            : `${ownerName} reveals their hand. You may choose one card for them to discard.`}
        </p>
        <div ref={rowRef} className={`mulligan-cards${closing ? ' is-gone' : ''}`}>
          {shown.map((card) => {
            const isPicked = picked === card.id;
            return (
              <button
                key={card.id}
                type="button"
                data-reveal-card={card.id}
                className={`mulligan-card reveal-card${isPicked ? ' is-out' : ''}`}
                aria-pressed={isPicked}
                aria-label={`${card.name}${isPicked ? ' — to be discarded' : ''}`}
                onClick={() => !closing && setPicked(isPicked ? null : card.id)}
                onMouseEnter={() => useUIStore.getState().setHoveredCard(card.id)}
                onMouseLeave={() => useUIStore.getState().setHoveredCard(null)}
                disabled={!!closing}
              >
                <CardView card={card} size="md" scale={cardScale} showCounters={false} faceDown={false} forceUpright />
                <span className="mulligan-card-tag" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
                  </svg>
                  Discard
                </span>
              </button>
            );
          })}
        </div>
        <div className="mulligan-foot">
          <div className="mulligan-tally">
            {pickedCard ? (
              <>
                Discarding <b className="mulligan-tally-out">{pickedCard.name}</b>
              </>
            ) : (
              'Click a card to pick it'
            )}
          </div>
          <div className="mulligan-actions">
            <button ref={handBackRef} type="button" className="mulligan-btn mulligan-btn-mull" disabled={!!closing} onClick={() => finish()}>
              Hand Back
            </button>
            <button
              type="button"
              className="btn-gold btn-ornate mulligan-btn mulligan-btn-keep"
              disabled={!!closing || !pickedCard}
              onClick={() => pickedCard && finish(pickedCard.id)}
            >
              Discard
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * For the player whose hand is revealed (online): the other player is
 * looking at it, with a way to take it back if they've stepped away.
 */
export function RevealStatus() {
  const viewer = useUIStore((s) => s.activeViewer);
  const reveal = useLiveReveal()?.reveal;
  const players = useGameStore((s) => s.state?.players);
  const dispatch = useGameStore((s) => s.dispatch);
  const online = useOnline();
  const catchingUp = useNetCatchingUp();
  if (!online || catchingUp || !reveal || reveal.from !== viewer) return null;
  const other = players?.[reveal.to]?.name ?? 'Your opponent';
  return (
    <div className="mulligan-status reveal-status" role="status" aria-live="polite">
      <span className="mulligan-status-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </span>
      <span className="mulligan-status-text">{other} is looking at your hand</span>
      <span className="mulligan-status-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <button type="button" className="reveal-status-end" onClick={() => dispatch({ type: 'END_REVEAL', player: viewer, revealId: reveal.id })}>
        End
      </button>
    </div>
  );
}
