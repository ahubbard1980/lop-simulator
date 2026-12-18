import type { PendingView } from '../pending';
import { ctxOf } from '../pending';
import type { GameState } from '../types';
import type { CardItem } from './legal';
import { pickOf, spareOf, spoken } from './run';

// What a card's spell or ability looks like to the prompt on screen
// (AbilityPrompt.tsx), which shows it the way it shows a Nexus Lord's.

export function cardView(state: GameState, item: CardItem): PendingView {
  const { doing: d } = item;
  const { ask } = d;
  const pick = item.stage === 'choose' ? pickOf(state, item) : null;
  const name = d.source?.name ?? '';
  const targets = [...new Set([...d.chose, ...(d.phase === 'waiting' && d.kind === 'triggered' ? (d.about ?? []) : [])])].map((id) => state.cards[id]).filter((c) => c && (c.zone === 'field' || c.zone === 'leylineRow' || c.zone === 'nexusLord' || c.zone === 'dustrealm' || c.zone === 'chants'));
  return {
    item,
    title: d.kind === 'window' ? 'Combat' : d.kind === 'note' && state.ending ? 'End of Turn' : name,
    text: d.kind === 'window' ? d.text : spoken(d.text),
    ask: pick?.prompt || ask?.prompt || undefined,
    picks: pick ? [pick] : [],
    options: item.stage === 'choose' && ask?.kind === 'buttons' ? (ask.options ?? []) : null,
    may: !!ask?.may || pick?.min === 0,
    ctx: ctxOf(state, item),
    targets,
    spare: spareOf(item),
    source: d.source,
    canTakeBack:
      (item.stage === 'answer' && !item.responding && !!item.paid && !item.paid.final && d.kind !== 'triggered' && !d.free) ||
      (item.stage === 'choose' && d.phase === 'announce' && (d.kind === 'spell' || d.kind === 'activated') && !d.free),
  };
}
