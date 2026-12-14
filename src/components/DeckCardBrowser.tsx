import { useEffect, useMemo, useState } from 'react';
import type { Affinity } from '../data/affinities';
import type { CardTemplate } from '../data/placeholderCards';
import type { Rarity } from '../data/rarity';
import { RARITY_COLORS } from '../data/rarity';
import { AFFINITIES, affinityIconUrl } from '../data/affinities';
import { SETS } from '../data/sets';
import { CardView } from './CardView';
import { ZoneCorners } from './ZoneCorners';
import { NexusLordFlipCard } from './NexusLordFlipCard';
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
import { getNexusLordTemplates } from '../data/cardPools';
import { MAX_COPIES } from '../deck/validate';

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
const RARITIES: Rarity[] = ['Common', 'Uncommon', 'Rare', 'Epic'];

type SortKey = 'name' | 'cost' | 'type' | 'affinity' | 'rarity' | 'power' | 'toughness' | 'set';
const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'A-Z' },
  { key: 'cost', label: 'Resonance Cost' },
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
  switch (key) {
    case 'name':
      return a.name.localeCompare(b.name);
    case 'cost':
      return (a.cost ?? Infinity) - (b.cost ?? Infinity);
    case 'type':
      return a.type.localeCompare(b.type);
    case 'affinity':
      return AFFINITIES.indexOf(a.affinity) - AFFINITIES.indexOf(b.affinity);
    case 'rarity':
      return (a.rarity ? RARITY_ORDER[a.rarity] : Infinity) - (b.rarity ? RARITY_ORDER[b.rarity] : Infinity);
    case 'power':
      return (a.power ?? Infinity) - (b.power ?? Infinity);
    case 'toughness':
      return (a.toughness ?? Infinity) - (b.toughness ?? Infinity);
    case 'set':
      return (a.set ?? '').localeCompare(b.set ?? '');
    default:
      return 0;
  }
}

interface DeckCardBrowserProps {
  affinity: Affinity | null;
  /** Locked-in second affinity for spells, or null if none locked yet. */
  splashAffinity: Affinity | null;
  /** The affinities the deck's spells use (deckSpellAffinities). */
  spellAffinities: Affinity[];
  /** Affinities spells can be added from right now (getAllowedSpellAffinities). */
  allowedSpells: Affinity[];
  /** Affinities a Nexus Lord can be picked from (getAllowedLordAffinities). */
  allowedLords: Affinity[];
  category: BrowseTab;
  onCategoryChange: (c: BrowseTab) => void;
  search: string;
  copyCounts: Map<string, number>;
  /** Left-click adds to the main deck, right-click to the sideboard. */
  onAddCard: (tmpl: CardTemplate, part: DeckPart) => void;
  onRemoveCard: (key: string, part: DeckPart) => void;
  onSetNexusLord: (tmpl: CardTemplate) => void;
}

export function DeckCardBrowser({
  affinity,
  splashAffinity,
  spellAffinities,
  allowedSpells,
  allowedLords,
  category,
  onCategoryChange,
  search,
  copyCounts,
  onAddCard,
  onRemoveCard,
  onSetNexusLord,
}: DeckCardBrowserProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // printedKey of the card whose art picker is open, if any.
  // The card whose arts are being picked from, and which list they go to.
  const [picker, setPicker] = useState<{ printed: string; part: DeckPart } | null>(null);
  const artPickerFor = picker?.printed ?? null;
  const [rarityFilter, setRarityFilter] = useState<Set<Rarity>>(new Set());
  const [setFilter, setSetFilter] = useState<Set<string>>(new Set());
  const [affinityFilter, setAffinityFilter] = useState<Set<Affinity>>(new Set());
  const [sortBy, setSortBy] = useState<SortKey>('cost');

  const toggleRarity = (r: Rarity) => {
    setRarityFilter((prev) => {
      const next = new Set(prev);
      if (next.has(r)) next.delete(r);
      else next.add(r);
      return next;
    });
  };

  const toggleSet = (s: string) => {
    setSetFilter((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  };

  const toggleAffinity = (a: Affinity) => {
    setAffinityFilter((prev) => {
      const next = new Set(prev);
      if (next.has(a)) next.delete(a);
      else next.add(a);
      return next;
    });
  };

  // Every tab browses whether or not a Nexus Lord is picked yet. Lords are
  // offered from the affinities that match the deck; Leylines are never
  // affinity-restricted; spells come from the Lord's affinity plus at most
  // one splash — or, with no Lord yet, from at most two affinities (see
  // getAllowedSpellAffinities).
  const pool: CardTemplate[] = useMemo(() => {
    if (category === 'nexusLords') return allowedLords.flatMap((a) => getNexusLordTemplates(a));
    const allowed = allowedSpells;
    if (category === 'leylines') return getAllLeylines();
    if (category === 'all') {
      return [
        ...getSpellPoolFiltered(allowed, 'creatures'),
        ...getSpellPoolFiltered(allowed, 'enchantments'),
        ...getSpellPoolFiltered(allowed, 'chants'),
        ...getAllLeylines(),
      ];
    }
    return getSpellPoolFiltered(allowed, category);
  }, [allowedLords, allowedSpells, category]);

  // Which affinities actually have a card in the current pool — used to dim
  // out icon filters that would show nothing (e.g. a locked splash leaves
  // only two affinities live for spells).
  const availableAffinities = useMemo(() => new Set(pool.map((c) => c.affinity)), [pool]);

  // A card printed in several arts (basic Leylines, mostly) browses as ONE
  // tile — its first printing — and clicking it opens the art picker.
  const printings = useMemo(() => groupPrintings(pool), [pool]);

  const results = useMemo(() => {
    return pool
      .filter((c) => printings.get(printedKey(c))?.[0] === c)
      .filter((c) => fuzzyMatch(search.trim(), c.name))
      .filter((c) => rarityFilter.size === 0 || (c.rarity && rarityFilter.has(c.rarity)))
      .filter((c) => setFilter.size === 0 || (c.set && setFilter.has(c.set)))
      .filter((c) => affinityFilter.size === 0 || affinityFilter.has(c.affinity))
      .sort((a, b) =>
        category === 'nexusLords'
          ? AFFINITIES.indexOf(a.affinity) - AFFINITIES.indexOf(b.affinity) || a.name.localeCompare(b.name)
          : compareBySort(a, b, sortBy) || a.name.localeCompare(b.name),
      );
  }, [pool, printings, search, rarityFilter, setFilter, affinityFilter, category, sortBy]);

  // Copies of a card across all of its arts — what the copy cap counts.
  const totalCopies = (printed: string) =>
    (printings.get(printed) ?? []).reduce((n, art) => n + (copyCounts.get(cardKey(art)) ?? 0), 0);

  const pickerArts = artPickerFor ? (printings.get(artPickerFor) ?? []) : [];
  useEffect(() => {
    if (!artPickerFor) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPicker(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [artPickerFor]);

  const lordChoices = allowedLords.length === 1 ? allowedLords[0] : `${allowedLords.slice(0, -1).join(', ')} or ${allowedLords.at(-1)}`;
  const spellHint =
    category === 'nexusLords'
      ? spellAffinities.length > 0
        ? `Nexus Lords that match this deck: ${lordChoices}.`
        : null
      : category === 'leylines'
        ? null
        : affinity
          ? splashAffinity
            ? `Spells: ${affinity} + ${splashAffinity} (splash) + Prismatic. Remove all ${splashAffinity} cards to splash a different affinity.`
            : `Spells: ${affinity}. Adding a card from another affinity locks it in as your splash — Prismatic cards fit any deck.`
          : spellAffinities.length >= 2
            ? `Spells: ${spellAffinities[0]} + ${spellAffinities[1]} + Prismatic. Your Nexus Lord will need to be ${spellAffinities[0]} or ${spellAffinities[1]}.`
            : spellAffinities.length === 1
              ? `Spells: ${spellAffinities[0]}, plus one more affinity if you add one — Prismatic fits any deck. Your Nexus Lord will need to match one of them.`
              : `No Nexus Lord yet: add cards from up to two affinities (Prismatic fits any deck), then pick a Lord that matches one of them — or pick one now.`;

  return (
    <div className="deck-browser">
      <div className="deck-browser-toolbar">
        <div className="deck-filter-tabs">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab}
              className={`deck-filter-tab${tab === category ? ' active' : ''}`}
              onClick={() => onCategoryChange(tab)}
            >
              {TAB_LABELS[tab]}
            </button>
          ))}
        </div>
        <div className="deck-browser-toolbar-right">
          {category !== 'nexusLords' && (
            <select
              className="deck-sort-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              title="Sort by"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  Sort: {opt.label}
                </option>
              ))}
            </select>
          )}
          <div className="deck-advanced-wrap">
            <button className={`deck-filter-tab${advancedOpen ? ' active' : ''}`} onClick={() => setAdvancedOpen((v) => !v)}>
              Advanced Filters
            </button>
            {advancedOpen && (
              <div className="deck-advanced-panel">
                <div className="deck-advanced-title">Rarity</div>
                <div className="deck-advanced-rarities">
                  {RARITIES.map((r) => (
                    <button
                      key={r}
                      className={`deck-rarity-chip${rarityFilter.has(r) ? ' active' : ''}`}
                      style={{ borderColor: RARITY_COLORS[r] }}
                      onClick={() => toggleRarity(r)}
                    >
                      {r}
                    </button>
                  ))}
                </div>
                <div className="deck-advanced-title deck-advanced-title-spaced">Set</div>
                <div className="deck-advanced-rarities">
                  {SETS.map((s) => (
                    <button key={s} className={`deck-set-chip${setFilter.has(s) ? ' active' : ''}`} onClick={() => toggleSet(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="deck-affinity-filters">
        {AFFINITIES.map((a) => {
          const unavailable = !availableAffinities.has(a);
          return (
            <button
              key={a}
              className={`deck-affinity-chip${affinityFilter.has(a) ? ' active' : ''}${unavailable ? ' unavailable' : ''}`}
              title={a}
              onClick={() => toggleAffinity(a)}
            >
              <img src={affinityIconUrl(a)} alt={a} draggable={false} />
            </button>
          );
        })}
      </div>

      {spellHint && <div className="deck-browser-hint">{spellHint}</div>}

      <div className="deck-browser-grid">
        <ZoneCorners />
        <div className={`deck-browser-grid-scroll${category === 'nexusLords' ? ' deck-browser-grid-lords' : ''}`}>
          {results.length === 0 ? (
            <div className="deck-browser-empty">No cards match.</div>
          ) : (
            results.map((tmpl) => {
              const key = cardKey(tmpl);
              const printed = printedKey(tmpl);
              const artCount = printings.get(printed)?.length ?? 1;
              const count = totalCopies(printed);
              const atCap = tmpl.type !== 'NexusLord' && !isBasicLeyline(tmpl) && count >= MAX_COPIES;
              if (tmpl.type === 'NexusLord') {
                return (
                  <div key={key} className="deck-browser-card-wrap">
                    <NexusLordFlipCard tmpl={tmpl} size="xl" scale={1.3} className="deck-browser-card" onClick={() => onSetNexusLord(tmpl)} />
                  </div>
                );
              }
              const preview = templateToPreviewCard(tmpl, key);
              return (
                <div key={key} className="deck-browser-card-wrap">
                  <CardView
                    card={preview}
                    size="lg"
                    scale={1.4}
                    className={`deck-browser-card${atCap ? ' deck-browser-card-capped' : ''}`}
                    onClick={() => {
                      if (artCount > 1) setPicker({ printed, part: 'main' });
                      else if (!atCap) onAddCard(tmpl, 'main');
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (artCount > 1) setPicker({ printed, part: 'side' });
                      else if (!atCap) onAddCard(tmpl, 'side');
                    }}
                  />
                  {count > 0 && <span className="deck-browser-card-count">×{count}</span>}
                  {artCount > 1 && <span className="deck-browser-art-badge">{artCount} arts</span>}
                </div>
              );
            })
          )}
        </div>
      </div>

      {artPickerFor && pickerArts.length > 0 && (
        <div className="zone-overlay-backdrop" onClick={() => setPicker(null)}>
          <div className="zone-overlay deck-art-picker" onClick={(e) => e.stopPropagation()}>
            <div className="zone-overlay-header">
              <span>
                {pickerArts[0].name} — choose an art for the {picker?.part === 'side' ? 'sideboard' : 'main deck'}
              </span>
              <button onClick={() => setPicker(null)}>Done</button>
            </div>
            <div className="deck-art-picker-grid">
              {pickerArts.map((art, i) => {
                const artKey = cardKey(art);
                const artCopies = copyCounts.get(artKey) ?? 0;
                const capped = !isBasicLeyline(art) && totalCopies(artPickerFor) >= MAX_COPIES;
                return (
                  <div key={artKey} className="deck-art-picker-option">
                    <div className="deck-browser-card-wrap">
                      <CardView
                        card={templateToPreviewCard(art, artKey)}
                        size="lg"
                        scale={1.4}
                        className={`deck-browser-card${capped ? ' deck-browser-card-capped' : ''}`}
                        onClick={() => (capped ? undefined : onAddCard(art, picker?.part ?? 'main'))}
                      />
                      {artCopies > 0 && <span className="deck-browser-card-count">×{artCopies}</span>}
                    </div>
                    <div className="deck-art-picker-controls">
                      <span className="deck-art-picker-label">Art {i + 1}</span>
                      <button onClick={() => onRemoveCard(artKey, picker?.part ?? 'main')} disabled={artCopies === 0} aria-label={`Remove one Art ${i + 1}`}>
                        −
                      </button>
                      <span className="deck-art-picker-count">{artCopies}</span>
                      <button onClick={() => onAddCard(art, picker?.part ?? 'main')} disabled={capped} aria-label={`Add one Art ${i + 1}`}>
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
