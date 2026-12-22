import { useEffect, useMemo, useRef, useState } from 'react';
import { useGameStore } from '../engine/store';
import { useUIStore, type AimFrom, type CardMark } from '../engine/uiStore';
import { useMultiplayerStore } from '../net/multiplayerStore';
import { abilityNamed, choicesFor, ctxOf, lordMenu, pendingView, pickRange, type Choice } from '../engine/pending';
import type { Ctx, Pick } from '../engine/effects';
import type { CardInstance, PlayerId } from '../engine/types';
import { isCardItem } from '../engine/rules/legal';
import { autoLets } from '../engine/rules/flow';
import { DividePanel } from './DividePanel';
import { LearnChooser } from './LearnChooser';
import { usableNow } from './playCards';
import { ActionSlot } from './ActionSlot';
import { aimFromItem, aimKey, onBoardClicks } from './aim';
import { prefersReducedMotion } from './landFlight';
import { hoverSoundFor, playSfx, preloadSfx, SFX } from '../audio/sfx';

// The bar on the center divider for Nexus Lord abilities (engine/pending.ts):
//
//   using one      "Choose a creature" — the cards it can be glow; click one
//   being asked    what the other player is using: OK, or Respond
//   responding     Resolve it, or It was countered
//   a trigger      whatever it asks: cards to click, or buttons
//   waiting        what the other player is deciding, and Take back
//
// Cards on the board are chosen by clicking them: while something is being
// chosen, every left click on a card belongs to the choice (right-click menus
// still work), and an arrow runs from the card asking to the pointer
// (ArrowLayer.tsx). For something being cast or used, a click on the board
// that isn't a choice means "never mind": it's undone. Cards that aren't on the board — in a hand, a deck, a
// Dustrealm — are laid out above the bar.

/** A thrown die comes to rest. */
const DIE_LANDS_MS = 1250;

/** What's being chosen, whether for an ability being used or one that's waiting. */
interface Asking {
  key: string;
  title: string;
  text: string;
  /** What it's for: the card's own words. */
  about?: string;
  picks: Pick[];
  ctx: Ctx;
  /** Resonance the ability itself costs. */
  spare: number;
  send: (picks: string[][]) => void;
  /** Learn has a window of its own. */
  learn?: boolean;
  /** The card asking, shown beside the words. */
  source?: CardInstance;
  /** A creature's damage, shared out (DividePanel.tsx). */
  divide?: boolean;
  /** What the arrow comes from. */
  from?: AimFrom;
  /** It's still being cast or used: takes it back as if it never was. */
  undo?: () => void;
  /** Its button for turning it down, if it can be. */
  no: { label: string; run: () => void } | null;
}

export function AbilityPrompt() {
  const state = useGameStore((s) => s.state);
  const dispatch = useGameStore((s) => s.dispatch);
  const aiming = useUIStore((s) => s.aiming);
  const viewer = useUIStore((s) => s.activeViewer);
  const mySeat = useMultiplayerStore((s) => s.mySeat);
  const soloSeat = useUIStore((s) => s.soloSeat);
  const view = useMemo(() => (state ? pendingView(state) : null), [state]);
  const [letAll, setLetAll] = useState(false);
  useEffect(() => preloadSfx(SFX.cardLand), []);

  // Whatever was being aimed can't be used any more: let go of it.
  const aimedLord = state && aiming ? state.cards[aiming.cardId] : undefined;
  const aimedEntry = useMemo(
    () => (state && aiming && aimedLord ? lordMenu(state, aimedLord.owner)?.entries.find((e) => e.key === aiming.ability) : undefined),
    [state, aiming, aimedLord],
  );
  const stale = !!aiming && (!aimedEntry || !!aimedEntry.why);
  useEffect(() => {
    if (stale) useUIStore.getState().stopAiming();
  }, [stale]);

  const item = view?.item;
  // At one screen, whoever's there answers for both seats (but the tutorial plays Khaz's).
  const mine = !!item && ((mySeat === null && !soloSeat) || item.who === viewer);

  const asking = useMemo((): Asking | null => {
    if (!state) return null;
    if (aiming && aimedLord && !stale) {
      const ability = abilityNamed(state, aiming.cardId, aiming.ability);
      if (!ability?.picks) return null;
      const player = aimedLord.owner;
      return {
        key: `aim:${aiming.cardId}:${aiming.ability}`,
        title: `${aimedLord.name.split(',')[0]} — ${ability.name}`,
        text: '',
        picks: ability.picks,
        ctx: ctxOf(state, { id: '', player, who: player, cardId: aiming.cardId, ability: aiming.ability }),
        spare: ability.resonance ?? 0,
        send: (picks) => {
          // In this order: its place on the stack is still there to take (ChantsZone.tsx).
          dispatch({ type: 'LORD_ABILITY', player, cardId: aiming.cardId, ability: aiming.ability, picks });
          useUIStore.getState().stopAiming();
        },
        from: { stack: aimKey(aiming.cardId, aiming.ability), card: aiming.cardId },
        undo: () => useUIStore.getState().stopAiming(),
        no: { label: 'Cancel', run: () => useUIStore.getState().stopAiming() },
      };
    }
    if (view && mine && view.item.stage === 'choose' && view.picks.length) {
      const { item } = view;
      const d = isCardItem(item) ? item.doing : undefined;
      const takeBack = view.canTakeBack;
      const undo = () => dispatch({ type: 'TAKE_BACK', player: item.player, item: item.id });
      return {
        // One card can ask several things in turn: each starts afresh.
        key: d ? `${item.id}:${d.todo.length}:${d.plan.length}:${d.chose.length}:${d.ask?.kind}:${d.ask?.prompt}` : item.id,
        title: view.title,
        text: view.ask ?? view.text,
        ...(view.ask && view.text && view.text.length <= 150 ? { about: view.text } : {}),
        source: view.source,
        divide: d?.ask?.kind === 'divide',
        picks: view.picks,
        ctx: { ...view.ctx, picks: [] },
        spare: view.spare ?? 0,
        learn: item.step === 'learn',
        send: (picks) => dispatch({ type: 'CHOOSE', player: item.who, item: item.id, picks }),
        from: aimFromItem(item),
        ...(takeBack ? { undo } : {}),
        no: takeBack
          ? { label: 'Take Back', run: undo }
          : view.may || !d
            ? { label: view.may ? 'Don’t' : 'Skip', run: () => dispatch({ type: 'CHOOSE', player: item.who, item: item.id }) }
            : null,
      };
    }
    return null;
  }, [state, aiming, aimedLord, stale, view, mine, dispatch]);

  // A soft note when there's something new for you to answer.
  const heard = useRef<string | null>(null);
  const itemId = item && mine ? `${item.id}${item.stage}${item.who}` : null;
  // Combat's windows have their own sounds (the attack's shing, the block's shield);
  // a creature no one could answer isn't asked about at all (it resolves by itself).
  const combatWindow = !!item?.doing && item.doing.kind === 'window';
  const unanswered = !!state && autoLets(state, item);
  useEffect(() => {
    if (itemId && heard.current !== itemId && !combatWindow && !unanswered) playSfx(SFX.cardLand);
    heard.current = itemId;
    setLetAll(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);

  // What the other player's ability is aimed at, marked on the board.
  const answering = item?.stage === 'answer' && !asking;
  const targets = view?.targets;
  useEffect(() => {
    if (!answering || !targets?.length) return;
    useUIStore.getState().setMarks(Object.fromEntries(targets.map((c) => [c.id, { role: 'target' } satisfies CardMark])));
    return () => useUIStore.getState().setMarks(null);
  }, [answering, targets]);

  // A question about a die waits for the die to land (DiceFx.tsx).
  const rolling = item?.stage === 'choose' && (item.step === 'bend' || item.step === 'total') ? item.id : null;
  const [landed, setLanded] = useState<string | null>(null);
  useEffect(() => {
    if (!rolling) return;
    const t = window.setTimeout(() => setLanded(rolling), prefersReducedMotion() ? 0 : DIE_LANDS_MS);
    return () => window.clearTimeout(t);
  }, [rolling]);

  if (!state || (rolling && landed !== rolling)) return null;
  if (asking?.learn) {
    const { ctx } = asking;
    return (
      <LearnChooser
        key={asking.key}
        title={asking.title === 'Learn' ? `Learn ${ctx.n}` : `${asking.title}: Learn ${ctx.n}`}
        cards={choicesFor(ctx, asking.picks[0]).map((c) => c.card)}
        half={ctx.me === viewer ? 'bottom' : 'top'}
        onDone={(bottom, top) => asking.send([bottom, top])}
      />
    );
  }
  if (asking?.divide && item && isCardItem(item) && item.doing.ask?.division) {
    return <DividePanel key={asking.key} state={state} division={item.doing.ask.division} title={asking.title} onDone={(ids) => asking.send([ids])} />;
  }
  if (asking) return <Chooser key={asking.key} asking={asking} />;
  if (!view || !item || unanswered) return null;
  const name = (p: PlayerId) => state.players[p].name;
  const click = (run: () => void) => () => {
    playSfx(SFX.click);
    run();
  };

  if (!mine) {
    const takeBack = view.canTakeBack && item.player === viewer;
    return (
      <div className="ability-prompt is-waiting" role="status">
        <div className="ability-bar">
          <div className="ability-words">
            <span className="ability-title">{view.title}</span>
            <span className="ability-text">
              {item.stage === 'answer' ? (item.responding ? `${name(item.who)} is responding…` : `Waiting for ${name(item.who)} to answer…`) : `${name(item.who)} is choosing…`}
            </span>
          </div>
          {takeBack && (
            <div className="ability-buttons">
              <button type="button" className="ability-btn" title="Undo it: what you paid comes back" onPointerOver={hoverSoundFor} onClick={click(() => dispatch({ type: 'TAKE_BACK', player: item.player, item: item.id }))}>
                Take Back
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Sentences to choose between go one under another.
  const tall = !!view.options && (view.options.length > 4 || view.options.some((o) => o.label.length > 26));
  const inCombat = isCardItem(item) && item.doing.kind === 'window';
  const usable = item.stage === 'answer' && !item.responding ? usableNow(state, item.who) : null;
  const ready = usable ? usable.cast.size + usable.ability.size : 0;
  const answer = (a: 'ok' | 'respond' | 'countered') => click(() => dispatch({ type: 'ANSWER_ABILITY', player: item.who, item: item.id, answer: a, ...(a === 'ok' && letAll ? { letAll: true } : {}) }));
  const letThem = (
    <label className="ability-let-all" title="Let everything the other player does this turn happen without asking you. You still choose your blockers">
      <input type="checkbox" checked={letAll} onChange={(e) => setLetAll(e.target.checked)} />
      Don’t ask again this turn
    </label>
  );
  const able = ready > 0 && <i className="ability-ready"> Glowing cards can respond: drag one from your hand, or click one in play.</i>;
  // Between combat's steps: Continue is beside the Nexus Lord, with everything else that moves the turn along.
  if (inCombat && item.stage === 'answer' && !item.responding) {
    return (
      <>
        <div className="ability-prompt is-theirs is-strip" role="status">
          <div className="ability-bar">
            <span className="ability-text">
              {ended(view.text)}
              {able}
            </span>
          </div>
        </div>
        <ActionSlot more={letThem}>
          <button type="button" className="pass-action-btn pass-action-btn-active is-main" title="Go on with combat" onPointerOver={hoverSoundFor} onClick={answer('ok')}>
            Continue
          </button>
        </ActionSlot>
      </>
    );
  }
  return (
    <div className={`ability-prompt${item.stage === 'answer' ? ' is-theirs' : ''}${tall ? ' is-tall' : ''}`} role="region" aria-label={view.title}>
      <div className="ability-bar">
        {!inCombat && <SourceCard card={view.source} />}
        <div className="ability-words">
          <span className="ability-title">
            {item.stage === 'answer' && item.player !== item.who && !inCombat && `${name(item.player)}: `}
            {view.title}
          </span>
          <span className="ability-text">
            {item.responding ? 'Play your response by hand. It resolves first; then say what happened to this.' : ended((item.stage === 'choose' && view.ask) || view.text)}
            {able}
            {!item.responding && !!view.targets.length && <b> Chosen: {view.targets.map((c) => (c.zone === 'nexusLord' ? name(c.owner) : c.name)).join(', ')}</b>}
          </span>
        </div>
        <div className="ability-buttons">
          {item.stage === 'answer' && !item.responding && (
            <>
              {letThem}
              <button type="button" className="ability-btn is-quiet" title="Respond with something the game can’t do for you, then say what happened to this" onPointerOver={hoverSoundFor} onClick={answer('respond')}>
                By Hand
              </button>
              <button type="button" className="ability-btn is-main" onPointerOver={hoverSoundFor} onClick={answer('ok')}>
                OK
              </button>
            </>
          )}
          {item.stage === 'answer' && item.responding && (
            <>
              <button type="button" className="ability-btn" onPointerOver={hoverSoundFor} onClick={answer('countered')}>
                It Was Countered
              </button>
              <button type="button" className="ability-btn is-main" onPointerOver={hoverSoundFor} onClick={answer('ok')}>
                It Resolves
              </button>
            </>
          )}
          {item.stage === 'choose' && view.canTakeBack && (
            <button type="button" className="ability-btn is-undo" onPointerOver={hoverSoundFor} onClick={click(() => dispatch({ type: 'TAKE_BACK', player: item.player, item: item.id }))}>
              Take Back
            </button>
          )}
          {view.options?.map((o) => (
            <button
              key={o.value}
              type="button"
              className={`ability-btn${o.value ? ' is-main' : ''}`}
              disabled={!!o.off}
              title={o.off || undefined}
              onPointerOver={hoverSoundFor}
              onClick={click(() => dispatch({ type: 'CHOOSE', player: item.who, item: item.id, option: o.value }))}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The card it comes from, small; pointing at it shows it in the preview. */
function SourceCard({ card }: { card?: CardInstance }) {
  if (!card?.imageUrl) return null;
  const show = (id: string | null) => useUIStore.getState().setHoveredCard(id);
  return (
    <span className="ability-source" title={card.name} onPointerEnter={() => show(card.id)} onPointerLeave={() => show(null)}>
      <img src={card.imageUrl} alt="" draggable={false} />
    </span>
  );
}

/** With its full stop. */
const ended = (text: string) => (!text || /[.?!…]$/.test(text) ? text : `${text}.`);

const faceOf = (c: CardInstance) => (c.type === 'NexusLord' && c.isFlipped ? (c.backImageUrl ?? c.imageUrl) : c.imageUrl);

/** Choosing cards: one question after another, then all sent at once. */
function Chooser({ asking }: { asking: Asking }) {
  const { picks, ctx, spare } = asking;
  const [done, setDone] = useState<string[][]>([]);
  const [current, setCurrent] = useState<string[]>(picks[0]?.start ?? []);
  const pick = picks[done.length] as Pick | undefined;
  const at = useMemo(() => ({ ...ctx, picks: done }), [ctx, done]);
  const choices = useMemo(() => (pick ? choicesFor(at, pick, spare) : []), [at, pick, spare]);
  const { min, max } = pick ? pickRange(at, pick, choices) : { min: 0, max: 0 };
  // Something chosen has left the board meanwhile.
  const chosen = useMemo(() => current.filter((id) => choices.some((c) => c.card.id === id)), [current, choices]);

  const next = (ids: string[]) => {
    const all = [...done, ids];
    if (all.length >= picks.length) asking.send(all);
    else {
      setDone(all);
      setCurrent(picks[all.length]?.start ?? []);
    }
  };
  // One to choose: clicking it is choosing it. (A list waits for Confirm: those cards want reading.)
  const single = max === 1 && min === 1 && !pick?.list && !pick?.wait;
  const add = (choice: Choice) => {
    playSfx(SFX.click);
    // Put the card preview away: it would hang over what comes next.
    useUIStore.getState().setHoveredCard(null);
    if (single) return next([choice.card.id]);
    const { id } = choice.card;
    const n = chosen.filter((c) => c === id).length;
    // Clicked again when it can't take any more: off it comes.
    if (n > 0 && (n >= choice.cap || chosen.length >= max)) setCurrent(chosen.filter((c) => c !== id));
    else if (chosen.length < max) setCurrent([...chosen, id]);
    else if (max === 1) setCurrent([id]);
  };
  const back = () => (done.length ? (setDone(done.slice(0, -1)), setCurrent([])) : asking.no?.run());

  // The cards on the board that can be chosen glow, and left clicks go to them.
  const onBoard = !!pick && !pick.list;
  const picked = done.flat();
  const { undo } = asking;
  const live = useRef({ choices, add, back, picked, undo });
  useEffect(() => {
    live.current = { choices, add, back, picked, undo };
  });
  const from = onBoard ? asking.from : undefined;
  const { stack: fromStack, card: fromCard } = from ?? {};
  useEffect(() => {
    if (!fromStack && !fromCard) return;
    useUIStore.getState().setAimFrom({ stack: fromStack, card: fromCard });
    return () => useUIStore.getState().setAimFrom(null);
  }, [fromStack, fromCard]);
  useEffect(() => {
    if (!onBoard) return;
    const marks: Record<string, CardMark> = {};
    choices.forEach(({ card, cap, extra }) => {
      const n = chosen.filter((c) => c === card.id).length;
      marks[card.id] = { role: n ? 'picked' : 'legal', ...(cap > 1 && n ? { n } : {}), ...(extra ? { note: `+${extra} Resonance` } : {}) };
    });
    done.flat().forEach((id) => (marks[id] = { role: 'picked' }));
    useUIStore.getState().setMarks(marks);
  }, [onBoard, choices, chosen, done]);
  useEffect(() => () => useUIStore.getState().setMarks(null), []);
  useEffect(() => {
    const stop = onBoardClicks((e, id, aside) => {
      const { choices, add, picked, undo } = live.current;
      const choice = onBoard && id ? choices.find((c) => c.card.id === id) : undefined;
      // Anywhere else on the board: they've changed their mind.
      const off = !choice && aside && !!undo && !(id && picked.includes(id));
      if (!off && !(onBoard && id)) return;
      e.stopPropagation();
      e.preventDefault();
      if (choice) add(choice);
      else if (off) {
        playSfx(SFX.click);
        useUIStore.getState().setHoveredCard(null);
        undo();
      }
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') live.current.undo?.();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      stop();
      window.removeEventListener('keydown', onKey);
    };
  }, [onBoard, asking.key]);

  if (!pick) return null;
  const shown = pick.list ? (pick.show ? pick.show(at) : choices.map((c) => c.card)) : [];
  // No more different cards than that, adding up to no more than that, and nothing else wrong with them.
  const sum = pick.total ? chosen.reduce((n, id) => n + pick.total!.of(choices.find((c) => c.card.id === id)!.card), 0) : 0;
  const wrong = (pick.most && new Set(chosen).size > pick.most ? `Choose at most ${pick.most}` : null) ?? (pick.total && sum > pick.total.max ? `${pick.total.name}: ${sum} of ${pick.total.max} at most` : null) ?? pick.fits?.(chosen) ?? null;
  const enough = chosen.length >= min && !wrong;
  const unit = pick.unit ?? '';
  const count = unit ? `${max - chosen.length} ${unit}${unit === 'counter' && max - chosen.length !== 1 ? 's' : ''} left` : `${chosen.length} of ${min === max ? max : `up to ${max}`}`;
  return (
    <div className={`ability-prompt is-choosing${pick.list ? ' has-cards' : ''}`} role="region" aria-label={asking.title}>
      {pick.list && (
        <div className="ability-cards">
          {shown.length === 0 && <span className="ability-none">{pick.none ?? 'There is nothing to choose.'}</span>}
          {shown.map((card) => {
            const choice = choices.find((c) => c.card.id === card.id);
            const on = chosen.includes(card.id);
            return (
              <button key={card.id} type="button" className={`ability-card${on ? ' is-on' : ''}`} disabled={!choice} title={card.name} onPointerOver={hoverSoundFor} onClick={() => choice && add(choice)}>
                {faceOf(card) ? <img src={faceOf(card)} alt={card.name} draggable={false} /> : <span className="ability-card-name">{card.name}</span>}
              </button>
            );
          })}
        </div>
      )}
      <div className="ability-bar">
        <SourceCard card={asking.source} />
        <div className="ability-words">
          <span className="ability-title">{asking.title}</span>
          <span className="ability-text">
            {asking.text && asking.text !== pick.prompt ? `${asking.text} ` : ''}
            {asking.text && !pick.list && asking.text !== pick.prompt ? '' : ended(pick.prompt)}
            {asking.about && asking.about !== pick.prompt && <i className="ability-about">{asking.about}</i>}
          </span>
        </div>
        <div className="ability-buttons">
          {!single && <span className={`ability-count${wrong ? ' is-wrong' : ''}`}>{wrong ?? count}</span>}
          <button type="button" className="ability-btn" onPointerOver={hoverSoundFor} onClick={back} hidden={!done.length && (!asking.no || (pick.min === 0 && asking.no.label === 'Skip'))}>
            {done.length ? 'Back' : asking.no?.label}
          </button>
          {!single && (
            <button
              type="button"
              className="ability-btn is-main"
              disabled={!enough}
              onPointerOver={hoverSoundFor}
              onClick={() => {
                playSfx(SFX.click);
                next(chosen);
              }}
            >
              Confirm
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
