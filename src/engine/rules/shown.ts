import { abilityNamed } from '../pending';
import type { GameState, Pending, Resolved, StackKind } from '../types';
import { spoken } from './run';

// What the screen is told about the stack (ChantsZone.tsx, stackFx.ts): what
// kind of thing each item is, what it says, and — since several can go on and
// come off between two frames — a short record of each one as it resolves.

/** How many resolutions the record keeps. */
const KEEP = 8;

/** What kind of thing an item on the stack is. */
export function stackKindOf(state: GameState, item: Pending): StackKind {
  const d = item.doing;
  if (d) {
    if (d.kind === 'spell') return d.copy ? 'copy' : 'spell';
    if (d.kind === 'triggered') return 'trigger';
    if (d.copy) return 'copy';
    return d.edict ? 'edict' : 'ability';
  }
  if (item.ability === 'learn') return 'learn';
  if (item.ability.endsWith('.ascend')) return 'ascend';
  const kind = abilityNamed(state, item.cardId, item.ability)?.kind;
  return kind === 'edict' ? 'edict' : kind === 'ultimate' ? 'ultimate' : kind === 'trigger' ? 'trigger' : 'ability';
}

/** The card it comes from. */
export const stackSourceOf = (item: Pending): string => item.doing?.source?.id ?? item.cardId;

/** What it says, as the player reads it. */
export function stackTextOf(state: GameState, item: Pending): string {
  if (item.doing) return spoken(item.doing.text);
  if (item.ability === 'learn') return 'Learn';
  const a = abilityNamed(state, item.cardId, item.ability);
  return a?.text ?? '';
}

/** Its name on the stack: the ability's own for a Lord's, else the card's. */
export function stackNameOf(state: GameState, item: Pending): string {
  if (item.doing) return item.doing.source?.name ?? state.cards[item.cardId]?.name ?? '';
  const lord = state.cards[item.cardId]?.name.split(',')[0] ?? '';
  if (item.ability === 'learn') return 'Learn';
  if (item.ability.endsWith('.ascend')) return `${lord} Ascends`;
  const a = abilityNamed(state, item.cardId, item.ability);
  return a ? `${lord} — ${a.name}` : lord;
}

/** Has resolved: noted for the screen. Combat windows and notes aren't on the stack. */
export function noteResolved(draft: GameState, item: Pending, targets: string[]) {
  if (item.doing && (item.doing.kind === 'window' || item.doing.kind === 'note')) return;
  const list = (draft.resolved ??= []);
  if (list.some((r) => r.id === item.id)) return;
  const entry: Resolved = { id: item.id, player: item.player, source: stackSourceOf(item), kind: stackKindOf(draft, item), name: stackNameOf(draft, item), text: stackTextOf(draft, item), targets: [...new Set(targets)] };
  list.push(entry);
  if (list.length > KEEP) list.splice(0, list.length - KEEP);
}
