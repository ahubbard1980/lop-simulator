// Everything Curasais says in the tutorial, in order. script.ts says these by
// name; scripts/makeTutorialVoice.mjs turns them into voice clips, one per
// line, named after it (src/tutorial/voice/<name>.mp3). Change a line here
// and run the script again: only the changed lines are made anew.
// **Double asterisks** mark a game term.

export const LINES = {
  // Turn 1
  't1-01-welcome': "I'm Curasais, your **Nexus Lord**. This is your first game, and I'll be with you for every move. It only lasts five turns.",
  't1-02-opening-hand': 'These six cards are your opening hand. You could trade away cards you dislike, but this one has all we need. Press **Keep Hand**.',
  't1-03-the-goal': 'You and Khaz each start with **20 Life**, shown here as Health. Bring Khaz down to 0 and you win.',
  't1-04-leylines': 'Every turn, each player draws a card and may play one **Leyline**. Leylines are your energy. Drag one onto your Leyline Row.',
  't1-05-initiative': "This marker shows who has the **Initiative**. They act first, and it switches sides every turn. Right now it's pointing at you.",
  't1-06-cast-acolyte': 'Your first creature! **Dawnsong Acolyte** costs 1, shown in its top-left corner. Drag it onto your field.',
  't1-07-channeling': "Your Leyline turned sideways to pay. That's **Channeling**: one Leyline gives 1 **Resonance**, the energy that pays for cards. It'll be ready again next turn.",
  't1-08-new-arrivals': "The sword is its **Attack**, the shield its **Defense**. New creatures arrive **exhausted** (sideways) and **Bound**, so this one can't attack or block yet.",
  't1-09-taking-turns': 'Players take turns doing one thing at a time, called an **Action**. Casting the Acolyte was yours. Press **Pass Action** to hand over to Khaz.',
  't1-10-pass-again': 'Khaz did nothing and passed it straight back. You have nothing left to play either, so **pass** again. Two passes in a row end the round of Actions.',
  't1-11-concentrate': "This is the **Concentrate** phase. A Leyline you didn't spend can give you 1 **Focus** instead. That's why Khaz held back.",
  't1-12-focus': "Resonance you don't spend is lost at the end of the turn. **Focus stays** until you use it, and it powers your Nexus Lord.",
  't1-13-new-turn': "Your Leyline is already spent, so there's nothing for you to do here. Press **New Turn**.",

  // Turn 2
  't2-01-leyline': 'Turn 2. Your cards readied, you drew one, and the Initiative moved to Khaz. Start with your Leyline for the turn.',
  't2-02-khaz-edict': "Khaz spent that Focus on an **Edict**, the power printed on their Nexus Lord. It made a 1/1 Skeleton, which arrived exhausted, so it can't block this turn.",
  't2-03-cast-knight': 'Your Action. Cast **Knight of the Final Light** for 2, and keep an eye on your Acolyte.',
  't2-04-gain-focus': 'When this Knight is summoned, you gain **1 Focus**.',
  't2-05-acolyte-wakes': 'Gaining Focus woke up your Acolyte. The first time you gain Focus each turn, it gets **+1/+1** until the end of the turn.',
  't2-06-first-knight': 'Now I can help. The first time a **Knight** joins you each turn, choose a creature to get +1/+1. Click your **Dawnsong Acolyte**.',
  't2-07-attack': "Your 1/1 is now a 3/3! Right after your Action you may **attack**, once each turn. The Acolyte arrived last turn, so it's no longer Bound. Click it to attack.",
  't2-08-clean-hit': 'Khaz had no ready creature to block, so all 3 damage hit their Life. Attacking **exhausted** your Acolyte. It readies next turn.',
  't2-09-pass': "That's your Action and your attack. **Pass** to Khaz.",
  't2-10-same-rules': "Khaz casts Bonefield Watcher, which sends 2 cards from their deck to the discard pile. Like your creatures, it arrives exhausted and **Bound**, so it can't block until next turn.",
  't2-11-pass-again': "You've spent both Leylines, so **pass**.",
  't2-12-new-turn': "Nobody saved a Leyline, so there's no Focus to gain. Press **New Turn**.",

  // Turn 3
  't3-01-leyline': 'Turn 3, and the Initiative is yours. Play your Leyline.',
  't3-02-rush': "Cast **Shardling Skitterer** for 3. It has **Rush**: it arrives ready and isn't Bound, so it can attack the turn you play it.",
  't3-03-hold-attack': "You could attack now, but you only get **one attack each turn**. My Edict can make it stronger, and that's a separate Action. **Pass** to Khaz first.",
  't3-04-prepared': "Hollow Shade isn't sideways. That's **Prepared**: it arrives ready, so it can block right away. It's still Bound, so it can't attack until next turn.",
  't3-05-your-edict': "You have 1 Focus, so use **my Edict**: 1 Focus makes a 1/1 Knight. You get one Edict a turn, and can't Concentrate on a turn you use one. Click me.",
  't3-06-ascension': "See my **Ascension** counters? I gain one for every Knight that joins you. That's 2. At **7**, I transform into something greater.",
  't3-07-boost-acolyte': "It's your first Knight this turn, so you get my +1/+1 again. Click your **Dawnsong Acolyte**.",
  't3-08-attack': 'Now attack with three at once. Click **Shardling Skitterer**, **Knight of the Final Light** and **Dawnsong Acolyte**.',
  't3-09-double-block': 'Khaz blocks your Skitterer with two creatures at once! Hollow Shade only arrived this turn, but being **Prepared**, it was ready in time.',
  't3-10-trading-blows': 'Together they hit for 4, so your Skitterer died, but it took Hollow Shade with it. Nobody blocked your other two, so Khaz took 4 damage.',
  't3-11-pass': 'That was your attack for the turn. **Pass** to Khaz.',
  't3-12-tempting-fragment': "Khaz casts **Tempting Fragment** on the Skeleton. It's an **Enchantment**: it stays attached, making the Skeleton a 3/3. But it has a price, as you'll see next turn.",
  't3-13-counterattack': "Khaz attacks back with the one creature that didn't block! Yours are all **exhausted**, so none of them can block.",
  't3-14-price-of-attacking': "3 damage. That's the price of attacking with everyone: nobody was left to defend. At 17 Life, you can afford it.",
  't3-15-pass-again': "Your Leylines are spent and you've already attacked, so **pass**.",
  't3-16-new-turn': "You used an Edict this turn, so you can't Concentrate. Press **New Turn**.",

  // Turn 4
  't4-01-leyline': 'Turn 4. Khaz acts first this time. Play your Leyline.',
  't4-02-fragment-price': "Here's that price. At the start of every turn, Tempting Fragment costs Khaz 2 Life. Now they're down to 11.",
  't4-03-under-attack': "Khaz casts Oathbound Skirmisher, which also has **Rush**, and attacks with everything. That's 8 damage coming at you!",
  't4-04-intervene': 'Khaz went first, so your Leylines are all ready. Holy Fire is a **Ritual**, a spell you normally cast as your own Action. But with **Intervene 1**, you can pay 1 extra to cast it in response to Khaz.',
  't4-05-cast-holy-fire': 'Drag **Holy Fire** onto your field. It costs 2, plus 1 to Intervene: three of your four Leylines.',
  't4-06-aim-holy-fire': 'Holy Fire deals 2 damage to a creature. Click the **Oathbound Skirmisher**.',
  't4-07-dustrealm': "Stopped before it reached you! Creatures that die and spells you've used go to the **Dustrealm**, your discard pile.",
  't4-08-blocking': 'Two attackers are still coming. Each of your **ready** creatures may block one of them. Blocking exhausts the blocker.',
  't4-09-block-watcher': 'Block with your Knight of the Final Light: drag the small **gold arrow** on its bottom edge onto **Bonefield Watcher**.',
  't4-10-swiftstrike': "Your Knight has **Swiftstrike**: it hits first, so the Watcher died before it could strike back. The Skeleton got through for 3, and that's fine. **You don't have to block everything.**",
  't4-11-raised': "Bonefield Watcher was a Skeleton, and Khaz has a power for that: they paid 1 to raise a 1/1 Skeleton in its place. It arrived exhausted, so it can't block yet.",
  't4-12-counterattack': 'Khaz attacked with everything, so nothing is left to block. Attacking can be your whole Action. Click **Dawnsong Acolyte** and your 1/1 **Knight**.',
  't4-13-steadfast': "2 damage! Your 1/1 Knight is still ready because it has **Steadfast**: attacking doesn't exhaust it, so it can still block.",
  't4-14-pass': 'You have one Leyline left. Hold on to it and **pass**.',
  't4-15-pass-again': 'Khaz has spent everything too. **Pass** again to end the round of Actions.',
  't4-16-concentrate': 'You saved a Leyline and used no Edict this turn, so now you can **Concentrate**. Click your ready Leyline to gain 1 Focus.',
  't4-17-new-turn': 'That Focus will be there when you need it. Press **New Turn**.',

  // Turn 5
  't5-01-leyline': 'Turn 5, with the Initiative on your side. Play your Leyline.',
  't5-02-final-turn': "Tempting Fragment took 2 more, so Khaz has **7 Life**. You have 5 Leylines, 1 Focus, and 2 of the 7 Knights I need to Ascend. Let's build one huge attack.",
  't5-03-let-khaz-commit': 'But not yet. Your creatures can only deal 4 damage, and Khaz has blockers ready. **Pass**, and let Khaz make the first move.',
  't5-04-dark-bargain': "Khaz cast **Flesh for Favor**, giving up 2 Life for 4 Focus to spend next turn. Corruption always has a price. Let's make sure there is no next turn.",
  't5-05-once-more': "Khaz is at 5 Life and thinks they're safe from your 4 damage. **Pass** once more.",
  't5-06-all-in': 'Khaz throws everything at you: **7 damage**. You could block, but blockers exhaust, and you need them ready to attack. At 14 Life you can take it.',
  't5-07-the-opening': 'Now every creature Khaz has is exhausted. Time to strike! Start with my **Edict**: click me to spend the Focus you saved.',
  't5-08-boost-acolyte': 'Three Knights. Give my +1/+1 to your **Dawnsong Acolyte**.',
  't5-09-pass': 'You have two more cards to play, one Action at a time. **Pass** to Khaz.',
  't5-10-cast-knight': 'Khaz has nothing left to do. Cast your second **Knight of the Final Light**.',
  't5-11-four-knights': 'Four Knights, 1 more Focus, and your Acolyte is a 3/3 again.',
  't5-12-pass': 'One more step. **Pass** to Khaz.',
  't5-13-for-lumoria': 'Every creature Khaz has is still exhausted, so nothing can block. This is it: spend your last 3 Leylines on **For Lumoria!**',
  't5-14-ascended': '**Seven Knights. I Ascend!** Every Nexus Lord has a goal like this, with stronger powers waiting on the other side.',
  't5-15-finish-it': "For Lumoria! was your Action, so attack right behind it. That's 6 damage against 5 Life. Click your **Dawnsong Acolyte**, **Knight of the Final Light** and first 1/1 **Knight**.",
  // On the closing screen (TutorialLayer.tsx)
  't5-16-congratulations': "You did it! Khaz has fallen, and you led every step of the charge. I'm proud to have fought beside you. Now choose a deck, and make the next battle your own.",
} satisfies Record<string, string>;

export type LineId = keyof typeof LINES;

const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/** A line as it should be read aloud: a 3/3 is "a three three". */
export function spoken(id: LineId): string {
  return LINES[id]
    .replaceAll('**', '')
    .replaceAll('+1/+1', 'plus one, plus one')
    .replace(/(\d)\/(\d)/g, (_, attack: string, defense: string) => `${DIGITS[+attack]} ${DIGITS[+defense]}`);
}
