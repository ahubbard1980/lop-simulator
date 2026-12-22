import { createRef, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CardTemplate } from '../data/placeholderCards';
import type { Affinity } from '../data/affinities';
import type { Rarity } from '../data/rarity';
import { AFFINITIES } from '../data/affinities';
import { SETS } from '../data/sets';
import { getSpellPool, getLeylinePool, getTokenPool } from '../data/cardPools';
import { NEXUS_LORD_CARDS, type NexusLordOption } from '../data/nexusLordCards';
import { applyDraftsToNexusLords, originalLordName } from '../data/draftCards';
import { cardKey, fuzzyMatch } from '../deck/cardPool';
import { listCardDrafts, saveCardDraft, deleteCardDraft, getCardDraft, updateDraftStatus, cardClassOf, type CardDraft, type PrimaryCardType } from '../net/cardDrafts';
import { listSecondaryTypes, ensureSecondaryTypes } from '../net/secondaryTypes';
import { listCardFrames, findCardFrame, type CardFrame } from '../net/cardFrames';
import { listRarityEmblems, type RarityEmblem } from '../net/rarityEmblems';
import { iconTraits, listCardIcons, type CardIcon } from '../net/cardIcons';
import { loadAllNlStatIcons } from '../net/nlStatIcons';
import { loadNlRulesBoxImage } from '../net/nlRulesBoxes';
import { uploadAsset, getAssetUrl } from '../net/storageAssets';
import {
  listTextLayoutOverrides,
  listAffinityTextLayoutOverrides,
  saveTextFieldGeometry,
  saveAffinityTextFieldGeometry,
} from '../net/cardTextLayout';
import { getRarityEmblemLayoutOverride } from '../net/rarityEmblemLayout';
import { listCopyrightTextSettings } from '../net/copyrightText';
import {
  getArtSafeArea,
  loadImage,
  setTextLayoutOverrides,
  setAffinityTextLayoutOverrides,
  setRarityEmblemLayoutOverride,
  updateTextLayoutOverride,
  updateAffinityTextLayoutOverride,
  getTextFieldGeometry,
  affinityTextLayoutKey,
  DEFAULT_LINE_HEIGHT_RATIO,
  computeIconTrim,
  MAX_NL_RULES_BOXES,
  NL_RULES_BOX_X,
  NL_RULES_BOX_W,
  DEFAULT_NL_RULES_BOX_H,
  nlRulesBoxFootprint,
  nlRulesBoxSpacing,
  type TextFieldName,
  type IconImages,
  type NexusLordStatIcons,
  type NlRulesBox,
} from '../cardEditor/compositor';
import { buildCardFields, isNexusLordDraft, nlDraftSide, resolveCopyrightText, downloadDrafts, renderAndUploadDraft, type DownloadFormat } from '../cardEditor/download';
import { CardEditorCanvas, MIN_ZOOM } from './CardEditorCanvas';
import { CardFrameLibrary } from './CardFrameLibrary';
import { RarityEmblemLibrary } from './RarityEmblemLibrary';
import { TextLayoutEditor } from './TextLayoutEditor';
import { IconLibrary } from './IconLibrary';
import { useAuthStore } from '../net/authStore';
import { isAdmin } from '../net/adminGate';

// The designer's real Primary Type taxonomy (see cardDrafts.ts's
// PrimaryCardType), split by which of the "Cards" / "Leylines" / "Tokens" /
// "Nexus Lords" browse sections each type belongs to — they're templated
// differently (no cost/power/toughness on Leylines; a whole different
// full-bleed layout for Nexus Lords) so each gets its own tab, own filtered
// browse list, and own default type for "+ New Card" — see CardEditor()'s
// sectionTypes/sectionLabel/sectionDefaultType. Leylines and Tokens still
// share the generic edit form/frame-class resolution as a stopgap until
// reference card art settles what fields each actually needs; Nexus Lords
// already have their own form fields and frame class.
const SPELL_TYPES: PrimaryCardType[] = [
  'Creature',
  'Champion Creature',
  'Ancient Creature',
  'Chant',
  'Enchantment',
  'Ancient Enchantment',
  'Relic',
  'Ancient Relic',
];
const LEYLINE_TYPES: PrimaryCardType[] = ['Basic Leyline', 'Imbued Leyline'];
const TOKEN_TYPES: PrimaryCardType[] = ['Creature - Token', 'Token'];

// Draft workflow badges — 'draft' (WIP) -> 'ready' (finished, awaiting
// publish) -> 'published' (in the game once `npm run sync-cards` runs).
const STATUS_BADGES: Record<CardDraft['status'], string> = {
  draft: 'Draft',
  ready: 'Ready',
  published: 'Published',
};

// Power/toughness accept "X" (X/X tokens) as well as numbers, so their
// inputs are free text: numeric entries stay numbers (matching how every
// pre-existing draft stored them), a lone x is normalized to uppercase so
// the printed badge is consistent, anything else (e.g. "X+1", "*") is kept
// as typed, and blank clears the field.
function parsePtValue(raw: string): number | string | undefined {
  const value = raw.trim();
  if (value === '') return undefined;
  if (/^-?\d+$/.test(value)) return Number(value);
  if (/^x$/i.test(value)) return 'X';
  return value;
}
// Nexus Lords get a real section too — both faces: 'Nexus Lord' is the
// front (name plate, Int/Ldr/Health circles, bottom rules plaque, floating
// boxes) and 'Nexus Lord Back' the ascended side (same shape),
// each rendered against its own full-bleed frame class (see cardClassOf /
// compositor.ts's nl*/nlb* fields). Each face is its own draft.
const NEXUS_LORD_TYPES: PrimaryCardType[] = ['Nexus Lord', 'Nexus Lord Back'];
type NlSide = 'front' | 'back';

// Drafts for a lord's face link back to the live NexusLordOption via this
// key — same "<affinity>::<name>" convention as cardKey(), with a
// "::front"/"::back" suffix so the two faces are separate drafts of one lord.
// A renamed lord keeps its first name in the key (Aelorian, Silverdawn
// Marshall became Marshal): the key is its drafts' identity, so it never changes.
function nexusLordDraftKey(lord: NexusLordOption, side: NlSide): string {
  return `${lord.affinity}::${originalLordName(lord.name)}::${side}`;
}

function draftFromNexusLord(lord: NexusLordOption, key: string, side: NlSide): CardDraft {
  const face = side === 'back' ? lord.back : lord.front;
  return {
    id: crypto.randomUUID(),
    cardKey: key,
    name: lord.name,
    type: side === 'back' ? 'Nexus Lord Back' : 'Nexus Lord',
    secondaryTypes: [],
    affinity: lord.affinity,
    set: lord.set,
    rulesText: face.rulesText,
    intelligence: face.intelligence,
    leadership: face.leadership,
    health: face.health,
    nlRulesBoxes: [],
    showFlavorText: true,
    artOffsetX: 0,
    artOffsetY: 0,
    artScale: 1,
    status: 'draft',
  };
}

// Floating-box positions are fully DERIVED, never hand-placed: boxes are
// right-anchored at a fixed width and stack upward from just above the
// bottom rules plaque (reading its *current* tunable position) at a fixed
// gap — the first box's bottom sits on the plaque gap, each later box's
// bottom sits on the previous box's top. Only each box's height (and text)
// is its own; this recomputes every x/y/w from those heights, and runs on
// every mutation and on draft load, so even a draft saved under the older
// free-drag scheme snaps into the derived layout.
function layoutNlRulesBoxes(boxes: NlRulesBox[], side: NlSide, affinity: Affinity): NlRulesBox[] {
  // The plaque's banner ornament starts a bit above its text box — each
  // face stacks off its own plaque field, honoring any per-affinity
  // override of the plaque's position. The horizontal footprint is also
  // affinity-aware (see nlRulesBoxFootprint — wider where border art
  // intrudes further into the card).
  const plaqueTop = getTextFieldGeometry(side === 'back' ? 'nlbRulesText' : 'nlRulesText', affinity).y - 18;
  const footprint = nlRulesBoxFootprint(affinity);
  const { gap } = nlRulesBoxSpacing(affinity);
  // Admin-nudged per-affinity anchor offset (the "Stack anchor" ▲▼ control
  // in the Floating Rules Boxes editor) — positive = stack sits lower.
  const anchorOffset = getTextFieldGeometry(side === 'back' ? 'nlbBoxAnchor' : 'nlBoxAnchor', affinity).y;
  let bottom = plaqueTop - gap + anchorOffset;
  return boxes.map((box) => {
    const laidOut: NlRulesBox = { ...box, x: footprint.x, w: footprint.w, y: bottom - box.h };
    bottom = laidOut.y - gap;
    return laidOut;
  });
}

// NL drafts normalize their boxes through the derived layout on load —
// non-NL drafts pass through untouched.
function normalizeDraftBoxes(draft: CardDraft): CardDraft {
  if (!isNexusLordDraft(draft) || draft.nlRulesBoxes.length === 0) return draft;
  return { ...draft, nlRulesBoxes: layoutNlRulesBoxes(draft.nlRulesBoxes, nlDraftSide(draft), draft.affinity) };
}

// The live CardTemplate pool (src/data/*Cards.ts) still uses the engine's
// older CardType + a separate rarity field — this is the deterministic
// mapping from that shape onto the designer's real taxonomy above, used
// both to populate a draft from a live card and to filter/label the browse
// list. A basic Leyline prints no rarity emblem at all; every other
// Leyline does, which is what actually distinguishes Basic from Imbued.
function primaryTypeOf(tmpl: CardTemplate): PrimaryCardType {
  switch (tmpl.type) {
    case 'Champion':
      return 'Champion Creature';
    case 'Ancient':
      return 'Ancient Creature';
    case 'Token':
      return 'Creature - Token';
    case 'Leyline':
      return tmpl.rarity === undefined ? 'Basic Leyline' : 'Imbued Leyline';
    default:
      return tmpl.type as PrimaryCardType;
  }
}

// Multi-value tag picker: type-to-search existing suggestions (loaded from
// the secondary_types table — see net/secondaryTypes.ts — seeded from a
// scan of existing rules text/token names, NOT an authoritative or complete
// taxonomy; most cards' secondary type isn't recoverable from existing data
// at all, so assigning these accurately is real design work that happens
// per-card through this editor) or add a brand-new value on Enter/comma —
// that new value gets persisted to the shared table on save (see
// handleSave's ensureSecondaryTypes call) so it becomes a selectable
// suggestion for every later card too. Chips are
// individually removable. A native <datalist> gets keyboard-accessible
// autocomplete for free, no custom dropdown-positioning code needed.
function TagInput({ value, onChange, suggestions }: { value: string[]; onChange: (tags: string[]) => void; suggestions: string[] }) {
  const [text, setText] = useState('');
  const listId = useId();

  const commit = (raw: string) => {
    const tag = raw.trim();
    if (!tag || value.includes(tag)) {
      setText('');
      return;
    }
    onChange([...value, tag]);
    setText('');
  };

  const removeTag = (tag: string) => onChange(value.filter((t) => t !== tag));

  return (
    <div className="card-editor-tag-input">
      {value.map((tag) => (
        <span key={tag} className="card-editor-tag-chip">
          {tag}
          <button type="button" onClick={() => removeTag(tag)} aria-label={`Remove ${tag}`}>
            ×
          </button>
        </span>
      ))}
      <input
        className="card-editor-tag-text"
        list={listId}
        value={text}
        placeholder={value.length === 0 ? 'Elf, Sigil, Ritual…' : 'Add another…'}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            commit(text);
          } else if (e.key === 'Backspace' && text === '' && value.length > 0) {
            removeTag(value[value.length - 1]);
          }
        }}
        onBlur={() => commit(text)}
      />
      <datalist id={listId}>
        {suggestions
          .filter((s) => !value.includes(s))
          .map((s) => (
            <option key={s} value={s} />
          ))}
      </datalist>
    </div>
  );
}

const RARITIES: Rarity[] = ['Common', 'Uncommon', 'Rare', 'Epic'];
// 'None' covers cards that print no rarity emblem at all (basic Leylines, Tokens).
const RARITY_FILTER_OPTIONS: (Rarity | 'None')[] = [...RARITIES, 'None'];

function toggleInSet<T>(set: Set<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

// One faceted filter: any number of options can be active at once (OR
// within the facet), combined with every other facet's selection (AND
// across facets) — e.g. Affinity=Arcane + Type=Creature shows just Arcane
// creatures, matching how the admin actually wants to narrow the list.
// Collapsed into a dropdown (button + checkbox popover) rather than an
// always-expanded chip row, so four of these fit in one compact line
// instead of sprawling across several — `open` is owned by the caller so
// only one dropdown among several is ever expanded at a time.
function FilterDropdown<T extends string>({
  label,
  options,
  selected,
  onToggle,
  open,
  onOpenChange,
}: {
  label: string;
  options: readonly T[];
  selected: Set<T>;
  onToggle: (value: T) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <div className="card-editor-filter-dropdown">
      <button type="button" className="card-editor-filter-dropdown-btn" onClick={() => onOpenChange(!open)}>
        {label}
        {selected.size > 0 ? ` (${selected.size})` : ''} ▾
      </button>
      {open && (
        <div className="card-editor-filter-dropdown-panel">
          {options.map((opt) => (
            <label key={opt} className="card-editor-filter-dropdown-option">
              <input type="checkbox" checked={selected.has(opt)} onChange={() => onToggle(opt)} />
              {opt}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

interface GroupedIcons {
  ungrouped: CardIcon[];
  categories: Map<string, CardIcon[]>;
}

// The WYSIWYG editing toolbar for any rules-text-capable field — italic
// markers, icon tag insertion (with the inline number prompt for
// "takes a value" icons), category dropdowns. One instance per textarea:
// the core Rules Text field and each floating rules box all get their own,
// each keeping its own dropdown/prompt state and inserting at its own
// textarea's cursor. All of these fields share the same markup language
// (see compositor.ts's tokenizeRulesText), so the toolbar is identical
// everywhere it appears. `children` renders trailing extras that only some
// instances need (the core field's Spacing slider).
function RulesTextToolbar({
  value,
  onChange,
  textareaRef,
  groupedIcons,
  iconImages,
  showNoIconsHint,
  children,
}: {
  value: string;
  onChange: (next: string) => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  groupedIcons: GroupedIcons;
  iconImages: IconImages;
  showNoIconsHint: boolean;
  children?: React.ReactNode;
}) {
  // Set when a "takes a value" icon (e.g. a resonance cost pip) was just
  // clicked — shows an inline prompt for the number instead of inserting
  // the tag immediately. See CardIcon.hasValue.
  const [pendingValueIcon, setPendingValueIcon] = useState<CardIcon | null>(null);
  const [pendingValue, setPendingValue] = useState('');
  // Which category dropdown (if any) is currently open. Only one at a time.
  const [openIconCategory, setOpenIconCategory] = useState<string | null>(null);

  // Inserts a {key} (or {key:value}) tag at the textarea's current cursor
  // position rather than always appending — falls back to appending if the
  // textarea ref isn't mounted yet.
  const insertIconTag = (key: string, tagValue?: string) => {
    const tag = tagValue ? `{${key}:${tagValue}}` : `{${key}}`;
    const el = textareaRef.current;
    if (!el) {
      onChange(`${value}${tag}`);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    onChange(value.slice(0, start) + tag + value.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + tag.length;
      el.setSelectionRange(pos, pos);
    });
  };

  // Plain icons insert immediately; "takes a value" icons open the inline
  // prompt so the number can be collected first.
  const handleIconClick = (icon: CardIcon) => {
    setOpenIconCategory(null);
    if (icon.hasValue) {
      setPendingValueIcon(icon);
      setPendingValue('');
    } else {
      insertIconTag(icon.key);
    }
  };

  const confirmPendingValue = () => {
    if (!pendingValueIcon) return;
    insertIconTag(pendingValueIcon.key, pendingValue.trim() || undefined);
    setPendingValueIcon(null);
    setPendingValue('');
  };

  // Wraps the current selection in *italic markers* (see compositor.ts's
  // tokenizeRulesText — a pair of * toggles italic on/off for the words
  // between them). With no selection, inserts an empty ** pair and drops
  // the cursor between them so typing continues in italic.
  const toggleItalicSelection = () => {
    const el = textareaRef.current;
    if (!el) {
      onChange(`${value}**`);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const selected = value.slice(start, end);
    onChange(value.slice(0, start) + `*${selected}*` + value.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      if (start === end) el.setSelectionRange(start + 1, start + 1);
      else el.setSelectionRange(start, end + 2);
    });
  };

  return (
    <div className="card-editor-icon-toolbar">
      <button type="button" className="card-editor-italic-btn" title="Italicize selection" onClick={toggleItalicSelection}>
        I
      </button>
      {groupedIcons.ungrouped.map((icon) => (
        <button
          key={icon.id}
          type="button"
          className="card-editor-icon-toolbar-btn"
          title={icon.hasValue ? `Insert {${icon.key}:value}` : `Insert {${icon.key}}`}
          onClick={() => handleIconClick(icon)}
        >
          {iconImages[icon.key] && <img src={iconImages[icon.key].image.src} alt={icon.key} />}
        </button>
      ))}
      {Array.from(groupedIcons.categories.entries()).map(([category, categoryIcons]) => (
        <div key={category} className="card-editor-icon-category">
          <button
            type="button"
            className="card-editor-icon-category-btn"
            onClick={() => setOpenIconCategory((prev) => (prev === category ? null : category))}
          >
            {category} ▾
          </button>
          {openIconCategory === category && (
            <div className="card-editor-icon-category-dropdown">
              {categoryIcons.map((icon) => (
                <button
                  key={icon.id}
                  type="button"
                  className="card-editor-icon-toolbar-btn"
                  title={icon.hasValue ? `Insert {${icon.key}:value}` : `Insert {${icon.key}}`}
                  onClick={() => handleIconClick(icon)}
                >
                  {iconImages[icon.key] && <img src={iconImages[icon.key].image.src} alt={icon.key} />}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
      {showNoIconsHint && <span className="card-editor-icon-toolbar-empty">No icons uploaded yet — see the Icons tab.</span>}
      {pendingValueIcon && (
        <span className="card-editor-icon-value-prompt">
          Value for {`{${pendingValueIcon.key}}`}
          <input
            autoFocus
            type="text"
            inputMode="numeric"
            value={pendingValue}
            onChange={(e) => setPendingValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                confirmPendingValue();
              } else if (e.key === 'Escape') {
                setPendingValueIcon(null);
                setPendingValue('');
              }
            }}
          />
          <button type="button" className="card-editor-filter-clear" onClick={confirmPendingValue}>
            Insert
          </button>
          <button type="button" className="card-editor-filter-clear" onClick={() => setPendingValueIcon(null)}>
            Cancel
          </button>
        </span>
      )}
      {children}
    </div>
  );
}

// Every printed spell/Leyline/Token across all six affinities, keyed the
// same way the deck builder keys cards (see cardKey in deck/cardPool.ts) —
// this editor's "live" browse list, separate from getUniversalCardIndex()
// since that one also includes Nexus Lords, which are out of scope here.
function buildLiveIndex(): Map<string, CardTemplate> {
  // Merged pools (static + published-draft snapshot). This MUST include the
  // drafts: a card re-homed to a new affinity or renamed exists only as a
  // draft under a new key, so browsing static-only would HIDE it and show
  // the stale original under its old affinity (the 2026-09-14 regression
  // that made re-homed cards look deleted). The merge also drops a static
  // card that a draft has relocated (see draftCards.ts's withoutRelocated),
  // so nothing double-shows from that. Null-key brand-new drafts are the
  // one thing the merge appends that also appear in the New Cards section;
  // liveList filters those out so they aren't listed twice.
  const all: CardTemplate[] = [...AFFINITIES.flatMap((a) => [...getSpellPool(a), ...getLeylinePool(a)]), ...getTokenPool()];
  return new Map(all.map((c) => [cardKey(c), c]));
}

// Generated client-side (not left blank for the DB to assign) so a brand
// new draft has a stable identity — and therefore a stable art storage path
// (art/${id}.png) — from the moment it's created, before it's ever been
// saved. saveCardDraft's upsert accepts a client-supplied id on first
// insert, so this becomes the row's real id once actually saved.
function draftFromTemplate(tmpl: CardTemplate, key: string): CardDraft {
  return {
    id: crypto.randomUUID(),
    // An alternate printing's deck key ("…::art-…") is not a card identity —
    // never let it become one; such a card always has its own draft anyway.
    cardKey: tmpl.artId ? null : key,
    name: tmpl.name,
    type: primaryTypeOf(tmpl),
    secondaryTypes: [],
    nlRulesBoxes: [],
    affinity: tmpl.affinity,
    cost: tmpl.cost,
    power: tmpl.power,
    toughness: tmpl.toughness,
    rarity: tmpl.rarity,
    set: tmpl.set,
    entersReady: tmpl.entersReady,
    rulesText: tmpl.rulesText,
    flavorText: tmpl.flavorText,
    showFlavorText: true,
    artOffsetX: 0,
    artOffsetY: 0,
    artScale: 1,
    status: 'draft',
  };
}

function blankDraft(type: PrimaryCardType = 'Creature'): CardDraft {
  return {
    id: crypto.randomUUID(),
    cardKey: null,
    name: '',
    type,
    secondaryTypes: [],
    nlRulesBoxes: [],
    affinity: 'Primal',
    showFlavorText: true,
    artOffsetX: 0,
    artOffsetY: 0,
    artScale: 1,
    status: 'draft',
  };
}

// "{Primary Type} - {secondary types joined}" for the type-line band under
// the art — see CARD_LAYOUT.typeLine and CardTextFields.typeLine. No " - "
// at all when there are no secondary types yet.
export function CardEditor() {
  const user = useAuthStore((s) => s.user);
  const liveIndex = useMemo(() => buildLiveIndex(), []);

  const [view, setView] = useState<'cards' | 'leylines' | 'tokens' | 'nexusLords' | 'frames' | 'emblems' | 'textLayout' | 'icons'>('cards');
  const [drafts, setDrafts] = useState<CardDraft[]>([]);
  const [secondaryTypeOptions, setSecondaryTypeOptions] = useState<string[]>([]);
  const [frames, setFrames] = useState<CardFrame[]>([]);
  const [rarityEmblems, setRarityEmblems] = useState<RarityEmblem[]>([]);
  const [cardIcons, setCardIcons] = useState<CardIcon[]>([]);
  // Every uploaded icon, pre-loaded once (not per-keystroke/render) — see
  // compositor.ts's {key} tag resolution in wrapAndFitText. Reused as-is by
  // the live preview, "Mark Ready" export, and Download.
  const [iconImages, setIconImages] = useState<IconImages>({});
  // The Nexus Lord templates' stat icons, one full set per face (front and
  // back use different icon art), loaded once per fetch same as iconImages
  // — see net/nlStatIcons.ts. The face being edited picks its set.
  const [nlStatIconSets, setNlStatIconSets] = useState<Record<NlSide, NexusLordStatIcons>>({ front: {}, back: {} });
  // The floating ability boxes' banner image for the currently-edited
  // draft's affinity (front side) — see net/nlRulesBoxes.ts.
  const [nlRulesBoxImage, setNlRulesBoxImage] = useState<HTMLImageElement | null>(null);
  // Keyed by set name, plus DEFAULT_COPYRIGHT_SET_KEY for the global
  // fallback — see resolveCopyrightText below and net/copyrightText.ts.
  const [copyrightSettings, setCopyrightSettings] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [affinityFilter, setAffinityFilter] = useState<Set<Affinity>>(new Set());
  const [typeFilter, setTypeFilter] = useState<Set<PrimaryCardType>>(new Set());
  const [rarityFilter, setRarityFilter] = useState<Set<Rarity | 'None'>>(new Set());
  const [setFilter, setSetFilter] = useState<Set<string>>(new Set());
  // Which filter dropdown (if any) is currently open — see FilterDropdown;
  // only one open at a time.
  const [openFilter, setOpenFilter] = useState<'affinity' | 'type' | 'rarity' | 'set' | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [editing, setEditing] = useState<CardDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingArt, setUploadingArt] = useState(false);
  const [markingReady, setMarkingReady] = useState(false);
  // Draft ids ticked in the list for a bulk "Publish Selected" — only rows
  // that actually have a draft offer a checkbox (a live card with no draft
  // has nothing to publish; its data is already in the static files).
  const [publishSelection, setPublishSelection] = useState<Set<string>>(new Set());
  const [artImageUrl, setArtImageUrl] = useState<string | null>(null);
  const [frameImageUrl, setFrameImageUrl] = useState<string | null>(null);
  const [rarityEmblemImageUrl, setRarityEmblemImageUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [downloadFormat, setDownloadFormat] = useState<DownloadFormat>('png');
  const [downloadSet, setDownloadSet] = useState<string>(SETS[0]);
  const [downloadAffinity, setDownloadAffinity] = useState<Affinity>(AFFINITIES[0]);
  const [downloading, setDownloading] = useState(false);
  // Rules Text's own line-spacing shortcut — a quicker path to the same
  // global override the Text Layout tab's per-field slider edits, exposed
  // right where the admin is actually typing instead of requiring a tab
  // switch. Applies to both rulesText and its flavor-hidden expanded
  // variant together, since they're really "the same field" to the admin.
  const [rulesLineHeight, setRulesLineHeight] = useState(DEFAULT_LINE_HEIGHT_RATIO);
  const rulesLineHeightSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      listCardDrafts(),
      listSecondaryTypes(),
      listCardFrames(),
      listRarityEmblems(),
      // Caught locally, not left to reject the shared Promise.all — the
      // card_icons table is newer than the rest of this fetch group, so a
      // not-yet-migrated DB shouldn't take down cards/frames/emblems too;
      // it should just mean "no icons yet" (same as an empty table).
      listCardIcons().catch(() => [] as CardIcon[]),
      listTextLayoutOverrides(),
      listAffinityTextLayoutOverrides(),
      getRarityEmblemLayoutOverride(),
      listCopyrightTextSettings(),
    ])
      .then(([d, types, f, e, icons, textOverrides, affinityTextOverrides, rarityEmblemLayout, copyrightRows]) => {
        if (cancelled) return;
        setDrafts(d);
        setSecondaryTypeOptions(types);
        setFrames(f);
        setRarityEmblems(e);
        setCardIcons(icons);
        void loadIconImages(icons).then((map) => {
          if (!cancelled) setIconImages(map);
        });
        void loadAllNlStatIcons().then((statIconSets) => {
          if (!cancelled) setNlStatIconSets(statIconSets);
        });
        // Applied to compositor.ts's shared module state so every render —
        // this Cards tab's preview, Mark Ready's export — picks up whatever
        // was nudged/saved on the Text Layout tab, not just that tab itself.
        const overrideMap: Partial<Record<TextFieldName, { x: number; y: number; w: number; h: number; lineHeightRatio?: number }>> = {};
        textOverrides.forEach((o) => {
          overrideMap[o.fieldName] = { x: o.x, y: o.y, w: o.w, h: o.h, lineHeightRatio: o.lineHeightRatio };
        });
        setTextLayoutOverrides(overrideMap);
        setRulesLineHeight(getTextFieldGeometry('rulesText').lineHeightRatio ?? DEFAULT_LINE_HEIGHT_RATIO);
        const affinityOverrideMap: Partial<
          Record<string, { x: number; y: number; w: number; h: number; lineHeightRatio?: number }>
        > = {};
        affinityTextOverrides.forEach((o) => {
          affinityOverrideMap[affinityTextLayoutKey(o.fieldName, o.affinity)] = {
            x: o.x,
            y: o.y,
            w: o.w,
            h: o.h,
            lineHeightRatio: o.lineHeightRatio,
          };
        });
        setAffinityTextLayoutOverrides(affinityOverrideMap);
        setRarityEmblemLayoutOverride(rarityEmblemLayout);
        const copyrightMap: Record<string, string> = {};
        copyrightRows.forEach((r) => {
          copyrightMap[r.setName] = r.text;
        });
        setCopyrightSettings(copyrightMap);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Could not load drafts.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const artFileInputRef = useRef<HTMLInputElement>(null);
  const rulesTextareaRef = useRef<HTMLTextAreaElement>(null);
  // One stable ref per possible floating-box textarea (allocated up front
  // for the max, since hooks can't be created per-box dynamically) — each
  // box's own RulesTextToolbar inserts at its own textarea's cursor.
  const nlBoxTextareaRefs = useRef(Array.from({ length: MAX_NL_RULES_BOXES }, () => createRef<HTMLTextAreaElement>()));

  // Loads every uploaded icon's actual pixels once per fetch (not per
  // render) — see compositor.ts's {key} tag resolution. Also computes each
  // icon's trimmed (non-transparent) bounds once here rather than per
  // render, since it's a pixel scan. Reused as-is for the toolbar
  // thumbnails (via the loaded Image's own .src) and for renderCard's
  // iconImages input.
  const loadIconImages = async (icons: CardIcon[]): Promise<IconImages> => {
    const pairs = await Promise.all(
      icons.map(async (icon) => {
        const url = await getAssetUrl(icon.storagePath);
        if (!url) return null;
        try {
          const image = await loadImage(url);
          return [
            icon.key,
            {
              image,
              trim: computeIconTrim(image),
              valueColor: icon.valueColor,
              yNudge: icon.yNudge,
              sizeScale: icon.sizeScale,
              ...iconTraits(icon),
            },
          ] as const;
        } catch {
          return null;
        }
      }),
    );
    const map: IconImages = {};
    pairs.forEach((pair) => {
      if (pair) map[pair[0]] = pair[1];
    });
    return map;
  };

  // Icons sharing a CardIcon.category (e.g. multiple "Action" or "Ascended"
  // variants) collapse into one dropdown in the toolbar instead of each
  // getting their own button — keeps the bar from sprawling once an icon
  // set has many variants. Uncategorized icons stay as individual buttons,
  // in their original (key-sorted) order.
  const groupedIcons = useMemo(() => {
    const categories = new Map<string, CardIcon[]>();
    const ungrouped: CardIcon[] = [];
    cardIcons.forEach((icon) => {
      const cat = icon.category?.trim();
      // The affinity-colored Ultimate scrolls aren't typed themselves:
      // {ultimate:N} picks the card's own (compositor.ts withAffinityIcons).
      if (cat?.toLowerCase() === 'ultimate') return;
      if (cat) {
        if (!categories.has(cat)) categories.set(cat, []);
        categories.get(cat)!.push(icon);
      } else {
        ungrouped.push(icon);
      }
    });
    return { ungrouped, categories };
  }, [cardIcons]);

  // Applies to both rulesText and its flavor-hidden expanded variant
  // together (see drawCardText — only one of the two is ever actually
  // drawn, depending on Show Flavor Text, so they should always agree).
  // Updates the live preview immediately via updateTextLayoutOverride
  // (patches just these two fields, leaving every other field's already-
  // loaded override alone — unlike setTextLayoutOverrides, which replaces
  // the whole set), and debounces the actual DB write same as everywhere else.
  const updateRulesLineHeight = (value: number) => {
    setRulesLineHeight(value);
    (['rulesText', 'rulesTextExpanded'] as const).forEach((field) => {
      const geo = getTextFieldGeometry(field);
      updateTextLayoutOverride(field, { x: geo.x, y: geo.y, w: geo.w, h: geo.h, lineHeightRatio: value });
    });
    if (rulesLineHeightSaveRef.current) clearTimeout(rulesLineHeightSaveRef.current);
    rulesLineHeightSaveRef.current = setTimeout(() => {
      (['rulesText', 'rulesTextExpanded'] as const).forEach((field) => {
        void saveTextFieldGeometry(field, getTextFieldGeometry(field));
      });
    }, 600);
  };

  useEffect(
    () => () => {
      if (rulesLineHeightSaveRef.current) clearTimeout(rulesLineHeightSaveRef.current);
    },
    [],
  );

  // Which uploaded frame applies to the card currently being edited —
  // creature vs non-creature frames differ (the P/T badge), leylines/tokens
  // have dedicated classes (falling back to the general frames until their
  // own are uploaded — see findCardFrame), and Nexus Lords use their own
  // full-bleed class entirely, so the class is derived from the draft's
  // Primary Type; rarity plays no part in which frame is used (see
  // resolvedEmblem below for how rarity is represented instead). See
  // CardFrameLibrary.tsx for how frames get uploaded/saved.
  const resolvedFrame = useMemo(() => {
    if (!editing) return null;
    return findCardFrame(frames, editing.affinity, cardClassOf(editing.type));
  }, [frames, editing?.affinity, editing?.type]);

  useEffect(() => {
    let cancelled = false;
    setFrameImageUrl(null);
    if (!resolvedFrame) return;
    getAssetUrl(resolvedFrame.storagePath)
      .then((url) => {
        if (!cancelled) setFrameImageUrl(url);
      })
      .catch(() => {
        if (!cancelled) setFrameImageUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedFrame]);

  // The rarity emblem is set+rarity keyed, not affinity-keyed — cards with
  // no rarity (basic Leylines, Tokens) print no emblem at all, so this is
  // null whenever editing.rarity is unset — and Nexus Lords never print
  // one regardless (the full-bleed template has no slot for it). See
  // rarityEmblems.ts.
  const resolvedEmblem = useMemo(() => {
    if (!editing || isNexusLordDraft(editing)) return null;
    if (!editing.rarity || !editing.set) return null;
    return rarityEmblems.find((e) => e.set === editing.set && e.rarity === editing.rarity) ?? null;
  }, [rarityEmblems, editing]);

  useEffect(() => {
    let cancelled = false;
    setRarityEmblemImageUrl(null);
    if (!resolvedEmblem) return;
    getAssetUrl(resolvedEmblem.storagePath)
      .then((url) => {
        if (!cancelled) setRarityEmblemImageUrl(url);
      })
      .catch(() => {
        if (!cancelled) setRarityEmblemImageUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedEmblem]);

  // The floating-box banner is affinity+face-keyed — reload when the edited
  // draft's affinity or face changes, clear for non-NL drafts.
  const editingIsNexusLord = editing ? isNexusLordDraft(editing) : false;
  const editingNlSide = editing && editingIsNexusLord ? nlDraftSide(editing) : null;
  useEffect(() => {
    let cancelled = false;
    setNlRulesBoxImage(null);
    if (!editingNlSide || !editing?.affinity) return;
    loadNlRulesBoxImage(editing.affinity, editingNlSide).then((img) => {
      if (!cancelled) setNlRulesBoxImage(img);
    });
    return () => {
      cancelled = true;
    };
  }, [editingNlSide, editing?.affinity]);

  useEffect(() => {
    let cancelled = false;
    setArtImageUrl(null);
    if (!editing?.artStoragePath) return;
    getAssetUrl(editing.artStoragePath)
      .then((url) => {
        if (!cancelled) setArtImageUrl(url);
      })
      .catch(() => {
        if (!cancelled) setArtImageUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [editing?.artStoragePath]);

  // Frames/emblems can be edited on their own tabs (nudge, upload, etc.) —
  // refetch whenever one of the list+form sections (Cards/Leylines/Tokens)
  // becomes active rather than relying on the tab button's own click handler
  // to remember to do it, so switching back here by any path always
  // reflects whatever was just saved elsewhere.
  useEffect(() => {
    if (view !== 'cards' && view !== 'leylines' && view !== 'tokens' && view !== 'nexusLords') return;
    let cancelled = false;
    Promise.all([
      listCardFrames(),
      listRarityEmblems(),
      // Caught locally, not left to reject the shared Promise.all — the
      // card_icons table is newer than the rest of this fetch group, so a
      // not-yet-migrated DB shouldn't take down cards/frames/emblems too;
      // it should just mean "no icons yet" (same as an empty table).
      listCardIcons().catch(() => [] as CardIcon[]),
      listTextLayoutOverrides(),
      listAffinityTextLayoutOverrides(),
      getRarityEmblemLayoutOverride(),
      listCopyrightTextSettings(),
    ])
      .then(([f, e, icons, textOverrides, affinityTextOverrides, rarityEmblemLayout, copyrightRows]) => {
        if (cancelled) return;
        setFrames(f);
        setRarityEmblems(e);
        setCardIcons(icons);
        void loadIconImages(icons).then((map) => {
          if (!cancelled) setIconImages(map);
        });
        void loadAllNlStatIcons().then((statIconSets) => {
          if (!cancelled) setNlStatIconSets(statIconSets);
        });
        const overrideMap: Partial<Record<TextFieldName, { x: number; y: number; w: number; h: number; lineHeightRatio?: number }>> = {};
        textOverrides.forEach((o) => {
          overrideMap[o.fieldName] = { x: o.x, y: o.y, w: o.w, h: o.h, lineHeightRatio: o.lineHeightRatio };
        });
        setTextLayoutOverrides(overrideMap);
        setRulesLineHeight(getTextFieldGeometry('rulesText').lineHeightRatio ?? DEFAULT_LINE_HEIGHT_RATIO);
        const affinityOverrideMap: Partial<
          Record<string, { x: number; y: number; w: number; h: number; lineHeightRatio?: number }>
        > = {};
        affinityTextOverrides.forEach((o) => {
          affinityOverrideMap[affinityTextLayoutKey(o.fieldName, o.affinity)] = {
            x: o.x,
            y: o.y,
            w: o.w,
            h: o.h,
            lineHeightRatio: o.lineHeightRatio,
          };
        });
        setAffinityTextLayoutOverrides(affinityOverrideMap);
        setRarityEmblemLayoutOverride(rarityEmblemLayout);
        const copyrightMap: Record<string, string> = {};
        copyrightRows.forEach((r) => {
          copyrightMap[r.setName] = r.text;
        });
        setCopyrightSettings(copyrightMap);
      })
      .catch(() => {
        /* keep showing the last-known lists if the refresh fails */
      });
    return () => {
      cancelled = true;
    };
  }, [view]);

  // Second gate on top of App.tsx only rendering the nav button for the
  // admin — the real boundary is the card_drafts RLS policy (see
  // SUPABASE_SETUP.md), this is just defense in depth.
  if (!isAdmin(user)) {
    return <div className="card-editor-denied">Not authorized.</div>;
  }

  // Cards/Leylines/Tokens/Nexus Lords are four separate browse sections
  // sharing this same list+form JSX (see SPELL_TYPES/LEYLINE_TYPES/
  // TOKEN_TYPES/NEXUS_LORD_TYPES above) — this is the one seam that
  // parameterizes it per section. Falls back to SPELL_TYPES for any other
  // view value (frames/emblems/etc. don't render this JSX at all, so it's
  // unused there).
  const sectionTypes: PrimaryCardType[] =
    view === 'leylines' ? LEYLINE_TYPES : view === 'tokens' ? TOKEN_TYPES : view === 'nexusLords' ? NEXUS_LORD_TYPES : SPELL_TYPES;
  const sectionLabel = view === 'leylines' ? 'Leylines' : view === 'tokens' ? 'Tokens' : view === 'nexusLords' ? 'Nexus Lords' : 'Cards';
  const sectionDefaultType: PrimaryCardType =
    view === 'leylines' ? 'Basic Leyline' : view === 'tokens' ? 'Creature - Token' : view === 'nexusLords' ? 'Nexus Lord' : 'Creature';

  const draftsByCardKey = useMemo(() => {
    const m = new Map<string, CardDraft>();
    // Primary index: the draft's own cardKey (its identity when it was
    // created — for a card edited in place this equals affinity::name).
    drafts.forEach((d) => {
      if (d.cardKey) m.set(d.cardKey, d);
    });
    // Secondary index: the draft's CURRENT affinity::name. A renamed or
    // re-homed card keeps its original cardKey, but the merged live card is
    // keyed by its current affinity::name — without this, the editor can't
    // find the draft, loads a blank template, and the card looks like it
    // lost its art and data (it didn't; the draft is intact). Don't clobber
    // an exact cardKey match.
    drafts.forEach((d) => {
      if (!d.cardKey) return;
      const current = `${d.affinity}::${d.name}`;
      if (!m.has(current)) m.set(current, d);
    });
    return m;
  }, [drafts]);
  const newDrafts = useMemo(
    () => drafts.filter((d) => d.cardKey === null && sectionTypes.includes(d.type)),
    [drafts, sectionTypes],
  );
  // A brand-new (null-cardKey) draft gets appended to the merged pool under
  // a synthetic "<affinity>::<name>" key, so it would otherwise appear both
  // here in the live list AND in the New Cards section. Exclude those synthetic
  // keys from the live list — New Cards owns them.
  // A name can be printed more than once (alternate arts), so a merged card
  // that came from a draft is matched by the draft's id, which the snapshot
  // carries — matching by name would hide the original printing behind a
  // same-named new draft, or hand an alternate art the wrong draft. Name
  // keys stay as the fallback for snapshot cards synced before draft ids.
  const newDraftKeys = useMemo(
    () => new Set(drafts.filter((d) => d.cardKey === null).map((d) => `${d.affinity}::${d.name}`)),
    [drafts],
  );
  const draftsById = useMemo(() => new Map(drafts.map((d) => [d.id, d])), [drafts]);

  const liveList = useMemo(
    () =>
      view === 'nexusLords'
        ? [] // Nexus Lords live in NEXUS_LORD_CARDS, not the CardTemplate pool — see nexusLordList below.
        : Array.from(liveIndex.entries())
            .map(([key, tmpl]) => {
              const byId = tmpl.draftId ? draftsById.get(tmpl.draftId) : undefined;
              return { key, tmpl, primaryType: primaryTypeOf(tmpl), draft: byId ?? draftsByCardKey.get(key) ?? null };
            })
            .filter(({ key, tmpl, primaryType, draft }) => {
              if (tmpl.draftId ? draft?.id === tmpl.draftId && draft.cardKey === null : newDraftKeys.has(key)) return false;
              if (!sectionTypes.includes(primaryType)) return false;
              if (affinityFilter.size > 0 && !affinityFilter.has(tmpl.affinity)) return false;
              if (typeFilter.size > 0 && !typeFilter.has(primaryType)) return false;
              if (rarityFilter.size > 0 && !rarityFilter.has(tmpl.rarity ?? 'None')) return false;
              if (setFilter.size > 0 && !setFilter.has(tmpl.set ?? 'None')) return false;
              return fuzzyMatch(search, tmpl.name);
            })
            .sort((a, b) => a.tmpl.name.localeCompare(b.tmpl.name)),
    [view, liveIndex, draftsByCardKey, draftsById, newDraftKeys, sectionTypes, affinityFilter, typeFilter, rarityFilter, setFilter, search],
  );

  // The Nexus Lords section's own live list — lords are a different data
  // shape from every other card (NexusLordOption with front/back faces, see
  // data/nexusLordCards.ts), so they browse from their own pool. Each lord
  // appears twice: its front face and its ascended back face, each its own
  // draft against its own frame class.
  const nexusLordList = useMemo(() => {
    if (view !== 'nexusLords') return [];
    // Merged view (published drafts over the static file) so the list —
    // like every other section's — reflects what the game actually runs.
    const mergedLords = applyDraftsToNexusLords(NEXUS_LORD_CARDS);
    return AFFINITIES.flatMap((a) => mergedLords[a] ?? [])
      .flatMap((lord) =>
        (['front', 'back'] as const).map((side) => ({
          key: nexusLordDraftKey(lord, side),
          lord,
          side,
          draft: draftsByCardKey.get(nexusLordDraftKey(lord, side)) ?? null,
        })),
      )
      .filter(({ lord }) => {
        if (affinityFilter.size > 0 && !affinityFilter.has(lord.affinity)) return false;
        if (setFilter.size > 0 && !setFilter.has(lord.set)) return false;
        return fuzzyMatch(search, lord.name);
      })
      .sort((a, b) => a.lord.name.localeCompare(b.lord.name) || a.side.localeCompare(b.side));
  }, [view, draftsByCardKey, affinityFilter, setFilter, search]);

  const hasActiveFilters = affinityFilter.size > 0 || typeFilter.size > 0 || rarityFilter.size > 0 || setFilter.size > 0;
  const clearFilters = () => {
    setAffinityFilter(new Set());
    setTypeFilter(new Set());
    setRarityFilter(new Set());
    setSetFilter(new Set());
  };

  // Cards/Leylines/Tokens tabs share affinity/type/rarity/set filter state
  // and the current selection — switching between them without resetting
  // both would silently show an empty list (e.g. a Type filter left over
  // from Cards won't match anything in Leylines) or leave the form panel
  // showing a card whose Primary Type isn't even one of this section's
  // <select> options anymore.
  const switchView = (v: typeof view) => {
    setView(v);
    clearFilters();
    setSelectedKey(null);
    setEditing(null);
    setMessage(null);
    setPublishSelection(new Set());
  };

  const selectExisting = (key: string) => {
    const tmpl = liveIndex.get(key);
    if (!tmpl) return;
    setSelectedKey(key);
    // Same lookup order as liveList: the draft the merged card came from (by
    // id) first. A name key alone misses alternate printings — their key
    // carries an "::art-…" segment no draft is keyed by — and opened a blank
    // template that published as a duplicate draft.
    const byId = tmpl.draftId ? draftsById.get(tmpl.draftId) : undefined;
    setEditing(byId ?? draftsByCardKey.get(key) ?? draftFromTemplate(tmpl, key));
    setMessage(null);
  };

  const selectDraft = (d: CardDraft) => {
    setSelectedKey(d.cardKey ?? d.id);
    setEditing(normalizeDraftBoxes(d));
    setMessage(null);
  };

  const selectNexusLord = (lord: NexusLordOption, side: NlSide) => {
    const key = nexusLordDraftKey(lord, side);
    setSelectedKey(key);
    setEditing(normalizeDraftBoxes(draftsByCardKey.get(key) ?? draftFromNexusLord(lord, key, side)));
    setMessage(null);
  };

  const startNewCard = () => {
    setSelectedKey(null);
    setEditing(blankDraft(sectionDefaultType));
    setMessage(null);
  };

  const updateField = <K extends keyof CardDraft>(field: K, value: CardDraft[K]) => {
    setEditing((e) => (e ? { ...e, [field]: value } : e));
  };

  // Floating ability box mutations (Nexus Lord drafts) — heights come from
  // the resize bar on the preview canvas, text from the form's per-box
  // textareas; every mutation re-derives all positions (see
  // layoutNlRulesBoxes), so a height change reflows the whole stack.
  const updateNlRulesBox = (index: number, patch: Partial<NlRulesBox>) => {
    setEditing((e) =>
      e
        ? {
            ...e,
            nlRulesBoxes: layoutNlRulesBoxes(e.nlRulesBoxes.map((b, i) => (i === index ? { ...b, ...patch } : b)), nlDraftSide(e), e.affinity),
          }
        : e,
    );
  };
  const addNlRulesBox = () => {
    setEditing((e) =>
      e && e.nlRulesBoxes.length < MAX_NL_RULES_BOXES
        ? {
            ...e,
            nlRulesBoxes: layoutNlRulesBoxes(
              [...e.nlRulesBoxes, { x: NL_RULES_BOX_X, y: 0, w: NL_RULES_BOX_W, h: DEFAULT_NL_RULES_BOX_H, text: '' }],
              nlDraftSide(e),
              e.affinity,
            ),
          }
        : e,
    );
  };
  const removeNlRulesBox = (index: number) => {
    setEditing((e) =>
      e ? { ...e, nlRulesBoxes: layoutNlRulesBoxes(e.nlRulesBoxes.filter((_, i) => i !== index), nlDraftSide(e), e.affinity) } : e,
    );
  };

  // The Stack anchor nudger: shifts this affinity+face's whole box stack up
  // (▲, negative) or down (▼, positive) relative to the computed plaque
  // anchor, live on the preview — persisted through the same per-affinity
  // geometry tier as text fields (pseudo-field, y = offset), debounced like
  // every other auto-save on this screen.
  const boxAnchorSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (boxAnchorSaveRef.current) clearTimeout(boxAnchorSaveRef.current);
    },
    [],
  );
  const nudgeBoxAnchor = (delta: number) => {
    if (!editing || !isNexusLordDraft(editing)) return;
    const affinity = editing.affinity;
    const side = nlDraftSide(editing);
    const anchorField = side === 'back' ? ('nlbBoxAnchor' as const) : ('nlBoxAnchor' as const);
    const next = { x: 0, y: getTextFieldGeometry(anchorField, affinity).y + delta, w: 0, h: 0 };
    updateAffinityTextLayoutOverride(anchorField, affinity, next);
    setEditing((e) => (e ? { ...e, nlRulesBoxes: layoutNlRulesBoxes(e.nlRulesBoxes, side, affinity) } : e));
    if (boxAnchorSaveRef.current) clearTimeout(boxAnchorSaveRef.current);
    boxAnchorSaveRef.current = setTimeout(() => {
      void saveAffinityTextFieldGeometry(anchorField, affinity, next).catch((err: unknown) =>
        setMessage(err instanceof Error ? err.message : 'Could not save the stack anchor.'),
      );
    }, 600);
  };

  const handleSave = async () => {
    if (!editing) return;
    if (!editing.name.trim()) {
      setMessage('Name is required.');
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const saved = await saveCardDraft(editing);
      setDrafts((prev) => [saved, ...prev.filter((d) => d.id !== saved.id)]);
      setEditing(saved);
      setSelectedKey(saved.cardKey ?? saved.id);
      setMessage('Draft saved.');
      // Best-effort: persist any brand-new tags to the shared vocabulary so
      // they're selectable on other cards too. A failure here shouldn't
      // roll back a draft that already saved successfully.
      const newTags = saved.secondaryTypes.filter((t) => !secondaryTypeOptions.includes(t));
      if (newTags.length > 0) {
        ensureSecondaryTypes(newTags)
          .then(() => setSecondaryTypeOptions((prev) => Array.from(new Set([...prev, ...newTags])).sort((a, b) => a.localeCompare(b))))
          .catch(() => {
            /* the tag still saved on this draft either way — just won't suggest for other cards until a later save succeeds */
          });
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save draft.');
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = async () => {
    if (!editing?.id) return;
    if (!window.confirm('Discard this draft? This does not affect the live card.')) return;
    setSaving(true);
    try {
      await deleteCardDraft(editing.id);
      setDrafts((prev) => prev.filter((d) => d.id !== editing.id));
      if (editing.cardKey) {
        const tmpl = liveIndex.get(editing.cardKey);
        setEditing(tmpl ? draftFromTemplate(tmpl, editing.cardKey) : null);
      } else {
        setEditing(null);
        setSelectedKey(null);
      }
      setMessage('Draft discarded.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not discard draft.');
    } finally {
      setSaving(false);
    }
  };

  const handleArtUpload = async (file: File) => {
    if (!editing) return;
    setUploadingArt(true);
    setMessage(null);
    try {
      const path = `art/${editing.id}.png`;
      await uploadAsset(path, file);
      const url = await getAssetUrl(path);
      // Default to showing the whole image ("contain") rather than a tight
      // cover-fit crop — uploaded art is rarely composed at the card's own
      // 744:1038 portrait ratio, so starting at userScale=1 (the old
      // default) tended to crop in hard on whichever axis is longer. The
      // admin can still zoom in from here if a tighter crop is wanted.
      let initialScale = 1;
      if (url) {
        const img = await loadImage(url);
        const { w: safeW, h: safeH } = getArtSafeArea(isNexusLordDraft(editing));
        const coverScale = Math.max(safeW / img.naturalWidth, safeH / img.naturalHeight);
        const containScale = Math.min(safeW / img.naturalWidth, safeH / img.naturalHeight);
        initialScale = Math.max(MIN_ZOOM, containScale / coverScale);
      }
      setArtImageUrl(url);
      // Reset positioning — a replacement image shouldn't inherit the old one's pan/zoom.
      setEditing((e) => (e ? { ...e, artStoragePath: path, artOffsetX: 0, artOffsetY: 0, artScale: initialScale } : e));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Art upload failed.');
    } finally {
      setUploadingArt(false);
    }
  };

  // The one status-transition path: re-renders each target from its current
  // data (see renderAndUploadDraft — a status change should never trust a
  // stale upload), uploads both output resolutions, and saves the new
  // status. Shared by Mark Ready (single card -> 'ready') and every Publish
  // surface (single, multi-select, per-affinity, per-set -> 'published').
  // Targets with no frame uploaded for their affinity/class are skipped and
  // counted rather than aborting the batch.
  const transitionDrafts = async (targets: CardDraft[], status: 'ready' | 'published') => {
    const verb = status === 'published' ? 'Publish' : 'Mark Ready';
    if (targets.length === 0) {
      setMessage(`No cards to ${verb.toLowerCase()}.`);
      return;
    }
    setMarkingReady(true);
    setMessage(null);
    let done = 0;
    let skipped = 0;
    try {
      for (const target of targets) {
        if (targets.length > 1) setMessage(`${verb}ing ${done + skipped + 1}/${targets.length}: ${target.name}…`);
        // NEVER publish this tab's copy of a card. A status transition
        // re-fetches the row fresh so a tab left open across days of
        // editing can only flip the status — it can no longer roll the
        // card's data back to whatever it held when it loaded (the
        // 2026-09-12 mass-revert incident). The one exception is the card
        // open in the form: publishing it deliberately includes the edits
        // on screen, so those are SAVED first and the saved row is the
        // fresh row. A brand-new draft not in the DB yet is saved first too.
        let fresh: CardDraft;
        if (editing && editing.id === target.id) {
          fresh = await saveCardDraft(editing);
        } else {
          const loaded = await getCardDraft(target.id);
          fresh = loaded ?? (await saveCardDraft(target));
        }
        const paths = await renderAndUploadDraft(fresh, frames, rarityEmblems, copyrightSettings, iconImages);
        if (!paths) {
          skipped += 1;
          continue;
        }
        const saved = await updateDraftStatus(fresh.id, status, paths.renderPrintPath, paths.renderWebPath);
        setDrafts((prev) => [saved, ...prev.filter((d) => d.id !== saved.id)]);
        setEditing((e) => (e && e.id === saved.id ? saved : e));
        done += 1;
      }
      const skippedNote = skipped > 0 ? ` Skipped ${skipped} with no frame uploaded for their affinity/class.` : '';
      setMessage(
        status === 'published'
          ? `Published ${done} card(s).${skippedNote} Run npm run sync-cards to pull them into the game.`
          : done === 1 && skipped === 0
            ? 'Marked Ready.'
            : `Marked ${done} card(s) Ready.${skippedNote}`,
      );
      if (status === 'published') setPublishSelection(new Set());
    } catch (err) {
      setMessage(err instanceof Error ? err.message : `Could not ${verb.toLowerCase()}.`);
    } finally {
      setMarkingReady(false);
    }
  };

  const handleMarkReady = () => {
    if (!editing) return;
    void transitionDrafts([editing], 'ready');
  };

  const togglePublishSelection = (id: string) =>
    setPublishSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Every draft id currently visible in the list (all three row varieties),
  // respecting the active filters/search — so "Select all shown" + the
  // affinity/set filters make publishing a whole wave one click without a
  // 300-checkbox marathon. Live cards with no draft have nothing to
  // publish, so they don't count.
  const visibleDraftIds = useMemo(() => {
    const ids = newDrafts.map((d) => d.id);
    if (view === 'nexusLords') {
      nexusLordList.forEach(({ draft }) => {
        if (draft) ids.push(draft.id);
      });
    } else {
      liveList.forEach(({ draft }) => {
        if (draft) ids.push(draft.id);
      });
    }
    return ids;
  }, [newDrafts, view, nexusLordList, liveList]);
  const allShownSelected = visibleDraftIds.length > 0 && visibleDraftIds.every((id) => publishSelection.has(id));
  const toggleSelectAllShown = () =>
    setPublishSelection((prev) => {
      if (allShownSelected) {
        const next = new Set(prev);
        visibleDraftIds.forEach((id) => next.delete(id));
        return next;
      }
      return new Set([...prev, ...visibleDraftIds]);
    });

  // Bulk publish over an affinity or set intentionally takes only the
  // drafts already marked Ready — half-finished 'draft'-status work should
  // never ship by accident; the completion message says how many were left
  // behind so the flow stays teachable. Explicit selection (the checkboxes
  // and the open card's own Publish button) publishes exactly what was
  // picked regardless of status — the designer chose those by hand.
  const publishScope = (matches: (d: CardDraft) => boolean, label: string) => {
    const targets = drafts.filter((d) => d.status === 'ready' && matches(d));
    const leftBehind = drafts.filter((d) => d.status === 'draft' && matches(d)).length;
    if (targets.length === 0) {
      setMessage(
        leftBehind > 0
          ? `No Ready cards in ${label} — ${leftBehind} draft(s) there need to be marked Ready first.`
          : `No Ready cards in ${label}.`,
      );
      return;
    }
    void transitionDrafts(targets, 'published');
  };

  // Shared by the single-card, per-set, and per-affinity download buttons —
  // renders each draft fresh at print resolution regardless of its review
  // status (unlike renders/*-print.png in Storage, which only exists once a
  // draft's actually been marked ready), so a download always reflects the
  // current, possibly-unsaved-to-"ready" state of the draft.
  const runDownload = async (draftsToDownload: CardDraft[], bundleName: string) => {
    if (draftsToDownload.length === 0) return;
    setDownloading(true);
    setMessage(null);
    try {
      const result = await downloadDrafts(draftsToDownload, downloadFormat, bundleName, frames, rarityEmblems, copyrightSettings, iconImages);
      if (result.rendered === 0) {
        setMessage('Nothing to download — make sure a frame is uploaded for these cards’ affinity/class.');
      } else if (result.skipped > 0) {
        setMessage(`Downloaded ${result.rendered} card(s); skipped ${result.skipped} with no frame uploaded yet.`);
      } else {
        setMessage(`Downloaded ${result.rendered} card(s).`);
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="card-editor-root">
      <div className="card-editor-tabs">
        <button type="button" className={`card-editor-tab${view === 'cards' ? ' active' : ''}`} onClick={() => switchView('cards')}>
          Cards
        </button>
        <button type="button" className={`card-editor-tab${view === 'leylines' ? ' active' : ''}`} onClick={() => switchView('leylines')}>
          Leylines
        </button>
        <button type="button" className={`card-editor-tab${view === 'tokens' ? ' active' : ''}`} onClick={() => switchView('tokens')}>
          Tokens
        </button>
        <button type="button" className={`card-editor-tab${view === 'nexusLords' ? ' active' : ''}`} onClick={() => switchView('nexusLords')}>
          Nexus Lords
        </button>
        <button type="button" className={`card-editor-tab${view === 'frames' ? ' active' : ''}`} onClick={() => setView('frames')}>
          Frame Library
        </button>
        <button type="button" className={`card-editor-tab${view === 'emblems' ? ' active' : ''}`} onClick={() => setView('emblems')}>
          Rarity Emblems
        </button>
        <button type="button" className={`card-editor-tab${view === 'textLayout' ? ' active' : ''}`} onClick={() => setView('textLayout')}>
          Text Layout
        </button>
        <button type="button" className={`card-editor-tab${view === 'icons' ? ' active' : ''}`} onClick={() => setView('icons')}>
          Icons
        </button>
      </div>
      {view === 'frames' ? (
        <CardFrameLibrary />
      ) : view === 'emblems' ? (
        <RarityEmblemLibrary />
      ) : view === 'textLayout' ? (
        <TextLayoutEditor />
      ) : view === 'icons' ? (
        <IconLibrary />
      ) : (
        <div className="card-editor">
      <div className="card-editor-list-panel">
        <div className="card-editor-toolbar">
          <input
            className="card-editor-search"
            placeholder="Search cards…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button className="btn-gold" onClick={startNewCard}>
            + New Card
          </button>
        </div>

        <div className="card-editor-filters">
          <FilterDropdown
            label="Affinity"
            options={AFFINITIES}
            selected={affinityFilter}
            onToggle={(a) => setAffinityFilter((s) => toggleInSet(s, a))}
            open={openFilter === 'affinity'}
            onOpenChange={(o) => setOpenFilter(o ? 'affinity' : null)}
          />
          {sectionTypes.length > 1 && (
            <FilterDropdown
              label="Type"
              options={sectionTypes}
              selected={typeFilter}
              onToggle={(t) => setTypeFilter((s) => toggleInSet(s, t))}
              open={openFilter === 'type'}
              onOpenChange={(o) => setOpenFilter(o ? 'type' : null)}
            />
          )}
          {view !== 'nexusLords' && (
            <FilterDropdown
              label="Rarity"
              options={RARITY_FILTER_OPTIONS}
              selected={rarityFilter}
              onToggle={(r) => setRarityFilter((s) => toggleInSet(s, r))}
              open={openFilter === 'rarity'}
              onOpenChange={(o) => setOpenFilter(o ? 'rarity' : null)}
            />
          )}
          <FilterDropdown
            label="Set"
            options={SETS}
            selected={setFilter}
            onToggle={(st) => setSetFilter((s) => toggleInSet(s, st))}
            open={openFilter === 'set'}
            onOpenChange={(o) => setOpenFilter(o ? 'set' : null)}
          />
          {hasActiveFilters && (
            <button type="button" className="card-editor-filter-clear" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>

        <div className="card-editor-bulk-download">
          <span className="card-editor-filter-label">Bulk Download</span>
          <select value={downloadFormat} onChange={(e) => setDownloadFormat(e.target.value as DownloadFormat)} aria-label="Download format">
            <option value="png">PNG</option>
            <option value="pdf">PDF</option>
          </select>
          <select value={downloadSet} onChange={(e) => setDownloadSet(e.target.value)} aria-label="Set to download">
            {SETS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-gray"
            disabled={downloading}
            onClick={() => void runDownload(drafts.filter((d) => d.set === downloadSet), downloadSet)}
          >
            Download Set
          </button>
          <select value={downloadAffinity} onChange={(e) => setDownloadAffinity(e.target.value as Affinity)} aria-label="Affinity to download">
            {AFFINITIES.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-gray"
            disabled={downloading}
            onClick={() => void runDownload(drafts.filter((d) => d.affinity === downloadAffinity), downloadAffinity)}
          >
            Download Affinity
          </button>
        </div>

        {/* Bulk publish — reuses the Set/Affinity pickers above. Scope
            publishes only Ready cards (see publishScope); the checkbox
            selection publishes exactly what was ticked. */}
        <div className="card-editor-bulk-download">
          <span className="card-editor-filter-label">Publish</span>
          <button type="button" className="btn-gray" disabled={markingReady || visibleDraftIds.length === 0} onClick={toggleSelectAllShown}>
            {allShownSelected ? 'Clear selection' : `Select all shown (${visibleDraftIds.length})`}
          </button>
          <button
            type="button"
            className="btn-gold"
            disabled={markingReady || publishSelection.size === 0}
            onClick={() => void transitionDrafts(drafts.filter((d) => publishSelection.has(d.id)), 'published')}
          >
            Publish Selected ({publishSelection.size})
          </button>
          <button
            type="button"
            className="btn-gold"
            disabled={markingReady}
            onClick={() => publishScope((d) => d.set === downloadSet, downloadSet)}
          >
            Publish Set ({downloadSet})
          </button>
          <button
            type="button"
            className="btn-gold"
            disabled={markingReady}
            onClick={() => publishScope((d) => d.affinity === downloadAffinity, downloadAffinity)}
          >
            Publish Affinity ({downloadAffinity})
          </button>
        </div>

        {loadError && <div className="card-editor-error">{loadError}</div>}

        {loading ? (
          <div className="card-editor-empty">Loading…</div>
        ) : (
          <div className="card-editor-list-scroll">
            {newDrafts.length > 0 && (
              <>
                <div className="card-editor-section-label">New Cards</div>
                <ul className="card-editor-list">
                  {newDrafts.map((d) => (
                    <li key={d.id} className="card-editor-list-row">
                      <input
                        type="checkbox"
                        className="card-editor-list-check"
                        checked={publishSelection.has(d.id)}
                        onChange={() => togglePublishSelection(d.id)}
                        aria-label={`Select ${d.name || 'untitled card'} for publish`}
                      />
                      <button
                        className={`card-editor-list-item${selectedKey === d.id ? ' active' : ''}`}
                        onClick={() => selectDraft(d)}
                      >
                        <span className="card-editor-list-name">{d.name || '(untitled)'}</span>
                        <span className={`card-editor-draft-badge status-${d.status}`}>{STATUS_BADGES[d.status]}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="card-editor-section-label">
              All {sectionLabel} ({view === 'nexusLords' ? nexusLordList.length : liveList.length})
            </div>
            <ul className="card-editor-list">
              {view === 'nexusLords'
                ? nexusLordList.map(({ key, lord, side, draft }) => (
                    <li key={key} className="card-editor-list-row">
                      {draft && (
                        <input
                          type="checkbox"
                          className="card-editor-list-check"
                          checked={publishSelection.has(draft.id)}
                          onChange={() => togglePublishSelection(draft.id)}
                          aria-label={`Select ${lord.name} (${side}) for publish`}
                        />
                      )}
                      <button
                        className={`card-editor-list-item${selectedKey === key ? ' active' : ''}`}
                        onClick={() => selectNexusLord(lord, side)}
                      >
                        <span className="card-editor-list-name">{lord.name}</span>
                        <span className="card-editor-list-meta">
                          {lord.affinity} · {side === 'back' ? 'Back (Ascended)' : 'Front'}
                        </span>
                        {draft && <span className={`card-editor-draft-badge status-${draft.status}`}>{STATUS_BADGES[draft.status]}</span>}
                      </button>
                    </li>
                  ))
                : liveList.map(({ key, tmpl, primaryType, draft }) => (
                    <li key={key} className="card-editor-list-row">
                      {draft && (
                        <input
                          type="checkbox"
                          className="card-editor-list-check"
                          checked={publishSelection.has(draft.id)}
                          onChange={() => togglePublishSelection(draft.id)}
                          aria-label={`Select ${tmpl.name} for publish`}
                        />
                      )}
                      <button className={`card-editor-list-item${selectedKey === key ? ' active' : ''}`} onClick={() => selectExisting(key)}>
                        <span className="card-editor-list-name">{tmpl.name}</span>
                        <span className="card-editor-list-meta">
                          {tmpl.affinity} · {primaryType}
                        </span>
                        {draft && <span className={`card-editor-draft-badge status-${draft.status}`}>{STATUS_BADGES[draft.status]}</span>}
                      </button>
                    </li>
                  ))}
            </ul>
          </div>
        )}
      </div>

      <div className="card-editor-form-panel">
        {!editing ? (
          <div className="card-editor-empty">Select a card to edit, or start a new one.</div>
        ) : (
          <>
            <div className="card-editor-form-header">
              <h2>{editing.cardKey ? 'Edit Card' : 'New Card'}</h2>
              <span className={`card-editor-draft-badge status-${editing.status}`}>{STATUS_BADGES[editing.status]}</span>
              {message && <span className="card-editor-message">{message}</span>}
            </div>

            <div className="card-editor-field-grid">
              <label>
                Name
                <input value={editing.name} onChange={(e) => updateField('name', e.target.value)} />
              </label>
              {/* The NL section's face is fixed by which list row was opened
                  (front/back are separate drafts keyed ::front/::back) —
                  offering the type select there would let a draft's face
                  drift out of sync with its cardKey. */}
              {sectionTypes.length > 1 && view !== 'nexusLords' && (
                <label>
                  Primary Type
                  <select value={editing.type} onChange={(e) => updateField('type', e.target.value as PrimaryCardType)}>
                    {sectionTypes.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!isNexusLordDraft(editing) && (
                <label>
                  Secondary Type
                  <TagInput
                    value={editing.secondaryTypes}
                    onChange={(tags) => updateField('secondaryTypes', tags)}
                    suggestions={secondaryTypeOptions}
                  />
                </label>
              )}
              <label>
                Affinity
                <select value={editing.affinity} onChange={(e) => updateField('affinity', e.target.value as Affinity)}>
                  {AFFINITIES.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </label>
              {isNexusLordDraft(editing) ? (
                <>
                  <label>
                    Intelligence
                    <input
                      type="number"
                      value={editing.intelligence ?? ''}
                      onChange={(e) => updateField('intelligence', e.target.value === '' ? undefined : Number(e.target.value))}
                    />
                  </label>
                  <label>
                    Leadership
                    <input
                      type="number"
                      value={editing.leadership ?? ''}
                      onChange={(e) => updateField('leadership', e.target.value === '' ? undefined : Number(e.target.value))}
                    />
                  </label>
                  <label>
                    Health
                    <input
                      type="number"
                      value={editing.health ?? ''}
                      onChange={(e) => updateField('health', e.target.value === '' ? undefined : Number(e.target.value))}
                    />
                  </label>
                </>
              ) : (
                <>
                  <label>
                    Cost
                    <input
                      type="number"
                      value={editing.cost ?? ''}
                      onChange={(e) => updateField('cost', e.target.value === '' ? undefined : Number(e.target.value))}
                    />
                  </label>
                  <label>
                    Power
                    <input
                      type="text"
                      value={editing.power ?? ''}
                      onChange={(e) => updateField('power', parsePtValue(e.target.value))}
                    />
                  </label>
                  <label>
                    Toughness
                    <input
                      type="text"
                      value={editing.toughness ?? ''}
                      onChange={(e) => updateField('toughness', parsePtValue(e.target.value))}
                    />
                  </label>
                  <label>
                    Rarity
                    <select
                      value={editing.rarity ?? ''}
                      onChange={(e) => updateField('rarity', e.target.value === '' ? undefined : (e.target.value as Rarity))}
                    >
                      <option value="">—</option>
                      {RARITIES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              <label>
                Set
                <select value={editing.set ?? ''} onChange={(e) => updateField('set', e.target.value === '' ? undefined : e.target.value)}>
                  <option value="">—</option>
                  {SETS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              {!isNexusLordDraft(editing) && (
                <label className="card-editor-checkbox">
                  <input
                    type="checkbox"
                    checked={editing.entersReady ?? true}
                    onChange={(e) => updateField('entersReady', e.target.checked)}
                  />
                  Enters Ready
                </label>
              )}
            </div>

            <label className="card-editor-textarea-field">
              Rules Text
              <RulesTextToolbar
                value={editing.rulesText ?? ''}
                onChange={(t) => updateField('rulesText', t)}
                textareaRef={rulesTextareaRef}
                groupedIcons={groupedIcons}
                iconImages={iconImages}
                showNoIconsHint={cardIcons.length === 0}
              >
                <label className="card-editor-line-height-inline" title="Line spacing">
                  Spacing
                  <input
                    type="range"
                    min={0.8}
                    max={2}
                    step={0.05}
                    value={rulesLineHeight}
                    onChange={(e) => updateRulesLineHeight(Number(e.target.value))}
                  />
                  <span>{rulesLineHeight.toFixed(2)}×</span>
                </label>
              </RulesTextToolbar>
              <textarea
                ref={rulesTextareaRef}
                rows={4}
                value={editing.rulesText ?? ''}
                onChange={(e) => updateField('rulesText', e.target.value)}
              />
            </label>

            {isNexusLordDraft(editing) && (
              <div className="card-editor-nl-boxes">
                <div className="card-editor-nl-boxes-header">
                  <span className="card-editor-section-label">Floating Rules Boxes</span>
                  <button
                    type="button"
                    className="btn-gray"
                    disabled={editing.nlRulesBoxes.length >= MAX_NL_RULES_BOXES}
                    onClick={addNlRulesBox}
                  >
                    + Add Box ({editing.nlRulesBoxes.length}/{MAX_NL_RULES_BOXES})
                  </button>
                  <span
                    className="card-editor-nl-anchor"
                    title={`Shifts the whole box stack up/down for every ${editing.affinity} ${nlDraftSide(editing)} card — use it to match the bottom (plaque) gap to the box-to-box gap. Saves automatically.`}
                  >
                    Stack anchor
                    <button type="button" className="card-frame-nudge-btn" onClick={() => nudgeBoxAnchor(-2)} aria-label="Raise stack">
                      ▲
                    </button>
                    <span className="card-editor-nl-anchor-value">
                      {Math.round(getTextFieldGeometry(nlDraftSide(editing) === 'back' ? 'nlbBoxAnchor' : 'nlBoxAnchor', editing.affinity).y)}
                      px
                    </span>
                    <button type="button" className="card-frame-nudge-btn" onClick={() => nudgeBoxAnchor(2)} aria-label="Lower stack">
                      ▼
                    </button>
                  </span>
                </div>
                {editing.nlRulesBoxes.length === 0 ? (
                  <p className="card-editor-hint">
                    Banner boxes that float over the art (under the frame) with their own rules text. Positions are
                    automatic: the first box sits just above the bottom rules plaque, additional ones stack upward at a
                    fixed spacing, all anchored to the right frame at a fixed width. The only adjustment is each box's
                    height — drag the bar on its top edge to expand/retract (the box grows upward; its text reflows to
                    fit). The banner art per affinity uploads in Frame Library → Nexus Lord → Rules Box Banner.
                  </p>
                ) : (
                  editing.nlRulesBoxes.map((box, i) => (
                    <div key={i} className="card-editor-nl-box-row">
                      <div className="card-editor-nl-box-row-header">
                        <span>Box {i + 1}</span>
                        <span className="card-editor-nl-box-geometry">h {Math.round(box.h)}</span>
                        <button type="button" className="card-editor-filter-clear" onClick={() => removeNlRulesBox(i)}>
                          Remove
                        </button>
                      </div>
                      <RulesTextToolbar
                        value={box.text}
                        onChange={(t) => updateNlRulesBox(i, { text: t })}
                        textareaRef={nlBoxTextareaRefs.current[i]}
                        groupedIcons={groupedIcons}
                        iconImages={iconImages}
                        showNoIconsHint={cardIcons.length === 0}
                      />
                      <textarea
                        ref={nlBoxTextareaRefs.current[i]}
                        rows={3}
                        placeholder="Rules text for this box…"
                        value={box.text}
                        onChange={(e) => updateNlRulesBox(i, { text: e.target.value })}
                      />
                    </div>
                  ))
                )}
              </div>
            )}
            {!isNexusLordDraft(editing) && (
              <>
                <label className="card-editor-textarea-field">
                  Flavor Text
                  <textarea rows={2} value={editing.flavorText ?? ''} onChange={(e) => updateField('flavorText', e.target.value)} />
                </label>
                <label className="card-editor-checkbox">
                  <input
                    type="checkbox"
                    checked={editing.showFlavorText}
                    onChange={(e) => updateField('showFlavorText', e.target.checked)}
                  />
                  Show Flavor Text on card (uncheck to give Rules Text more room)
                </label>
              </>
            )}

            {!isNexusLordDraft(editing) && (
              <>
                <div className="card-editor-field-grid">
                  <label>
                    Artist
                    <input
                      value={editing.artistName ?? ''}
                      placeholder="Art @ Name"
                      onChange={(e) => updateField('artistName', e.target.value || undefined)}
                    />
                  </label>
                </div>
                <p className="card-editor-hint">
                  Copyright/trademark text is no longer set per-card — it's a global default with optional per-set overrides,
                  configured on the Text Layout tab's Copyright field. Currently showing: "{resolveCopyrightText(editing.set, copyrightSettings) ?? '(none set)'}"
                </p>
              </>
            )}

            <div className="card-editor-art-block">
              <span className="card-editor-section-label">Card Art</span>
              <div className="card-editor-art-row">
                <CardEditorCanvas
                  frame={resolvedFrame}
                  frameImageUrl={frameImageUrl}
                  artImageUrl={artImageUrl}
                  rarityEmblemImageUrl={rarityEmblemImageUrl}
                  offsetX={editing.artOffsetX}
                  offsetY={editing.artOffsetY}
                  scale={editing.artScale}
                  onChange={(offsetX, offsetY, scale) =>
                    setEditing((e) => (e ? { ...e, artOffsetX: offsetX, artOffsetY: offsetY, artScale: scale } : e))
                  }
                  fields={buildCardFields(editing, copyrightSettings)}
                  fullBleed={isNexusLordDraft(editing)}
                  nlStatIcons={editingNlSide ? nlStatIconSets[editingNlSide] : undefined}
                  nlRulesBoxImage={nlRulesBoxImage}
                  nlRulesBoxes={isNexusLordDraft(editing) ? editing.nlRulesBoxes : undefined}
                  onNlRulesBoxChange={isNexusLordDraft(editing) ? (i, rect) => updateNlRulesBox(i, rect) : undefined}
                  iconImages={iconImages}
                  onDropFile={(file) => void handleArtUpload(file)}
                />
                <input
                  ref={artFileInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleArtUpload(file);
                    e.target.value = '';
                  }}
                />
                <div className="card-editor-art-actions">
                  <button className="btn-gray" disabled={uploadingArt} onClick={() => artFileInputRef.current?.click()}>
                    {uploadingArt ? 'Uploading…' : artImageUrl ? 'Replace Art' : 'Upload Art'}
                  </button>
                  <button className="btn-gold" disabled={markingReady} onClick={handleMarkReady}>
                    {markingReady ? 'Rendering…' : 'Mark Ready'}
                  </button>
                  <button className="btn-gold" disabled={markingReady} onClick={() => void transitionDrafts([editing], 'published')}>
                    {markingReady ? 'Rendering…' : 'Publish'}
                  </button>
                  <div className="card-editor-art-download-row">
                    <select
                      className="card-editor-download-format"
                      value={downloadFormat}
                      onChange={(e) => setDownloadFormat(e.target.value as DownloadFormat)}
                      aria-label="Download format"
                    >
                      <option value="png">PNG</option>
                      <option value="pdf">PDF</option>
                    </select>
                    <button className="btn-gray" disabled={downloading} onClick={() => void runDownload([editing], editing.name || 'card')}>
                      {downloading ? 'Rendering…' : 'Download'}
                    </button>
                  </div>
                  <div className="card-editor-art-actions-divider" />
                  <button className="btn-gold" disabled={saving} onClick={handleSave}>
                    {saving ? 'Saving…' : 'Save Draft'}
                  </button>
                  <button className="btn-red" disabled={saving} onClick={handleDiscard}>
                    Discard Draft
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
        </div>
      )}
    </div>
  );
}
