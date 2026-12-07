import type { ActionInput } from '../engine/actions';
import type { CardInstance, PlayerId } from '../engine/types';
import type { ContextMenuItem } from '../engine/uiStore';
import { useUIStore } from '../engine/uiStore';
import { useGameStore } from '../engine/store';
import { tokenAction, tokenOptionsFor, tokenPositions } from '../engine/cardEffects';
import { liveRevealIds } from '../engine/reducer';

const OTHER_PLAYER: Record<PlayerId, PlayerId> = { p1: 'p2', p2: 'p1' };

/** Whether `viewer` can see this card's face — its token rows would give a hidden card away. */
function canSeeFace(card: CardInstance, viewer: PlayerId): boolean {
  if (card.faceDown || card.zone === 'deck') return false;
  return card.zone !== 'hand' || card.owner === viewer || card.revealedTo.includes(viewer);
}

/** One token row per token the card's text can conjure — shown at the top of its menu. */
function tokenItems(card: CardInstance, viewer: PlayerId, dispatch: (a: ActionInput) => void): ContextMenuItem[] {
  if (!canSeeFace(card, viewer)) return [];
  return tokenOptionsFor(card).map(({ template, count, ready }) => ({
    label: template.name,
    token: {
      imageUrl: template.imageUrl,
      caption: `${template.power ?? 'X'}/${template.toughness ?? 'X'} ${template.affinity} token`,
      defaultCount: count ?? 1,
      onCreate: (n: number) => {
        // Beside the card when it's on the field; the 2nd+ go with the
        // first for undo.
        tokenPositions(card, n).forEach((position, i) =>
          dispatch(tokenAction(template, card.owner, viewer, { position, ready, auto: i > 0 })),
        );
      },
    },
  }));
}

/** "Create custom token…" — the full token window, for any token. */
function customTokenItem(owner: PlayerId): ContextMenuItem {
  return {
    label: 'Create custom token…',
    separatorBefore: true,
    onClick: () => useUIStore.getState().openTokenPicker(owner),
  };
}

/** Show your hand to the other player, or turn it hidden again. */
function handRevealItems(owner: PlayerId, viewer: PlayerId, dispatch: (a: ActionInput) => void): ContextMenuItem[] {
  const state = useGameStore.getState().state;
  if (!state || owner !== viewer) return [];
  const hand = Object.values(state.cards).filter((c) => c.owner === owner && c.zone === 'hand');
  if (hand.length === 0) return [];
  const anyRevealed = hand.some((c) => c.revealedTo.length > 0);
  // Not while an opening hand is still being chosen (the window would cover
  // it), nor while the other player's hand is open to this one — a second
  // reveal would replace it.
  const mulliganing = Object.values(state.players).some((p) => p.mulligan === 'pending');
  const open = state.handReveal;
  const otherRevealing = !!open && open.from !== owner && liveRevealIds(open, state.cards).length > 0;
  const items: ContextMenuItem[] = [];
  if (!mulliganing && !otherRevealing) {
    items.push({
      label: 'Reveal hand to opponent',
      onClick: () => dispatch({ player: viewer, type: 'REVEAL_HAND' }),
    });
  }
  if (anyRevealed) items.push({ label: 'Hide revealed cards', onClick: () => dispatch({ player: viewer, type: 'CONCEAL_HAND' }) });
  return items;
}

/** Right-click on empty board — the everyday actions for that half's player. */
export function buildBoardMenuItems(player: PlayerId, viewer: PlayerId, dispatch: (a: ActionInput) => void): ContextMenuItem[] {
  const base = { player: viewer };
  const reveal = handRevealItems(player, viewer, dispatch);
  const hasDeck = Object.values(useGameStore.getState().state?.cards ?? {}).some((c) => c.owner === player && c.zone === 'deck');
  return [
    ...(hasDeck
      ? [
          { label: 'Draw a card', onClick: () => dispatch({ ...base, type: 'DRAW', targetPlayer: player, count: 1 }) },
          { label: 'Shuffle deck', onClick: () => dispatch({ ...base, type: 'SHUFFLE_DECK', targetPlayer: player }) },
        ]
      : []),
    { label: 'Roll a die', onClick: () => dispatch({ ...base, type: 'ROLL_DICE', sides: 6 }) },
    ...reveal.map((item, i) => (i === 0 ? { ...item, separatorBefore: true } : item)),
    customTokenItem(player),
  ];
}

/** Basic right-click actions available on any card, per BUILD_SPEC's global card interactions. */
export function buildCardMenuItems(card: CardInstance, viewer: PlayerId, dispatch: (a: ActionInput) => void): ContextMenuItem[] {
  const base = { player: viewer };
  // A targeting/blocking arrow only *renders* clickable when both of its
  // endpoint cards are individually visible in the DOM — which stops being
  // true once one end gets moved into a pile and buried under other cards
  // (PileZone only renders its top card). This menu item is the fallback:
  // as long as one endpoint is still right-clickable (wherever it ended up),
  // the arrow can always be cleared from here regardless of whether it's
  // currently drawn on screen.
  const relatedArrowIds = Object.values(useGameStore.getState().state?.arrows ?? {})
    .filter((a) => a.fromCardId === card.id || a.toCardId === card.id)
    .map((a) => a.id);

  const tokens = tokenItems(card, viewer, dispatch);
  const items: ContextMenuItem[] = [
    ...tokens,
    {
      // A Chant is played onto the shared Chants stack, not the field.
      separatorBefore: tokens.length > 0,
      label: card.type === 'Chant' ? 'Play to Chants' : 'Put in play',
      onClick: () =>
        dispatch({ ...base, type: 'MOVE_CARD', cardId: card.id, toZone: card.type === 'Chant' ? 'chants' : 'field', toOwner: card.owner }),
    },
    {
      label: 'Move to hand',
      onClick: () => dispatch({ ...base, type: 'MOVE_CARD', cardId: card.id, toZone: 'hand', toOwner: card.owner }),
    },
    {
      label: 'Put in Dustrealm',
      onClick: () => dispatch({ ...base, type: 'MOVE_CARD', cardId: card.id, toZone: 'dustrealm', toOwner: card.owner }),
    },
    {
      label: 'Move to Banished',
      onClick: () => dispatch({ ...base, type: 'MOVE_CARD', cardId: card.id, toZone: 'banished', toOwner: card.owner }),
    },
    {
      label: 'Reveal card',
      onClick: () => dispatch({ ...base, type: 'REVEAL_CARD', cardId: card.id, toPlayer: OTHER_PLAYER[card.owner] }),
    },
    ...(card.zone === 'hand' ? handRevealItems(card.owner, viewer, dispatch) : []),
    {
      label: 'Add counter…',
      separatorBefore: true,
      onClick: () => {
        const name = window.prompt('Counter name?', 'counter');
        if (name) dispatch({ ...base, type: 'ADJUST_CARD_COUNTER', cardId: card.id, counter: name, delta: 1 });
      },
    },
    // One-click removal per counter the card actually has, instead of
    // making the other player retype the exact name (case/spelling had to
    // match the original "Add counter…" prompt exactly, which was the
    // actual complaint). +1/+1 and -1/-1 already get their own dedicated
    // add/remove pair below, so they're excluded here to avoid duplicates.
    ...Object.entries(card.counters)
      .filter(([name, value]) => value > 0 && name !== '+1/+1' && name !== '-1/-1')
      .map(([name]) => ({
        label: `Remove ${name} counter`,
        onClick: () => dispatch({ ...base, type: 'ADJUST_CARD_COUNTER', cardId: card.id, counter: name, delta: -1 }),
      })),
    {
      label: 'Add +1/+1 counter',
      onClick: () => dispatch({ ...base, type: 'ADJUST_CARD_COUNTER', cardId: card.id, counter: '+1/+1', delta: 1 }),
    },
    {
      label: 'Remove +1/+1 counter',
      onClick: () => dispatch({ ...base, type: 'ADJUST_CARD_COUNTER', cardId: card.id, counter: '+1/+1', delta: -1 }),
    },
    {
      label: 'Add -1/-1 counter',
      onClick: () => dispatch({ ...base, type: 'ADJUST_CARD_COUNTER', cardId: card.id, counter: '-1/-1', delta: 1 }),
    },
    {
      label: 'Remove -1/-1 counter',
      onClick: () => dispatch({ ...base, type: 'ADJUST_CARD_COUNTER', cardId: card.id, counter: '-1/-1', delta: -1 }),
    },
    {
      label: 'Move to top of deck',
      separatorBefore: true,
      onClick: () => dispatch({ ...base, type: 'MOVE_TO_DECK', cardId: card.id, position: 'top' }),
    },
    {
      label: 'Move to bottom of deck',
      onClick: () => dispatch({ ...base, type: 'MOVE_TO_DECK', cardId: card.id, position: 'bottom' }),
    },
    {
      label: 'Shuffle into deck',
      onClick: () => dispatch({ ...base, type: 'MOVE_TO_DECK', cardId: card.id, position: 'shuffle' }),
    },
  ];

  if (relatedArrowIds.length > 0) {
    items.push({
      label: relatedArrowIds.length > 1 ? `Remove ${relatedArrowIds.length} arrows` : 'Remove arrow',
      separatorBefore: true,
      onClick: () => relatedArrowIds.forEach((arrowId) => dispatch({ ...base, type: 'REMOVE_ARROW', arrowId })),
    });
  }
  items.push(customTokenItem(card.owner));

  return items;
}

/** Right-click actions for a Nexus Lord — a separate, shorter menu from
 * buildCardMenuItems above since a Nexus Lord doesn't live in a movable
 * zone (no hand/dustrealm/banished/deck to send it to, no "put in play"). */
export function buildNexusLordMenuItems(card: CardInstance, viewer: PlayerId, dispatch: (a: ActionInput) => void): ContextMenuItem[] {
  const base = { player: viewer };
  const relatedArrowIds = Object.values(useGameStore.getState().state?.arrows ?? {})
    .filter((a) => a.fromCardId === card.id || a.toCardId === card.id)
    .map((a) => a.id);

  const tokens = tokenItems(card, viewer, dispatch);
  const items: ContextMenuItem[] = [
    ...tokens,
    {
      separatorBefore: tokens.length > 0,
      label: card.isFlipped ? 'Return to unascended side' : 'Ascend',
      onClick: () => dispatch({ ...base, type: 'FLIP_CARD', cardId: card.id, isFlipped: !card.isFlipped }),
    },
    {
      // Lords track their progress toward Ascending with these (e.g.
      // Aelorian: "put an Ascension counter on this"). Its "Remove" item
      // comes from the per-counter list below once there is one.
      label: 'Add Ascension counter',
      separatorBefore: true,
      onClick: () => dispatch({ ...base, type: 'ADJUST_CARD_COUNTER', cardId: card.id, counter: 'Ascension', delta: 1 }),
    },
    {
      label: 'Add counter…',
      onClick: () => {
        const name = window.prompt('Counter name?', 'counter');
        if (name) dispatch({ ...base, type: 'ADJUST_CARD_COUNTER', cardId: card.id, counter: name, delta: 1 });
      },
    },
    ...Object.entries(card.counters)
      .filter(([, value]) => value > 0)
      .map(([name]) => ({
        label: `Remove ${name} counter`,
        onClick: () => dispatch({ ...base, type: 'ADJUST_CARD_COUNTER', cardId: card.id, counter: name, delta: -1 }),
      })),
  ];

  if (relatedArrowIds.length > 0) {
    items.push({
      label: relatedArrowIds.length > 1 ? `Remove ${relatedArrowIds.length} arrows` : 'Remove arrow',
      separatorBefore: true,
      onClick: () => relatedArrowIds.forEach((arrowId) => dispatch({ ...base, type: 'REMOVE_ARROW', arrowId })),
    });
  }
  items.push(customTokenItem(card.owner));

  return items;
}
