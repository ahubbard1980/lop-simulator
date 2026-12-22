// Everything Curasais says in the tutorial, in order. script.ts says these by
// name; scripts/makeTutorialVoice.mjs turns them into voice clips, one per
// line, named after it (src/tutorial/voice/<name>.mp3). Change a line here
// and run the script again: only the changed lines are made anew.
// **Double asterisks** mark a game term.

export const LINES = {
  // Turn 1
  't1-01-welcome': "I'm Curasais, your **Nexus Lord**. This is your first game, and I'll be with you for every move. It only lasts six turns.",
  't1-02-opening-hand': 'These six cards are your opening hand. You could trade away cards you dislike, but this one has all we need. Press **Keep Hand**.',
  't1-03-the-goal': 'You and Khaz each start with **20 Life**, shown here as Health. Bring Khaz down to 0 and you win.',
  't1-04-phases':
    'Every turn has the same parts, and this track always shows where you are. **Beginning**: draw a card and play a Leyline. **Action**: take turns acting. Attacking opens **Combat**. **Concentrate**: turn a spare Leyline into Focus.',
  't1-05-leylines': "This is the **Beginning**. You've drawn a card, and each player may play one **Leyline** a turn. Leylines are your energy. Drag one onto your Leyline Row.",
  't1-06-initiative': "Now the **Action** phase. This marker shows who has the **Initiative**. They act first, and it switches sides every turn. Right now it's pointing at you.",
  't1-07-cast-acolyte': 'Your first creature! **Dawnsong Acolyte** costs 1, shown in its top-left corner. Drag it onto your field.',
  't1-08-channeling': "Your Leyline turned sideways to pay. That's **Channeling**: one Leyline gives 1 **Resonance**, the energy that pays for cards. It'll be ready again next turn.",
  't1-09-the-stack': 'Cards you cast wait here, on **the stack**, in case your opponent wants to respond. On a creature, the sword is its **Attack** and the shield its **Defense**.',
  't1-10-no-actions': 'Neither of you has anything left to do, so the game moved on by itself. This is the **Concentrate** phase.',
  't1-11-concentrate': 'Khaz kept a Leyline ready, and it has **Concentrate** written on it. Exhausting it in this phase gave them 1 **Focus**.',
  't1-12-focus': "Resonance you don't spend is lost at the end of the turn. **Focus stays** until you use it, and it powers your Nexus Lord.",
  't1-13-new-turn': "Your Leyline is already spent, so there's nothing for you to do here. Press **New Turn**.",

  // Turn 2
  't2-01-leyline': 'Turn 2. Your cards readied, you drew one, and the Initiative moved to Khaz. Start with your Leyline for the turn.',
  't2-02-khaz-edict': 'Khaz spends that Focus on an **Edict**, the power of their Nexus Lord. Before it happens, you get a chance to respond. You have no answer yet, so press **OK**.',
  't2-03-new-arrivals': "It made a 1/1 Skeleton. New creatures arrive **exhausted** (sideways), so they can't block, and **Bound**, so they can't attack until next turn.",
  't2-04-cast-knight': 'Your Action. Cast **Knight of the Final Light** for 2, and keep an eye on your Acolyte.',
  't2-05-acolyte-wakes': 'That Knight gave you **1 Focus**, and it woke up your Acolyte. The first time you gain Focus each turn, it gets **+1/+1** until the end of the turn.',
  't2-06-first-knight': 'Now I can help. The first time a **Knight** joins you each turn, choose a creature to get +1/+1. Click your **Dawnsong Acolyte**.',
  't2-07-ways-to-attack': 'Your 1/1 is now a 3/3! You can **attack** in two ways: right after you take an Action, like now, or as your whole Action. Either way, only **once each turn**.',
  't2-08-attack': 'You just cast your Knight, so attack right behind it. Press **Attack**, choose your **Dawnsong Acolyte**, and send it in.',
  't2-09-clean-hit': 'Khaz had no ready creature to block, so all 3 damage hit their Life. Attacking **exhausted** your Acolyte. It readies next turn.',
  't2-10-hover': 'Khaz is casting a creature. You can read any card up close by **pointing at it**, even while Khaz is still casting it. Try it: point at **Bonefield Watcher**.',
  't2-11-watcher': 'You can do that whenever you like, with any card you can see. This one sends 2 cards from Khaz\'s deck to their discard pile.',
  't2-12-save-focus': "Khaz has nothing left to do, so the Action is still yours. You have 1 Focus, but my bonus for your first Knight is used up this turn. Save it, and **pass**.",
  't2-13-new-turn': "Nobody has a ready Leyline, so there's no Focus to gain. Press **New Turn**.",

  // Turn 3
  't3-01-leyline': 'Turn 3, and the Initiative is yours. Play your Leyline.',
  't3-02-lord-stats':
    'Before we spend that Focus, look at the three numbers on my card. The hat is **Intelligence**, the crown is **Leadership**, and the heart is **Health**, the Life you start with. Intelligence and Leadership do nothing alone: your cards read them, and the higher they are, the more those cards do.',
  't3-03-your-lord': 'You saved 1 Focus, so now you can use your **Nexus Lord**. That\'s me! Click my card to see what I can do.',
  't3-04-your-edict': "This is my **Edict**: 1 Focus makes a 1/1 Knight. You get one Edict a turn, and you can't Concentrate on a turn you use one. Click it.",
  't3-05-boost-acolyte': "It's your first Knight this turn, so you get my +1/+1. Click your **Dawnsong Acolyte**.",
  't3-06-ascension': "See my **Ascension** counters? I gain one for every Knight that joins you. That's 2. At **7**, I transform into something greater.",
  't3-07-end-action': 'You could attack now, but you only get **one attack each turn**, and you have another creature to add first. Press **End Action**.',
  't3-08-prepared': "Khaz casts Hollow Shade. It's **Prepared**: it arrives ready, so it can block right away. It's still Bound, so it can't attack until next turn. Press **OK**.",
  't3-09-rush': "Cast **Shardling Skitterer** for 3. It has **Rush**: it arrives ready and isn't Bound, so it can attack the turn you play it.",
  't3-10-attack': 'Now attack with three at once. Press **Attack**, choose **Shardling Skitterer**, **Knight of the Final Light** and **Dawnsong Acolyte**, and send them in.',
  't3-11-blocked': 'Khaz **blocks** your Skitterer with Hollow Shade. A blocked creature fights its blocker instead of hitting Khaz.',
  't3-12-khaz-trigger':
    "Hollow Shade died, and that set off Khaz's power. It's a **trigger**: it goes on the stack by itself. When one of their creatures dies, Khaz may pay 1 Resonance to raise a 1/1 Skeleton. It works once a turn, and not for tokens. This time, they won't pay.",
  't3-13-trading-blows': 'They struck each other, and both died. Nobody blocked your other two, so Khaz took 4 damage.',
  't3-14-tempting-fragment': "Khaz casts **Tempting Fragment** on their Skeleton. It's an **Enchantment**: it stays attached, making the Skeleton a 3/3. But it has a price, as you'll see next turn. Press **OK**.",
  't3-15-price-of-attacking': 'Khaz attacked right after that Action, just like you did. All your creatures were **exhausted**, so none could block. That cost you 5 Life, but you can afford it.',
  't3-16-new-turn': "You used an Edict this turn, so you can't Concentrate. Press **New Turn**.",

  // Turn 4
  't4-01-leyline': 'Turn 4. Khaz acts first this time. Play your Leyline.',
  't4-02-fragment-price': "Here's that price. At the start of every turn, Tempting Fragment costs Khaz 2 Life. Now they're down to 11.",
  't4-03-skirmisher': "Khaz casts Oathbound Skirmisher, which also has **Rush**. You could answer it now, but let's wait until it attacks. Press **OK**.",
  't4-04-intervene': 'Khaz attacks with everything: 8 damage! Before you block, you may **respond**. Holy Fire has **Intervene 1**: pay 1 extra, and you can cast it during Khaz\'s Action.',
  't4-05-cast-holy-fire': 'Drag **Holy Fire** onto your field. It costs 2, plus 1 to Intervene: three of your four Leylines.',
  't4-06-aim-holy-fire': "Holy Fire's damage is my **Intelligence** plus 1. Mine is 1, so that's 2 damage. Click the **Oathbound Skirmisher**.",
  't4-07-raised': "You stopped it before it reached you! But a creature of Khaz's died, so their power triggers again. This time they'll pay. The new Skeleton arrives exhausted, so it can't block this turn.",
  't4-08-dustrealm': "Creatures that die and spells you've used go to the **Dustrealm**. It's your discard pile, and Khaz has one too.",
  't4-09-continue': "Two attackers are still coming. You're done responding, so press **Continue** to choose your blockers.",
  't4-10-block': 'Each of your **ready** creatures may block one attacker. Click your **Knight of the Final Light**, then **Bonefield Watcher**. Then confirm the block.',
  't4-11-swiftstrike': 'Your Knight has **Swiftstrike**: it hits first, so the Watcher died before it could strike back. The Skeleton got through for 3, and that\'s fine. **You don\'t have to block everything.**',
  't4-12-attack-as-action':
    "Khaz attacked with everything, so nothing is left to block. This time, make attacking **your whole Action**: send your **Dawnsong Acolyte** and your 1/1 **Knight**. The Knight is **Steadfast**, so attacking won't exhaust it.",
  't4-13-only-concentrate': "Khaz is down to 9, and it's the **Concentrate** phase. **Only Leylines with Concentrate written on them** can be used here. Yours has it, so it glows. Everything else goes dark.",
  't4-14-concentrate': 'It also has to be **ready**, and you can\'t have used an Edict this turn. You\'re clear on both, so click your glowing Leyline to gain 1 Focus.',
  't4-15-new-turn': 'That Focus will be there when you need it. Press **New Turn**.',

  // Turn 5
  't5-01-leyline': 'Turn 5, with the Initiative on your side. Play your Leyline.',
  't5-02-the-plan': "Tempting Fragment took 2 more, so Khaz has **7 Life**. You have 5 Leylines, 1 Focus, and 2 of the 7 Knights I need to Ascend. Let's bring in the rest this turn.",
  't5-03-edict': 'Start with my **Edict**. Click my card, then choose it.',
  't5-04-boost-acolyte': 'Three Knights. Give my +1/+1 to your **Dawnsong Acolyte**.',
  't5-05-end-action': "Timing your attack is everything, and this isn't the moment. Khaz has two creatures ready to block, so hold your line for now. Press **End Action**.",
  't5-06-block': 'Khaz attacks with two. You know this part: block **Oathbound Skirmisher** with your **Knight of the Final Light**, and let the 1/1 through.',
  't5-07-cast-knight': 'Swiftstrike wins again! Now cast your second **Knight of the Final Light**.',
  't5-08-end-action': 'Four Knights. Khaz kept a 3/3 at home, and attacking into it would only be a trade. Press **End Action**.',
  't5-09-action-stays': "Khaz has **no Actions left** this turn. The game sees that, so the Action comes straight back to you. You can keep going until you're done.",
  't5-10-leadership':
    'Now read **For Lumoria!** It conjures **X** Knights, where X is your **Leadership**: the number beside the crown on my card. Mine is 3, so you get three Knights. With more Leadership, it would make more.',
  't5-11-for-lumoria': 'You have four Knights, and three more makes seven. Spend your last 3 Leylines on **For Lumoria!**',
  't5-12-ascended': '**Seven Knights. I Ascend!** Every Nexus Lord has a goal like this, with stronger powers waiting on the other side.',
  't5-13-finish-turn': "Your new Knights are still Bound, so hold your attack until next turn. Press **End Action**, then move on to **Concentrate**.",
  't5-14-new-turn': "Khaz Concentrates for 1 Focus. You used an Edict, so you can't this turn. Press **New Turn**.",

  // Turn 6
  't6-01-decline': 'Turn 6. You have no Leyline to play this time, so press **Decline**.',
  't6-02-start-of-turn': "Now that I've Ascended, I make a Knight stronger at the start of every turn. Click my card to use it.",
  't6-03-counter': 'Choose a **Knight of the Final Light**. This bonus is a **counter**, so it stays for good.',
  't6-04-prayer': 'Khaz raised another Skeleton. My Ascended Edict costs **2 Focus**, and you only have 1. Cast **Echoing Prayer**.',
  't6-05-three-focus': 'Some cards give you a choice. Take the **3 Focus**.',
  't6-06-end-action': "You could attack now, but Khaz has three creatures ready to block, and you'd only just make it. Let's be certain. Press **End Action**.",
  't6-07-no-blocks': 'Khaz throws everything at you! It\'s 5 damage, and you have 11 Life. Blocking would exhaust your Knights, and you need them. Press **No Blocks**.',
  't6-08-ascended-edict': 'Now every creature Khaz has is exhausted. Use my **Ascended Edict**: click my card, then choose it.',
  't6-09-finish-it': 'Nobody can block, and Khaz has 5 Life. Press **Attack**, then **Attack All**, and send in all eight. For Lumoria!',
  // On the closing screen (TutorialLayer.tsx)
  't6-10-congratulations': "You did it! Khaz has fallen, and you led every step of the charge. I'm proud to have fought beside you. Now choose a deck, and make the next battle your own.",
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
