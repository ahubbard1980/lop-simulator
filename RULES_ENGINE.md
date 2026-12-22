# Rules engine: how the game plays its own cards

Goal: the game carries out the rules and the cards by itself, accurately, and a
new card works because of how it's worded, not because someone coded it.

Authority: **Comprehensive Rules 2.3**, then the card's current text. Section
numbers below (§) are from that document.

## Two halves

**1. The rules core** knows the game and no cards: turn, priority, stack,
combat, damage, deaths, triggers.

**2. The card reader** turns a card's text into parts the core can run. It
knows wordings, not names.

```
card text ──> reader ──> parts ──> rules core ──> board
(Card Editor)            (data)    (same for every card)
```

## The parts

Every ability is one of four kinds, built from the same pieces:

| Piece | Examples |
|---|---|
| **Kind** | spell effect, activated, triggered, always on |
| **When** (triggers) | summoned, attacks, dies, start or end of turn, you Learn, you gain life, inflicts combat damage |
| **How often** | each time, the first time each turn, once each turn |
| **Cost** | Resonance, Focus, exhaust, sacrifice, remove a counter, banish from the Dustrealm |
| **While / if** | Leadership or Intelligence 4+, have initiative, Ascended, Opener, Intervene was paid, spent Focus this turn |
| **Choose** | who chooses, what is legal, how many, "up to", one mode or both |
| **Amount** | a number, X = Leadership, Intelligence, Focus spent, counters, a die |
| **Do** | draw, discard, mill, Learn, Siphon, damage, gain or lose life or Focus, counters, conjure, destroy, banish, return, pump, give a keyword, exhaust, ready, take control, counter a spell, search, roll |
| **How long** | at once, until end of turn, while this is on the field |

Keywords (Soar, Hunt, Ward, Venom…) belong to the core, written once each.

Example. Silverdawn Officer, *"When this is summoned, if your Leadership is 4 or
greater, conjure a 1/1 arcane Elf Soldier"*:

```
triggered · when: this is summoned · if: Leadership >= 4 · do: conjure 1 × 1/1 Elf Soldier
```

Always-on attack and defense bonuses already work this way
(`src/engine/stats.ts`), for every card and both sides of every Lord.

## Coverage (17 December 2026)

The reader understands every sentence of all 271 cards that aren't Lords or
tokens. Twelve of them needed the exception library below.

## The exception library

Some cards do something no ordinary part covers. They aren't coded one card at a
time. Each unusual thing is a **template family** in `rules/exceptions.ts`: a
named pattern, the wordings that call it, and the parts it becomes. A new card
worded the same way works with no new code. The registry `TEMPLATES` lists them.

| Family | Wording it reads | What it does | First used by |
|---|---|---|---|
| Copies | "copy it", "and you may make new choices", "choose another creature for the copy" | Puts a copy of a Chant or Edict on the stack. It isn't cast and costs nothing (§16.2). It keeps its choices unless new ones are allowed. Works on a Lord's Edict too. | Hall of Echoes, Parallax Channeler |
| Redirects | "you choose a legal X instead", "any legal X" | Changes what a Chant or ability chose, among what it could legally have chosen | Fateweaver |
| Replacements | "would inflict damage… inflict X instead", "the first time this would be sacrificed… instead" | Changes an event before it happens. Damage amounts first, then Resistance, then Ward. | True-Light Channeler, Veiled Covenant |
| Lasting links | "for as long as this remains exhausted", "while that creature remains banished", "when this becomes ready or leaves the field" | Ties two cards together. When the link breaks, it ends itself: control goes back, a creature is destroyed, or a borrowed keyword goes. | The Oath Cinch, Radiance, True-Light Colossus |
| Readying choices | "this does not ready next turn", "you may choose to not ready this" | Keeps a card exhausted through the next turn's start | The Oath Cinch, Radiance |
| Borrowed keywords | "choose one keyword ability that creature has" | Gains a keyword from another card for as long as a link lasts | True-Light Colossus |
| Dice choices | "for each roll of 4-6, choose one more", "reroll any number of those dice", "reroll and choose one of the results", "other effects cannot modify or reroll this result" | Dice that add choices, the card's own rerolls, and results nothing else may change | Riftstorm Colossus, Tyrant of the Scarlet Rift |
| Piles | "separates their creatures into an odd pile and even pile", "only creatures in the pile matching the result can block" | The enemy splits their creatures; a die picks which pile may block | Tyrant of the Scarlet Rift |
| Marks | "reveal their hand and you choose a card from it", "when they play that card" | Marks a card in the enemy's hand. It stays revealed, and a trigger watches for it being played. | Priest of Valthorian |
| Curses and used-up choices | "curse an enemy", "the cursed enemy chooses one that hasn't been chosen yet", "after all options have been chosen" | The enemy makes the choice; each option can be used once; the card notices when all are used | Veiled Covenant |
| Deck top | "reveal the top card of your deck… cast it without paying its Resonance cost" | Reveals the top card and offers a free cast if it qualifies | Scripts of the Codex |

How it fits: the reader tries the ordinary wordings first and asks the library
only when none of them match. The library returns ordinary parts plus a few new
ones (`copy`, `redirect`, `tie`, `piles`, `mark`, `curse`…). `rules/special.ts`
carries those new parts out, and `rules/lasting.ts` keeps links and replacements.
Links are checked with the other state checks (§14), so they end the moment they
should. Each family has its own tests.

To add a family: put the wording in `exceptions.ts`, any new part in `parts.ts`,
the doing in `special.ts`, and a test.

## The rules core

- **Events.** Everything that happens is recorded as an event (entered, died,
  attacked, gained life…). Triggers watch events, never the cards that caused them.
- **Stack and responses** (§6.5–6.12). Spells, abilities and triggers wait on one
  stack. The opponent of whatever was added responds first, two declines in a row
  resolve the top one, then it checks and asks again.
- **Trigger order** (§5.1). The player without Initiative puts theirs on first.
- **Checks after everything** (§14). 0 life, 0 Defense, lethal damage, Venom, lost
  Sigils, duplicate Champions and Ancients, repeated until nothing changes.
- **Damage in one place** (§10). Resistance, then Ward, then inflict, with Absorb
  and Venom.
- **Combat** (§9). Declare attackers, responses (defender first), blocks,
  responses, Swiftstrike damage, normal damage, finish. Hunt, Stampede, Impose,
  Soar, Reach and Guard are rules of these steps.

## Keeping it accurate

- A sentence the reader can't fully read is never half-done. That ability is marked
  **by hand**, and the player does it as today.
- Where a card needs judgment, the game asks.
- Every result can be undone, and the by-hand controls stay.
- The Rules' worked examples (§19) become tests, with a test for each part.
- The Card Editor will show what the game understood before a card is published.

## Where it is

Engine, in `src/engine/rules/`:

| File | Does |
|---|---|
| `words`, `phrases`, `clauses`, `statics`, `read` | card text into parts (`parts` lists them) |
| `truth`, `legal` | what fits a description, what can be chosen |
| `cast`, `costs` | playing cards and abilities, and why not |
| `run`, `moves`, `damage`, `checks` | carrying the parts out |
| `events`, `triggers` | what happened, and what that sets off |
| `combat`, `flow` | combat's steps, and what happens next |
| `view` | how a question looks to the prompt |
| `exceptions`, `special`, `lasting` | the exception library: unusual wordings, doing them, links and replacements |

`src/engine/turn.ts` passes the Action and turns. The Nexus Lords keep their own
entries (`lordAbilities.ts`) on the same stack.

Screen, in `src/components/`: `playCards.ts` (what a drag or click means),
`CombatBar` (attackers, blockers, the steps; its buttons are beside the Nexus
Lord, `ActionSlot`), `aim` (choosing on the board with an arrow, and clicking
away to undo), `CombatFx` (the blows, from
`state.blows`), `DividePanel` (sharing out damage), `AbilityMenu`,
`AbilityPrompt`, `Notice` (why not, and "Put it there anyway").

The tutorial (`src/tutorial`) is a real game on this engine: its script asks for
the player's moves and makes Khaz's. In Practice no one sits across
the table, so the Action is always the player's.

## Decided

- Seralyth's Shatter counts only the Frost counters Seralyth's controller put there.
- Riftstorm Colossus: the same option may be chosen more than once.
- Veiled Covenant: the cursed player can't pick an option that would do nothing
  unless nothing else is left.
- Scripts of the Codex: a revealed card you don't cast goes to your hand.
- A changed damage amount (True-Light Channeler) applies before Resistance and Ward.
  When a Lord's ability deals the damage, the swap is used only if it's more damage
  to the enemy.
- What triggers together goes on the stack one at a time, bottom first (the player
  without Initiative's), each choosing its targets as it goes on (§5.1, §6.10). A
  Lord's ability chooses as it resolves, so it never holds the others back.
- Mutate-instead-of-damage comes after Resistance and Ward (§10.5): only what gets
  through becomes counters. "If a Spawn would inflict combat damage" is combat only.
  Mutate counters have one name everywhere: `-1/-1 Mutate`.
- An Interrupt is cast in response; as an Action only when it says it may be your
  first one (Codex Footnote, Instinctive Strike — §4.5, §6.8). Practice is exempt.
- Veil stops enemy Chants and abilities, not a Sigil or permanent being cast (§10.8).
- Online: only the seat with the Action passes it or ends the turn (outside
  Concentrate); only the seat resolving start-of-turn triggers clicks them off. A
  game records the version it began on; a different version can't send moves.

## Next

1. The Card Editor shows what the game understood before a card is published.
