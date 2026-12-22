import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore } from '../engine/uiStore';
import type { LogEntry, PlayerId } from '../engine/types';

// Stable reference so the selector below never hands React a fresh array
// when state is null — a new literal each call defeats useSyncExternalStore's
// equality check and causes an infinite render loop.
const EMPTY_LOG: LogEntry[] = [];

function formatTime(ts: number): string {
  const d = new Date(ts);
  let h = d.getHours();
  const m = d.getMinutes().toString().padStart(2, '0');
  const ampm = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return `${h}:${m}${ampm}`;
}

// What kind of thing an action entry records, read off its wording (see
// reducer.ts's pushLog calls) — picks the entry's icon and accent colour.
type Category = 'deck' | 'roll' | 'health' | 'focus' | 'tap' | 'dust' | 'banish' | 'chant' | 'move' | 'arrow' | 'pass' | 'other';
const CATEGORIES: [Category, RegExp][] = [
  ['roll', /\brolls a\b/],
  ['dust', /\bto the Dustrealm\b/],
  ['banish', /\bto the Banished Realm\b/],
  ['chant', /\bto the Chants stack\b/],
  ['health', /\bhealth\b/],
  ['focus', /\bfocus\b/],
  ['deck', /\b(draws|mills|shuffles|mulligans|keeps their opening hand|looks at the top|on the (top|bottom) of their deck)\b/],
  ['tap', /\b(exhausts|readies)\b|permanents ready/],
  ['arrow', /\b(points .+ at|clears an arrow)\b/],
  ['pass', /\bnow has the Action\b|\bno actions left\b|\bcan still act\b/],
  ['move', /\b(moves|attaches|detaches|conjures|reveals|flips)\b/],
];
function categorize(message: string): Category {
  return CATEGORIES.find(([, re]) => re.test(message))?.[0] ?? 'other';
}

/** Small line icons, one per category (24×24, stroked in the entry's accent). */
function CategoryIcon({ cat }: { cat: Category }) {
  const paths: Record<Category, ReactNode> = {
    deck: (
      <>
        <rect x="6" y="4" width="11" height="15" rx="2" />
        <path d="M9 7.5h5M9 11h5" />
        <path d="M19 7v12a2 2 0 0 1-2 2H8" />
      </>
    ),
    roll: (
      <>
        <rect x="4" y="4" width="16" height="16" rx="3.5" />
        <circle cx="9" cy="9" r="1.1" fill="currentColor" />
        <circle cx="15" cy="15" r="1.1" fill="currentColor" />
        <circle cx="12" cy="12" r="1.1" fill="currentColor" />
      </>
    ),
    health: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
    focus: <path d="M12 3l6 9-6 9-6-9z M6 12h12" />,
    tap: (
      <>
        <path d="M20 12a8 8 0 1 1-2.3-5.6" />
        <path d="M20 4v5h-5" />
      </>
    ),
    dust: (
      <>
        <path d="M7 18c1.5-1 3-1 4.5 0s3 1 4.5 0" />
        <circle cx="8" cy="9" r="1.2" />
        <circle cx="13" cy="6" r="1" />
        <circle cx="16.5" cy="11" r="1.4" />
        <circle cx="11" cy="12.5" r="0.9" />
      </>
    ),
    banish: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 7a5 5 0 1 1-5 5" />
        <circle cx="12" cy="12" r="1.4" fill="currentColor" />
      </>
    ),
    chant: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 4.5l6.5 11.2H5.5z" />
      </>
    ),
    move: <path d="M4 12h13M13 7l5 5-5 5" />,
    arrow: (
      <>
        <circle cx="12" cy="12" r="7.5" />
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" />
      </>
    ),
    pass: (
      <>
        <path d="M4 8h14M14 4l4 4-4 4" />
        <path d="M20 16H6M10 12l-4 4 4 4" />
      </>
    ),
    other: <circle cx="12" cy="12" r="2.5" fill="currentColor" />,
  };
  return (
    <svg className="log-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[cat]}
    </svg>
  );
}

/** The message with each player's name picked out in their seat colour. */
function withNames(message: string, names: [string, PlayerId][]): ReactNode {
  if (names.length === 0) return message;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${names.map(([n]) => esc(n)).join('|')})`, 'g');
  return message.split(re).map((part, i) => {
    const seat = names.find(([n]) => n === part)?.[1];
    return seat ? (
      <b key={i} className={`log-name log-seat-${seat}`}>
        {part}
      </b>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    );
  });
}

/** One line of the log. Lines never change once written, so adding one leaves the rest alone, however long the game has run. */
const LogLine = memo(function LogLine({ entry, time, stamp, name, mine, names }: {
  entry: LogEntry;
  time: string;
  /** Whether to show the time on it. */
  stamp: boolean;
  /** Who said it, for a chat message. */
  name: string | undefined;
  mine: boolean;
  names: [string, PlayerId][];
}) {
  const seat = entry.player ?? 'none';
  if (entry.kind === 'chat') {
    return (
      <div className={`log-chat log-seat-${seat}${mine ? ' log-chat-mine' : ''}`}>
        <div className="log-chat-head">
          <b className={`log-name log-seat-${seat}`}>{name ?? 'Spectator'}</b>
          <time>{time}</time>
        </div>
        <div className="log-chat-bubble">{entry.message}</div>
      </div>
    );
  }
  const turn = /^Turn (\d+) begins — (.*)$/.exec(entry.message);
  const start = /^New (.+) game started\.?$/.exec(entry.message);
  if (turn || start) {
    return (
      <div className="log-marker">
        <span className="log-marker-rule" />
        <span className="log-marker-chip">{turn ? `Turn ${turn[1]}` : 'Game start'}</span>
        <span className="log-marker-rule" />
        {turn && <div className="log-marker-sub">{withNames(turn[2], names)}</div>}
      </div>
    );
  }
  const cat = categorize(entry.message);
  return (
    <div className={`log-entry log-cat-${cat}`}>
      <CategoryIcon cat={cat} />
      <span className="log-text">{withNames(entry.message, names)}</span>
      {stamp && <time>{time}</time>}
    </div>
  );
});

/**
 * Only the latest lines are drawn: about this many, and up to twice that
 * before the oldest are let go. Every line drawn has to be laid out again
 * whenever anything on the page moves, and a long game has hundreds. The rest
 * come back as you scroll up to them.
 */
const LINES = 80;

type Filter = 'all' | 'chat';

export function ChatLog() {
  const log = useGameStore((s) => s.state?.log ?? EMPTY_LOG);
  // As text, so it's only something new when a name changes, not whenever anything about a player does.
  const nameText = useGameStore((s) => JSON.stringify(Object.entries(s.state?.players ?? {}).map(([id, p]) => [p.name, id])));
  const dispatch = useGameStore((s) => s.dispatch);
  const activeViewer = useUIStore((s) => s.activeViewer);
  const [draft, setDraft] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const scrollRef = useRef<HTMLDivElement>(null);
  // Follow new entries only while already at the bottom; scrolled up to
  // read back, a pill offers the way down instead of yanking the view.
  const atBottom = useRef(true);
  const [unseen, setUnseen] = useState(0);
  const seenCount = useRef(log.length);

  const names = useMemo(
    () => (JSON.parse(nameText) as [string, PlayerId][]).filter(([n]) => n.trim().length > 0).sort((a, b) => b[0].length - a[0].length),
    [nameText],
  );

  const shown = useMemo(() => (filter === 'chat' ? log.filter((e) => e.kind === 'chat') : log), [log, filter]);
  const chatCount = useMemo(() => log.filter((e) => e.kind === 'chat').length, [log]);

  // The first line drawn, and how tall the list was before older ones were added above it.
  const [from, setFrom] = useState(() => Math.max(0, log.length - LINES));
  const heightBefore = useRef<number | null>(null);
  const count = shown.length;
  useLayoutEffect(() => {
    // Read back through, it stays as it is: taking lines away would shift the page.
    if (from > count || (atBottom.current && count - from > LINES * 2)) setFrom(Math.max(0, count - LINES));
  }, [count, from]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || heightBefore.current === null) return;
    el.scrollTop += el.scrollHeight - heightBefore.current;
    heightBefore.current = null;
  }, [from]);

  const toBottom = (smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    atBottom.current = true;
    setUnseen(0);
  };

  useLayoutEffect(() => {
    const added = log.length - seenCount.current;
    seenCount.current = log.length;
    if (!atBottom.current) {
      if (added > 0) setUnseen((n) => n + added);
      return;
    }
    // Before it's painted, but once everything else has changed: finding the
    // bottom makes the browser lay out the page there and then.
    const frame = requestAnimationFrame(() => toBottom());
    return () => cancelAnimationFrame(frame);
  }, [log.length]);

  useEffect(() => {
    setFrom(Math.max(0, count - LINES));
    toBottom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  // The panel resizing (window, sidebar) keeps a view that was following
  // the newest entries on them.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    if (atBottom.current && unseen) setUnseen(0);
    if (!atBottom.current && el.scrollTop < 60 && from > 0 && heightBefore.current === null) {
      heightBefore.current = el.scrollHeight;
      setFrom(Math.max(0, from - LINES));
    }
  };

  const send = () => {
    if (!draft.trim()) return;
    dispatch({ type: 'CHAT', player: activeViewer, text: draft.trim() });
    setDraft('');
    toBottom(true);
  };

  let lastTime = '';
  return (
    <div className="chat-log">
      <div className="chat-log-header">
        <span className="chat-log-title">Chat / Log</span>
        <div className="chat-log-filter" role="tablist">
          <button role="tab" aria-selected={filter === 'all'} className={filter === 'all' ? 'is-active' : ''} onClick={() => setFilter('all')}>
            All
          </button>
          <button role="tab" aria-selected={filter === 'chat'} className={filter === 'chat' ? 'is-active' : ''} onClick={() => setFilter('chat')}>
            Chat{chatCount > 0 && <span className="chat-log-filter-count">{chatCount}</span>}
          </button>
        </div>
      </div>
      <div className="chat-log-frame">
        <div className="chat-log-body" ref={scrollRef} onScroll={onScroll}>
          {shown.length === 0 && (
            <div className="chat-log-empty">{filter === 'chat' ? 'No messages yet — say hello below.' : 'The match log will appear here.'}</div>
          )}
          {shown.slice(from).map((entry) => {
            const time = formatTime(entry.timestamp);
            // A time stamp only where the minute changes — not on every line.
            const stamp = time !== lastTime ? time : '';
            lastTime = time;
            const name = entry.kind === 'chat' && entry.player ? names.find(([, id]) => id === entry.player)?.[0] : undefined;
            return <LogLine key={entry.id} entry={entry} time={time} stamp={!!stamp} name={name} mine={entry.player === activeViewer} names={names} />;
          })}
        </div>
        {unseen > 0 && (
          <button className="chat-log-jump" onClick={() => toBottom(true)}>
            {unseen} new ↓
          </button>
        )}
      </div>
      <div className="chat-compose">
        <input
          className="chat-log-input"
          placeholder="Say something…"
          value={draft}
          maxLength={300}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') send();
          }}
        />
        <button className="chat-send" title="Send" disabled={!draft.trim()} onClick={send}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 12l16-8-6 16-2.5-6.5z" />
            <path d="M11.5 13.5L20 4" />
          </svg>
        </button>
      </div>
    </div>
  );
}
