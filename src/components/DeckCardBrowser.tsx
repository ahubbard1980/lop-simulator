import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Affinity } from '../data/affinities';
import type { CardTemplate } from '../data/placeholderCards';
import type { Rarity } from '../data/rarity';
import { AFFINITIES } from '../data/affinities';
import { SETS } from '../data/sets';
import { getNexusLordTemplates } from '../data/cardPools';
import { templateToPreviewCard } from '../deck/preview';
import type { DeckPart } from '../deck/types';
import {
  CATEGORY_LABELS,
  cardKey,
  fuzzyMatch,
  getAllLeylines,
  getSpellPoolFiltered,
  groupPrintings,
  isBasicLeyline,
  printedKey,
  type DeckBuilderCategory,
} from '../deck/cardPool';
import { MAX_COPIES } from '../deck/validate';
import { LORDS, ROSTER, tintOf } from '../play/lords';
import { rulesParagraphs } from '../play/rulesText';
import { Icon, Sigil } from '../play/Symbols';
import { useMedia } from '../play/useMedia';
import { hoverSoundFor } from '../audio/sfx';
import { CardPeek, useCardPeek } from './CardPeek';
import { CardView, getCardDims } from './CardView';
import { DeckLayer } from './DeckLayer';
import { NexusLordFlipCard } from './NexusLordFlipCard';

// 'all' is a browse-only aggregate (every spell + Leyline together) — it's
// deliberately not part of DeckBuilderCategory, which also drives the deck
// list's own section grouping where an "everything" bucket wouldn't make
// sense.
export type BrowseTab = DeckBuilderCategory | 'all';

// Tab order as specified in the wireframe — deliberately not the same order
// as the deck-list section order (DECK_SECTIONS), which groups Chants ahead
// of Enchantments instead.
const FILTER_TABS: BrowseTab[] = ['nexusLords', 'creatures', 'enchantments', 'chants', 'leylines', 'all'];
const TAB_LABELS: Record<BrowseTab, string> = { ...CATEGORY_LABELS, all: 'All' };
const FILTER_AFFINITIES: Affinity[] = [...ROSTER.map((g) => g.affinity), 'Prismatic'];
const RARITIES: Rarity[] = ['Common', 'Uncommon', 'Rare', 'Epic'];
/** 7+ gathers the expensive ones; — is a card with no cost (Leylines). */
const COSTS = ['0', '1', '2', '3', '4', '5', '6', '7+', '—'];
const costLabel = (c: CardTemplate) => (c.cost === undefined ? '—' : c.cost >= 7 ? '7+' : String(c.cost));

type SortKey = 'name' | 'cost' | 'type' | 'affinity' | 'rarity' | 'power' | 'toughness' | 'set';
const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'cost', label: 'Resonance Cost' },
  { key: 'name', label: 'A-Z' },
  { key: 'type', label: 'Type' },
  { key: 'affinity', label: 'Affinity' },
  { key: 'rarity', label: 'Rarity' },
  { key: 'power', label: 'Power' },
  { key: 'toughness', label: 'Toughness' },
  { key: 'set', label: 'Set' },
];
const RARITY_ORDER: Record<Rarity, number> = { Common: 0, Uncommon: 1, Rare: 2, Epic: 3 };

// Missing values (e.g. a Chant has no power/toughness) sort to the end
// regardless of ascending/descending intent — there's no "right" numeric
// stand-in for "doesn't apply", so undefined always loses to any real value.
function compareBySort(a: CardTemplate, b: CardTemplate, key: SortKey): number {
  const num = (x: number | undefined, y: number | undefined) => (x === y ? 0 : (x ?? Infinity) - (y ?? Infinity));
  switch (key) {
    case 'name':
      return a.name.localeCompare(b.name);
    case 'cost':
      return num(a.cost, b.cost);
    case 'type':
      return a.type.localeCompare(b.type);
    case 'affinity':
      return AFFINITIES.indexOf(a.affinity) - AFFINITIES.indexOf(b.affinity);
    case 'rarity':
      return num(a.rarity && RARITY_ORDER[a.rarity], b.rarity && RARITY_ORDER[b.rarity]);
    case 'power':
      return num(a.power, b.power);
    case 'toughness':
      return num(a.toughness, b.toughness);
    case 'set':
      return (a.set ?? '').localeCompare(b.set ?? '');
  }
}

export interface CardFilters {
  search: string;
  affinity: readonly Affinity[];
  rarity: readonly Rarity[];
  cost: readonly string[];
  set: readonly string[];
  /** Only cards already in the deck or sideboard. */
  inDeck: boolean;
}
export const NO_FILTERS: CardFilters = { search: '', affinity: [], rarity: [], cost: [], set: [], inDeck: false };

const toggled = <T,>(list: readonly T[], item: T): T[] => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

// What the search box looks through, per card: worked out once.
const searchText = new Map<CardTemplate, string>();
const plain = (s: string) => s.toLowerCase().replace(/[’']/g, '');
function textOf(c: CardTemplate): string {
  let text = searchText.get(c);
  if (text === undefined) {
    const rules = [...rulesParagraphs(c.rulesText), ...rulesParagraphs(c.backRulesText)].join(' ');
    text = plain([c.name, c.affinity, c.type === 'NexusLord' ? 'Nexus Lord' : c.type, c.rarity ?? '', c.set ?? '', rules].join(' '));
    searchText.set(c, text);
  }
  return text;
}
function matchesSearch(c: CardTemplate, query: string): boolean {
  const q = plain(query.trim());
  return !q || q.split(/\s+/).every((word) => textOf(c).includes(word)) || fuzzyMatch(query.trim(), c.name);
}

interface DeckCardBrowserProps {
  category: BrowseTab;
  onCategoryChange: (c: BrowseTab) => void;
  filters: CardFilters;
  onFiltersChange: (f: CardFilters) => void;
  /** Affinities spells can be added from right now (getAllowedSpellAffinities). */
  allowedSpells: Affinity[];
  /** Affinities a Nexus Lord can be picked from (getAllowedLordAffinities). */
  allowedLords: Affinity[];
  /** The affinities the deck's spells use (deckSpellAffinities). */
  spellAffinities: Affinity[];
  lordAffinity: Affinity | null;
  /** Locked-in second affinity for spells, or null if none locked yet. */
  splashAffinity: Affinity | null;
  lordName: string | null;
  /** Copies in the deck and sideboard together, by cardKey. */
  copyCounts: Map<string, number>;
  /** The list a left click adds to. */
  part: DeckPart;
  onPartChange: (p: DeckPart) => void;
  /** Left-click adds to the list on show; right-click or Shift-click to the sideboard. */
  onPick: (tmpl: CardTemplate, part: DeckPart) => void;
  onPickLord: (tmpl: CardTemplate) => void;
  onInspect: (tmpl: CardTemplate) => void;
}

export function DeckCardBrowser({
  category,
  onCategoryChange,
  filters,
  onFiltersChange,
  allowedSpells,
  allowedLords,
  spellAffinities,
  lordAffinity,
  splashAffinity,
  lordName,
  copyCounts,
  part,
  onPartChange,
  onPick,
  onPickLord,
  onInspect,
}: DeckCardBrowserProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>('cost');
  const set = (patch: Partial<CardFilters>) => onFiltersChange({ ...filters, ...patch });
  const lords = category === 'nexusLords';
  const narrow = useMedia('(max-width: 900px)');

  // Every tab browses whether or not a Nexus Lord is picked yet. Lords are
  // offered from the affinities that match the deck; Leylines are never
  // affinity-restricted; spells come from the Lord's affinity plus at most
  // one splash — or, with no Lord yet, from at most two affinities (see
  // getAllowedSpellAffinities).
  const pool: CardTemplate[] = useMemo(() => {
    if (category === 'nexusLords') return allowedLords.flatMap((a) => getNexusLordTemplates(a));
    if (category === 'leylines') return getAllLeylines();
    if (category === 'all') {
      return [
        ...getSpellPoolFiltered(allowedSpells, 'creatures'),
        ...getSpellPoolFiltered(allowedSpells, 'enchantments'),
        ...getSpellPoolFiltered(allowedSpells, 'chants'),
        ...getAllLeylines(),
      ];
    }
    return getSpellPoolFiltered(allowedSpells, category);
  }, [allowedLords, allowedSpells, category]);

  // Which affinities actually have a card in the current pool — used to dim
  // out icon filters that would show nothing (e.g. a locked splash leaves
  // only two affinities live for spells).
  const availableAffinities = useMemo(() => new Set(pool.map((c) => c.affinity)), [pool]);

  // A card printed in several arts (basic Leylines, mostly) browses as ONE
  // tile — its first printing — and clicking it opens the art picker.
  const printings = useMemo(() => groupPrintings(pool), [pool]);
  // Copies of a card across all of its arts — what the copy cap counts.
  const totalCopies = (tmpl: CardTemplate) =>
    (printings.get(printedKey(tmpl)) ?? []).reduce((n, art) => n + (copyCounts.get(cardKey(art)) ?? 0), 0);

  const results = useMemo(() => {
    const { search, affinity, rarity, cost, set: sets } = filters;
    const lordRank = (c: CardTemplate) => LORDS.findIndex((l) => l.fullName === c.name);
    return pool
      .filter((c) => printings.get(printedKey(c))?.[0] === c)
      .filter((c) => matchesSearch(c, search))
      .filter((c) => affinity.length === 0 || affinity.includes(c.affinity))
      .filter((c) => rarity.length === 0 || (c.rarity && rarity.includes(c.rarity)))
      .filter((c) => cost.length === 0 || cost.includes(costLabel(c)))
      .filter((c) => sets.length === 0 || (c.set && sets.includes(c.set)))
      .sort((a, b) => (category === 'nexusLords' ? lordRank(a) - lordRank(b) : compareBySort(a, b, sortBy) || a.name.localeCompare(b.name)));
  }, [pool, printings, filters, category, sortBy]);
  const shown = filters.inDeck ? results.filter((c) => (lords ? c.name === lordName : totalCopies(c) > 0)) : results;

  // Browsing for something else starts back at the top (adding a card doesn't).
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [category, filters, sortBy]);

  // The card under the mouse, blown up beside its tile.
  const { peek, enter, hide, turn } = useCardPeek();
  const flipped = useRef(new Set<string>());
  useEffect(() => {
    hide();
    flipped.current.clear();
  }, [category, filters, sortBy, hide]);
  const inspect = (tmpl: CardTemplate) => {
    hide();
    onInspect(tmpl);
  };

  const { ref: gridRef, width: tileWidth } = useTileWidth(lords);
  const scale = tileWidth / getCardDims('lg').w;

  const advanced = filters.rarity.length + filters.cost.length + filters.set.length + Number(filters.inDeck);
  const filtered = advanced > 0 || !!filters.search || filters.affinity.length > 0;

  const spells = lordAffinity
    ? splashAffinity
      ? `${lordAffinity} + ${splashAffinity}`
      : `${lordAffinity}, plus one more affinity`
    : spellAffinities.length >= 2
      ? `${spellAffinities[0]} + ${spellAffinities[1]}, then a Lord of either`
      : spellAffinities.length === 1
        ? `${spellAffinities[0]}, plus one more affinity`
        : 'Up to two affinities, then a Lord that matches';
  const tip = lords
    ? allowedLords.length < AFFINITIES.length
      ? `Lords that match this deck: ${allowedLords.join(' or ')}.`
      : 'Choose a Lord, or flip a card to see its Ascended side.'
    : `${category === 'leylines' ? 'Any Leyline fits any deck' : spells} · Right-click for sideboard`;

  return (
    <section className="ed-browser" aria-label="Collection">
      <div className="ed-controls">
        <div className="ed-searchbar">
          <label className="ed-find">
            <Icon name="search" />
            <input
              type="search"
              aria-label="Search cards, abilities, or types"
              placeholder={narrow ? 'Search cards' : 'Search cards, abilities, or types'}
              autoComplete="off"
              value={filters.search}
              onChange={(e) => set({ search: e.target.value })}
            />
          </label>
          <div className="ed-sort">
            <select aria-label="Sort by" value={sortBy} disabled={lords} onChange={(e) => setSortBy(e.target.value as SortKey)}>
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {narrow && opt.key === 'cost' ? 'Cost' : opt.label}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="ed-filters" aria-label="Advanced filters" aria-pressed={advanced > 0} onClick={() => setAdvancedOpen(true)}>
            <Icon name="filter" />
            <span>Advanced Filters{advanced > 0 && ` · ${advanced}`}</span>
          </button>
        </div>

        <div className="ed-types" role="group" aria-label="Card type" onPointerOver={hoverSoundFor}>
          {FILTER_TABS.map((tab) => (
            <button key={tab} type="button" aria-pressed={tab === category} onClick={() => onCategoryChange(tab)}>
              {TAB_LABELS[tab]}
            </button>
          ))}
        </div>

        <div className="ed-affrow">
          <div className="ed-affs" role="group" aria-label="Affinity" onPointerOver={hoverSoundFor}>
            {FILTER_AFFINITIES.map((a) => (
              <button
                key={a}
                type="button"
                title={a}
                aria-label={a}
                aria-pressed={filters.affinity.includes(a)}
                className={availableAffinities.has(a) ? undefined : 'ed-none'}
                onClick={() => set({ affinity: toggled(filters.affinity, a) })}
              >
                <span className="pl-mark" style={{ '--pl-tone': tintOf(a) } as CSSProperties}>
                  <Sigil affinity={a} />
                </span>
              </button>
            ))}
          </div>
          <div className="ed-meta">
            {filtered && (
              <button type="button" onClick={() => onFiltersChange(NO_FILTERS)}>
                Reset
              </button>
            )}
            <span role="status">
              {shown.length} {shown.length === 1 ? 'card' : 'cards'}
            </span>
          </div>
        </div>
      </div>

      <div className="ed-scroll" ref={scroller} tabIndex={0} aria-label="Browse cards" onScroll={hide}>
        <div className={`ed-grid${lords ? ' ed-grid-lords' : ''}`} ref={gridRef}>
          {shown.length === 0 && (
            <div className="ed-empty">
              No cards match these filters.
              <button type="button" className="pl-outline" onClick={() => onFiltersChange(NO_FILTERS)}>
                Clear filters
              </button>
            </div>
          )}
          {tileWidth > 0 &&
            shown.map((tmpl) => {
              const key = cardKey(tmpl);
              if (lords) {
                const chosen = tmpl.name === lordName;
                return (
                  <div key={key} className={`ed-tile ed-tile-lord${chosen ? ' is-picked' : ''}`} onMouseLeave={hide}>
                    <div
                      className="ed-add"
                      data-sfx="none"
                      onMouseEnter={(e) => enter(tmpl, e.currentTarget, flipped.current.has(key))}
                      role="button"
                      tabIndex={0}
                      aria-label={`Choose ${tmpl.name}`}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
                        e.preventDefault();
                        onPickLord(tmpl);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        inspect(tmpl);
                      }}
                    >
                      <NexusLordFlipCard tmpl={tmpl} size="lg" scale={scale} onClick={() => onPickLord(tmpl)} onFlip={(back) => {
                        if (back) flipped.current.add(key);
                        else flipped.current.delete(key);
                        turn(back);
                      }} />
                      {chosen && <b aria-label="This deck’s Lord">✓</b>}
                    </div>
                    <InspectButton name={tmpl.name} onClick={() => inspect(tmpl)} />
                  </div>
                );
              }
              const arts = printings.get(printedKey(tmpl))?.length ?? 1;
              const count = totalCopies(tmpl);
              const capped = !isBasicLeyline(tmpl) && count >= MAX_COPIES;
              return (
                <div key={key} className={`ed-tile${count > 0 ? ' is-picked' : ''}${capped ? ' is-capped' : ''}`} onMouseLeave={hide}>
                  <button
                    type="button"
                    className="ed-add"
                    aria-label={`Add ${tmpl.name}${count > 0 ? ` (${count} in this deck)` : ''}`}
                    // A copy going in has its own sound; the art picker opens with a click.
                    data-sfx={arts > 1 ? undefined : 'none'}
                    onMouseEnter={(e) => enter(tmpl, e.currentTarget)}
                    onClick={(e) => {
                      if (arts > 1) hide();
                      onPick(tmpl, e.shiftKey ? 'side' : part);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (arts > 1) hide();
                      onPick(tmpl, 'side');
                    }}
                  >
                    <CardView card={templateToPreviewCard(tmpl, key)} size="lg" scale={scale} forceUpright />
                    {count > 0 && <b>×{count}</b>}
                  </button>
                  <InspectButton name={tmpl.name} onClick={() => inspect(tmpl)} />
                  {arts > 1 && (
                    <button type="button" className="ed-art" aria-label={`Choose between ${arts} arts of ${tmpl.name}`} onClick={() => onPick(tmpl, part)}>
                      {arts} arts
                    </button>
                  )}
                </div>
              );
            })}
        </div>
      </div>

      <div className="ed-help">
        <div className="ed-tip">{tip}</div>
        {!lords && (
          <button type="button" className="ed-target" onClick={() => onPartChange(part === 'main' ? 'side' : 'main')}>
            Adding to {part === 'main' ? 'main deck' : 'sideboard'}
          </button>
        )}
      </div>

      {peek && <CardPeek peek={peek} />}
      {advancedOpen && <AdvancedFilters filters={filters} onChange={onFiltersChange} onClose={() => setAdvancedOpen(false)} />}
    </section>
  );
}

function InspectButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button type="button" className="ed-zoom" aria-label={`Inspect ${name}`} title="Inspect card" onClick={onClick}>
      <Icon name="magnify" />
    </button>
  );
}

/** How wide one column of the card grid is: the cards are drawn to fit it. `lords`: the Lords' wider columns. */
function useTileWidth(lords: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const column = parseFloat(getComputedStyle(el).gridTemplateColumns);
      // Not a number while the grid is hidden (a phone showing the deck): keep the last size.
      if (column > 0) setWidth(column);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [lords]);
  return { ref, width };
}

/** Rarity, cost, set, and what's already in the deck. Each choice applies at once. */
function AdvancedFilters({ filters, onChange, onClose }: { filters: CardFilters; onChange: (f: CardFilters) => void; onClose: () => void }) {
  const row = (legend: string, field: 'rarity' | 'cost' | 'set', items: readonly string[]) => (
    <fieldset>
      <legend>{legend}</legend>
      {items.map((item) => (
        <button
          key={item}
          type="button"
          aria-pressed={(filters[field] as readonly string[]).includes(item)}
          aria-label={item === '—' ? 'No cost' : item}
          onClick={() => onChange({ ...filters, [field]: toggled(filters[field] as readonly string[], item) })}
        >
          {item}
        </button>
      ))}
    </fieldset>
  );
  return (
    <DeckLayer kind="filterpanel" title="Advanced Filters" onClose={onClose}>
      {row('Rarity', 'rarity', RARITIES)}
      {row('Resonance cost', 'cost', COSTS)}
      {row('Set', 'set', SETS)}
      <label>
        <input type="checkbox" checked={filters.inDeck} onChange={(e) => onChange({ ...filters, inDeck: e.target.checked })} />
        In this deck only
      </label>
      <div className="ed-actions">
        <button type="button" className="pl-outline" onClick={() => onChange({ ...filters, rarity: [], cost: [], set: [], inDeck: false })}>
          Clear filters
        </button>
        <button type="button" className="pl-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </DeckLayer>
  );
}
