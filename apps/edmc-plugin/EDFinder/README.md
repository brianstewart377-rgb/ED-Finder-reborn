# ED-Finder plugin for EDMC

Sends your construction sites' shopping lists to your ED-Finder account, and
shows the site you are docked at in EDMC's main window: how far along it is,
what it still needs, as the game itself writes it, and how many trips that is
in the ship you are flying. At the top are three buttons: **Send past journals**,
**Open Haul page** and **Show tracker**. Until you have put your key in it says
**Not connected yet**, and the two steps to do.

For exobiology it says which planet to go to first in the system you are in, whether
anyone has walked there and what is left to sample, and can show where to go next.

## Installing

1. On ED-Finder's Account page, make a key and copy it.
2. Download the plugin from the same page, and open the zip: the `EDFinder` folder
   is in it.
3. In EDMC open **File → Settings → Plugins**, press **Open Plugins Folder**, and
   drag the `EDFinder` folder there. If you unzipped it first, Windows has put a
   folder round it: only the inner one goes there, the one that is called just `EDFinder`.
   With the outer one there, EDMC's main window says so, and what to do.
4. Restart EDMC. In **File → Settings**, open the **ED-Finder** tab and paste
   the key.
5. **Tick what you want to send, before you send past journals.** Your builds go without a box. For the
   Exobiology page, your flight log and your codex it is **Send my exploration to ED-Finder**: with that box
   empty nothing of your exploration goes, old or new. Each box says what it sends.
6. Press **Save** there, or EDMC's own **OK**: they do the same for this tab. If another
   plugin's tab is so tall that **OK** is below your screen, use **Save**.
7. Press **Test connection** in that tab. Below it stands the answer: "Connected to
   ED-Finder", or before the game runs that ED-Finder accepts the key.
8. Press **Send past journals** once (in EDMC's main window, or in that tab),
   so that what you did before installing the plugin is there too: the builds, and your exploration if you
   ticked its box. The newest journals go first. When ED-Finder has them all, the window says **Done**, and
   how many of the lines were new. If you tick that box later, press it once more.

## Updating

When ED-Finder gives out a newer plugin than yours, EDMC's main window says so
below the buttons: **A newer plugin is out**, with its number. It is said once each
time EDMC runs, and not while you are docking. **Open Account page** goes to the
download, **Not now** takes the line away until you start EDMC again, and the
**ED-Finder** tab in EDMC's settings has it too. ED-Finder gives the number with its
answer about your stops, so nothing more is asked and nothing is sent for it. The
plugin never changes itself: putting the new one in place is for you to do.

1. On ED-Finder's Account page press **Download the EDMC plugin**, and open the
   zip: the new `EDFinder` folder is in it.
2. In EDMC open **File → Settings → Plugins** and press **Open Plugins Folder**. Then
   close EDMC with **File → Exit**.
3. Delete the old `EDFinder` folder there, drag the new one in from the zip, and start
   EDMC.

Put over the old one instead, files that the new one no longer has would stay
behind. An old one kept there under another name would run beside the new one. Your
key and what you have ticked are in EDMC's settings and not in that folder, so they
stay. The **ED-Finder** tab gives the plugin's version. If a file is missing, EDMC's
main window says so, and nothing is sent.

New in version 0.27.0: a new box, **Send my mining sales to ED-Finder**. It is empty until you tick it, and with it empty
nothing more is sent than before. With it ticked, what you sell of what you mined goes to your ED-Finder account, for your own
runs and your own rate on the Mining page (**Send your mining sales**, below). The words about the figures in the settings are
shorter, and each box for a figure shows the one that counts. About how many merits a hold gives goes by another rule: 1 for 2,560 credits is the usual
(**Mining for merits**, below).

New in version 0.26.0: nothing more is sent. If you are pledged to a power and mine, the plugin shows how your
hold fills, which rocks are worth it by your own limits, and says as you dock whether your hold gives merits there, why not and where it would, and about how many, and after a sale what
it gave (**Mining for merits**, below). Its box in the **ED-Finder** tab starts ticked.

New in version 0.25.5: one thing more is sent, the game's own note that a jump was boosted. It goes only
with **Send my exploration to ED-Finder** ticked. If you had that ticked before, it goes only after you
have pressed **Save** in EDMC's settings once (**Send your exploration**, below). The rest happens on
your PC:

- **The SRV's warning** says whether you have the sulphur and phosphorus to make fuel, and what the
  samples on board would pay, whatever that is. It is red or amber in EDMC's window. It is drawn over
  the game by its own box, also with **Draw what to do here over the game** unticked. Less than a
  minute of fuel is "under a minute", and the ship's tank is not taken for the SRV's.
- **The galaxy map:** without a list of stops too, the name of your next target is on the clipboard when
  you open it, unless you have copied something yourself since you arrived in the system. With a list
  its next stop is copied as before, and only what you copied with the key under **Sell at** stays.
- **Lost before: Stratum Tectonicas. 2 more kinds** stands beside a planet where a death took your samples, with
  what it pays, as soon as you are back in the system. It used to be said only at the planet.
- **You are leaving A 2 unsampled** comes while the frame shift drive charges, when you can still stay.
- **Back in one of the last 20 systems** its planets are there again at once. In a finished system
  the next name is copied once, and not again when you come back to it.
- **The panel over the game** says which planet you came for without a trip too: "Here: Stratum
  Tectonicas on A 4". The older overlay's line no longer reads "✓ Stratum, with the bonus".
- **A build's per cent** is the game's. 29, 57 and 58% used to read one too low.
- **The game's beta** is known by what its journal says, and nothing of it is sent. One line of a journal
  that cannot be read no longer stops the lines after it.
- **The ED-Finder tab in EDMC's settings** is narrower again, with a line under the SRV's box.
- **How many jumps it is** to your next target or stop is counted from the route you plotted in the game,
  once that ends there: `Next stop 2 of 5: Achenar · 3 jumps`.
- **Scoop fuel here**, or **Not enough fuel for your route**, when the tank does not last until the next star
  on your plotted route that gives fuel. Nothing is said while it does.
- **Worth mapping: A 3, 2.8 M** names a planet that nobody has mapped and whose map alone pays well. The limit
  is yours to change in the **ED-Finder** tab, and 0 is never.
- **A second panel over the game**, on the left, for where next and what you carry. It has a box of its own in
  the **ED-Finder** tab, which starts unticked: until you tick it nothing on your screen changes
  (**The second panel**, below).

## The tracker: a small window beside the game

Press **Show tracker** in EDMC's main window. A small window opens that stays on
top while you haul. There is a picture of it on ED-Finder's Account page. It
shows, for the builds you have ticked on the Haul page, added together:

- how far along it is, how many tonnes are left and how many trips that is;
- **Next load**: what to load now, by what fits in your ship. At a market it says
  **Buy here**, at your own carrier **Load here**;
- the goods still needed, most needed first, with how much is in your ship and
  how much is on your carrier. A good you have enough of already is dimmed.

At a market that sells something you still need, that good is bold, with "sold
here" beside it. The window changes by itself when you dock, buy, deliver or
move goods.

The game must not be in full screen, or it covers the window. In Elite's
**Options**, **Graphics**, **Display**, choose **Borderless**.

- **Builds** in the window chooses what is counted. It starts with **The ones I
  ticked in Haul**: tick or untick a build on the Haul page, and the window follows
  within a minute. A build you never ticked or unticked counts there when it will
  be a port, or when you docked at it in the last two weeks. Or choose **The site I
  docked at last**, **All of them**, or tick builds in the window.
- **Planned builds** count too, once you tick them in Haul: so the window works while
  you fill your carrier before the claim. It says which are planned, and that their
  figures are an estimate, from the plan on your ED-Finder account. When you have
  docked at the real site and said in Haul or Plan which step it is, or it has the
  step's name, the game's own list takes its place. Only **The ones I ticked in Haul**
  has them.
- **Options** has **Only what this market sells**, **Text size** and
  **See-through**.
- Drag it where you like: it comes back there. Close it and it stays closed until
  you press **Show tracker** again.

What is needed and what is on your carrier are ED-Finder's figures, the same as
on the Haul page. If the carrier's column is missing or wrong, put it right
there. While the window is open, the plugin asks ED-Finder for them when something
has changed, and once a minute while the game runs, with the builds you chose and
your commander's Frontier ID. So what your other commander delivers from another PC
is here within a minute. What is in your ship is not sent: EDMC knows it, and it stays on your PC.

### The same, drawn over the game

If you have the plugin **EDMCModernOverlay**, this can be a panel over the game itself: the
build and how far along it is (and which of them are only planned), what to load now with a bar
for how much of it is on the way already, and the goods most needed that are still to be
fetched. With the older **EDMCOverlay** the same is there in plain lines. This is off until you
switch it on:

1. Press **Show tracker**, then **Options**, and tick **Draw it over the game**. If
   that line is not there, EDMC has no overlay plugin.
2. Open **Options** again to put it **On the left** or **On the right**, or to move
   it **Up a bit**, **Down a bit** or away from the edge. It never comes near the
   middle of the screen.

You can close the tracker's window: it stays. It goes when the build you
docked at last is done, when the game closes, or when you untick the box.
The older overlay has no dark ground for its lines, so there they are harder to read over a
bright planet.

**If a panel is not there.** Open **File**, **Settings**, **ED-Finder** in EDMC (version 0.25.1 on): the
line under **Panel background** says what stands in the way, or when a panel was last sent to the
overlay. The same is written to EDMC's log, in one line that begins with `ED-Finder:`.

- **EDMCModernOverlay has "Here" and "Note" switched off.** The overlay can switch every plugin's
  panels off and on: `!ovr off` and `!ovr on`, typed in the game's chat, or its own settings. What is
  switched off it does not draw, and it tells nobody. Type `!ovr on` in the game's chat. (`!ovr status`
  there lists what is on and off: ours are **Tracker**, **Here**, **Second panel**, **Note** and **Warning**.)
- **EDMC does not see the game running.** Nothing is drawn until it does; the example is sent all the same.
- **The overlay did not take the panel: ...** What was sent, and what the overlay answered.
- **Drawn at 20:41.** The plugin has done its part. If you see nothing, the
  overlay does not draw: type `!ovr test` in the game's chat, which shows the overlay's own picture.
  If that is not there either, the fault is not ours: see EDMCModernOverlay's own settings and guide.
  It draws over a game that runs in a window or in borderless mode.

To learn which panels are switched off the plugin reads one file that EDMCModernOverlay keeps in its own
folder on your PC (`overlay_groupings.user.json`). It changes nothing there and sends nothing of it.

The panel starts on the right, near the top, where Raven Colonial's plugin has its own too:
switch one of the two off, or put this one **On the left**. It is as large on every screen, and
the overlay's own settings make its text larger or smaller.

## The stops you send from ED-Finder

On ED-Finder's Haul page, **Where to buy** finds the stations for what your builds
still need. Press **Send to EDMC** there, and within a minute EDMC's main window
says which stop is next, how far it is from its star when that is a long flight,
and what to buy there. The tracker's window says it too, and so do the lines over
the game, if you have those on. **Copy** with the system's name puts that name on the
clipboard, to paste into the game's galaxy map.

- **It moves on by itself** when you have docked at the stop and left. If you
  bought some of it and not all, it stays, with what is left to buy, since you may
  be coming back for the rest.
- **The last stop is where the goods go:** the building site that needs them, or your own
  carrier when the list is a load for it. EDMC says "bring the goods to", with the system to copy.
  When you leave a shop with only a part of what is to buy there, it names the site first,
  and then the shop you are coming back to.
- **How many jumps it is** stands beside the system once the route you plotted in the game ends there:
  `Next stop 2 of 5: Achenar · 3 jumps`. It is the game's own route, so it is exact, and it is one less after
  each jump. If you plotted to the stop and no figure is there, the route ends somewhere else.
- **Sold out:** when something you still have to buy there was gone the last time a
  player looked at that market, a line says so: "Steel sold out 20 minutes ago". That
  is ED-Finder's to know, the same as on its pages. It is off the shelf then, but may
  be back when you arrive.
- **A trip** goes the same way. On the Map page, under **Flight log**, **Planned**, you
  make a list of systems and put it in a good order. **Send to EDMC** there shows them
  one after another, with your note for the stop if it has one, and it moves on when
  you have been in a system and jumped out.
  There is one list at a time. A trip you planned waits while you shop, and is back when
  you have left the last of those stops, or taken them off: "Back to your trip". Stops to buy
  at wait in the same way while you go to claim a system or to sell samples, and what you had
  bought is still counted when they are back. A list waits for two weeks at most.
- **A stop at your own carrier** goes with the carrier: when it has jumped, EDMC names the
  system where it is now, within a minute while the game runs. With **Copy the next system's name**
  ticked (below) the new name is copied then.
- **With two commanders** each has a list of their own. ED-Finder's page asks whom
  you send the stops to, and EDMC shows those of the commander who is flying. While
  you have not started the game since EDMC, it shows the stops you sent last, and says
  whose they are.
- **Next** and **Back** move it by hand. ED-Finder's page shows the same place, and
  **Take it off** there takes it away.
- **What is sent:** the Frontier ID of the commander who is flying, to ask for their
  stops, whether the game is running, whether **Send my exploration to ED-Finder** is ticked
  on this PC, and once there are stops, which one is next. What
  you buy is counted on your PC and stays there.
- **While you send your exploration** it also asks what your unsold samples are worth and where
  to sell them, and while a box is empty on this PC, whether another PC of yours sends that.
  Nothing of yours is sent for either but the question. With the first answer comes what you have
  sampled where you sampled last, on any PC of yours, for the planets in EDMC's window.
- **When it asks:** once a minute while the game runs, and every five minutes
  otherwise, with your key; and at once when the game starts or ends, or another
  commander enters it.

ED-Finder's pages go by that too: with two commanders they start from the place of the
one you are playing, and say so. It is known while you play and not written down.
Where ED-Finder has no system for the one you are playing, the pages say that, and
what to do on which PC. They do not start from your other commander's place while you
play, unless you press that one's name. Your saved systems and Compare always give a
distance: it is from your other commander then, by name.

## What to do in the system you are in

Once you have scanned it, EDMC's main window has a table of its planets with life, the one to
go to first on top and in bold. There is nothing to switch on, and it does not matter whether you
start the game or EDMC first:

| | | | |
|---|---|---|---|
| **C 2** | **21 M, or 104 M with the bonus**<br>**Likely Stratum Tectonicas and 1 more kind · not walked on** | **812 ls** | **0.36 g** |
| A 2 | 1 in 7 chance of Stratum Tectonicas: 19 M, or 95 M with the bonus. Otherwise it is Bacterium<br>Not walked on | 642 ls | 0.43 g |
| D 4 | 8.9 to 10 M, or 45 to 52 M with the bonus<br>1 in 10 chance of Concha Aureolas · walked on | 37,885 ls | 0.21 g |

**What it pays** is all the life on the planet together, each kind once, by Vista Genomics' list. It is one
pair of figures, and ED-Finder's Exobiology page says it in the same words: without the first-time bonus,
and with it, which is five times as much. Where it can be several sums it says from what to what.

The bonus goes to the first who **sells** a species there, not to the first who walks there. So the second
figure is there for a planet that says **walked on** too: somebody may have walked there and sold
nothing. Nobody knows before you sell. Where people live or build in the system the plugin counts no bonus, as
ED-Finder does, and has no word of one: the game says how many live there, and a station you dock at says it too.
Whether it is still paid beside a building site where nobody lives yet is not known.

`ls` is how far it is from the star you arrive at, and `g` its gravity. From 1 g on it says **heavy**.

**First** goes by a plain rule: nobody has walked there; then what the life on it pays; of
planets within 1 million of each other a light one before a heavy one; then the nearer.
Planets without an atmosphere come after that, because what grows there pays little.

What the life pays is not known until you map the planet. Until then the plugin goes by what was
on 61,600 planets that players have mapped: it looks at yours as the full spectrum scan tells it (its
kind, air, volcanism, warmth, weight, its count of signals and the star it goes round) and says
what was on planets like it. The sums are what everything on the planet pays together:

- **likely**: at least 9 in 10 planets like it had a kind of life that pays 7 million or more, which is
  35 million with the bonus. The best one is named where it was on 95 in 100, and how many more kinds there are.
- **1 in 7 chance**: so many of the planets like it had the kind it names, or any one that pays so much:
  `1 in 4 chance of life worth 35 M or more with the bonus`. With one signal it is that or
  something small, and nothing in the scan tells which: only a map does.
- **likely pays little**: hardly any planet like it had a kind of 7 million or more: at most 5 in 1,000.
- **Nothing** is said where too few planets like it have been mapped, or its star has not been
  scanned. Such a planet stands where others with as many signals do on average.

It is what is usual and not a promise. Tried on 6,931 other planets: **likely** was right on 98 in
100, **likely pays little** on all but one of 1,980, and the odds came true as often as they said. In 865
systems with a clear best planet that one stood first in 89 of 100; by the number of signals alone,
as it was before, in 77. Once you have mapped a planet, its map takes the place of all this.

While you are still scanning it says **Best planets so far**, and changes only for one that pays at least 3 million more.
In a system that was scanned before, the game does not write the scans again: then
nothing is said to be first.

**Life not counted** is a planet that your ship scanned by itself as you flew past. The game
counts no signals then, and leaves the planet out of what the full spectrum scanner still
asks for: zoom in on it there, and its signals are counted.

Once you have mapped a planet, or are at one, it stands on top with the kinds of life on it below
it, the best first: what each pays, and how many of its three samples you have (`2 of 3 samples`).

The game's map names only the kind, "Bacterium", and not which one. The plugin says which it is
where that is nearly sure, by the planet's own kind, air, volcanism, warmth and weight: on planets like
it players found that species at least 95 times in 100. **likely** is there until the game has said it
itself, at your first sample or when you look at it with the composition scanner. Tried on 48,000 finds it
could name two of three, and 99.7 of 100 of those were right. Where it can be one of several, it says from what
to what those pay. The figures of the kinds stand below the words **each with the bonus**. A species that somebody
had logged there before you has none, and says **no bonus**.

**small** stands beside a kind that is not worth the walk next to better ones: one that pays less
than 40 M with the bonus, at the most it can be. On a planet with several kinds the few well paid ones bring
most of the money in a small part of the time. To change the 40, type your own figure in **File → Settings →
ED-Finder**, at **Grey out life that pays less than**; 0 marks none. It goes by the figure with the bonus
also where there is no bonus to be had. What the planet pays is still all of its life. The figure is kept
on this PC and nothing is sent for it. Over the game a small kind is as quiet as one that is done, with
**small** before its figure; the older EDMCOverlay's line says `small: Bacterium` with no figure.

A planet where only small kinds are left, none of them begun, is not offered again: it is not the one
after **Then**, and not among the `2 more planets with life`. One line says what you leave: `Only small
kinds left here: 4 on AB 5, 37 M with the bonus`. When no planet has anything else, the system counts as
done: your next target leads, and its name is copied if you ticked that. A planet that is not mapped
is offered as before, as nobody knows yet what is there.

**Worth mapping.** Some planets pay for their map alone, life or none. One quiet line names those here that
nobody has mapped: `Worth mapping: A 3, 2.7 M` with how far it is. The figure is roughly what the map
adds to what the scan pays already, by the sum that ED-Finder's Exobiology page uses for your scans; the extra
for few probes comes on top. It looks at planets that can be terraformed, water worlds, ammonia worlds and
Earth-like worlds, and is silent under 2 million: that leaves the Earth-like worlds and the water worlds that
can be terraformed. With several it is `Worth mapping: A 3 and B 2`, or `Worth mapping: A 3 and 2 more planets`,
the best first. Left out are planets over 10,000 ls from the star, those somebody has mapped (yours on this PC
too, before you have sold them), and those with life still to sample, which have their own line.
To change the 2, type your own figure in **File → Settings → ED-Finder**, at **Tell me to map a planet from**. At 1 it names ammonia worlds and the other planets that can be terraformed too, which is much more
often; 0 is never. It is kept on this PC, and nothing is sent for it.

Where the game said that nobody had walked on a planet and you then did, it says **You walked here
first** in place of **Not walked on**.

After your first scan of a plant the game has said which species it is, and there is one
figure. When you have all three samples it says **done**, and the planet how many kinds are left. It
stands on top until you leave it, and below it only the one to go to next.

When there is nothing more to do it says `No life signals reported in this system` or
`Nothing left to sample in this system`. At most three planets are shown. They go with your next
jump. If you die before you sell, what you had sampled there is to be done again.

**Back in a system the same evening**, its planets are there again at once, as they were when you left,
with the planet you kept for later and what it is likely worth. The game writes a system's scans only
once, and a second honk brings none of them, so the plugin keeps what the game said of the last 20
systems you were in. What you sampled, sold or lost in the meantime is marked on them: after a death
elsewhere, what it took is there to take again, with its kinds. It is kept in EDMC's memory on this PC
until EDMC is shut; nothing of it is written to disk or sent. After a restart it knows the systems of
the journals it looks through (below), up to the same 20.

All of it comes from the lines the game writes on this PC, but for one word: at one of
ED-Finder's targets a planet can end in `codex: new species` (**Your next exobiology
target**, below). The rest needs no key and no
ED-Finder account, and nothing is sent for it. When
EDMC is started again it looks through the journals of the last three times you played, and all those of the last
24 hours, so what you sampled the evening before still counts as done. What you sampled before those is not
known to it.

**What you sampled on another PC** is marked here too, within a minute or so of the game starting,
if both PCs have **Send my exploration to ED-Finder** ticked, with samples, sales and deaths: the kinds you
finished there are done, and the one you had begun shows how many samples it has. ED-Finder says it with
its answer about your unsold samples, for the system where you sampled last, and only what is still on
board. A PC with a plugin before 0.25.0 does not mark it.

**A system you have been in before** (version 0.25.2 on). With the same answer ED-Finder says what you
sampled before in the system you are in now, on any PC and however long ago, and what became of it:

- a kind you **sold** has its three boxes full and says **sold** where its pay stood. So does one that is
  on board no longer for a reason no journal gives, which says **no longer on board**;
- a kind that is still **on board** is done, as above;
- a kind you died with before you could sell it is there to take again. Its planet says so as soon as you
  are in the system, mapped or not: **Lost before: Stratum Tectonicas. 2 more kinds**, with what is likely
  to be had there. At the planet the kind says **lost before** beside its boxes.

What is sold is not in the sum at the top, and its planet is not named after **Then** or counted among
the planets that are left. Where nothing else is left in the system, one line says **You sampled all of
it here before**, or **You sampled here before, and left life on 1 planet** where you counted more life
then than you took, and the next system's name is offered as when a system is done.
What your own game writes on this PC goes first: a kind it says you have begun or finished stays as it is.

ED-Finder goes by the journals it has of you. So this needs **Send my exploration to ED-Finder** ticked,
with samples, sales and deaths, on the PC where you sampled and on this one, or those journals uploaded
on the Account page. Nothing more is sent for it: ED-Finder knows the system from the jump you send
anyway. It can be a few seconds behind a jump, and then the plugin asks once more.

The list of targets on the Exobiology page, and **Next** here, follow the same thought. While you are
in a system every planet is offered, as ever. Once you have sampled there and left, the system is not
offered again for a kind that is only likely on a planet, however likely. It comes back where a map or
a sighting names a well paid kind that you left, or where you died with a sample unsold. A planet you
never mapped beside the one you sampled is hidden by that: it is still on the system's own page, and
under **Life you flew past** if you counted its life. This goes by the commander who sampled there:
your other commander is still offered it. With two commanders that can take a couple of minutes after
a jump, until ED-Finder has the line of it.

### Samples on board, and where to sell them

Once the samples on board are worth more than 100 million, EDMC's main window says so, with the
nearest station that has a Vista Genomics:

- `Samples on board: 190 M`
- `Sell at Abraham Lincoln, Sol · 14 ly`

**Copy Sol** puts that system's name on the clipboard, for the game's galaxy map. When that
station has no large pad, or it is not known, the nearest that has one stands below it, with a button of
its own if that is in another system. Docked at a station or a carrier that buys them it says
`Sell them here`. A flight of more than 1,000 ls from the star is said, and `in this system`
when you are there already. While the next stop of your trip is that same place, only what they are worth
is said: the stop above has the place and the button. After a jump the distance is gone until ED-Finder
has it from the new system: about ten seconds, or up to three minutes in a system nobody had reported before.

ED-Finder works it out as its Exobiology page does, from the journals of all your PCs and last
night's list of stations. So it needs **Send my exploration to ED-Finder** ticked. Other people's
fleet carriers are left out, as they move. Your own is one of the places once you have sold samples
there: `Sell at your carrier ABC-011, Achenar · 3.3 ly`, and it says when it is about to jump. After a
sale or a death the line is gone at once.

If you have since played on a PC where that box is not ticked, ED-Finder cannot know what you sold
there. The figure stays, with the PC's name below it: `Some may be sold: what you did on "laptop" was
not sent`. Tick the box on that PC and press **Send past journals** there, and the figure is right again.

### Without leaving the game

Two boxes in **File → Settings → ED-Finder**. Once ticked they stay so, and there is nothing
to start or open. Nothing is sent for either. The first is off until you tick it. The second is
ticked already if you have the tracker's lines drawn over the game, and otherwise off.

- **Copy the next system's name when I am done here.** Once every body of the system was
  scanned and no life is left to sample, the name of your next target, or of your trip's
  next stop, goes on the clipboard by itself: open the galaxy map and paste. It says so in
  EDMC's window. It takes the place of what you had copied, and does it once for each
  system. Where the game does not write every scan, in a system scanned long ago, it is
  not sure and copies nothing: use the **Copy** button. While you shop for a build: when all is
  bought at a stop the next one's system is copied, when you leave with a part of it that of
  the site, and at the site that of the shop you are going back to. What you send from ED-Finder,
  from a phone too, is copied as soon as EDMC hears of it, within a minute: its first stop. So is the
  next stop of a trip that is back after you have shopped.
  **When you open the galaxy map** while a list you sent has stops left, its next system is copied once
  more, whatever you have copied since: open the map, paste, go. It is done once for each opening, so a
  name that you copy inside the map stays. To go somewhere else than the list says, copy that name
  with the map open. With no list to follow, the name of your **next target** is copied in the same
  way each time you open the galaxy map, also while life is left to sample where you are. Nothing is
  copied while there is no next target, and never the name of the system you are in. To go somewhere
  else than the target, copy that name with the map open.
  **What you copied yourself since you arrived in the system you are in stays**; after your next jump it has
  done its work, and the map copies again. That holds for the key under **Sell at**, also with a list to
  follow, until you press another **Copy** key, send new stops or have sold. With no list it holds for
  whatever you copied in another program too, a name from ED-Finder's page, say. Before the first jump
  that EDMC sees, all that another program copied stays. For this the plugin asks Windows which program
  wrote the clipboard last. It does not read what is there. On Linux it cannot know, and the target takes
  its place.
- **Draw what to do here over the game.** It needs an overlay plugin, as the tracker does. With
  EDMCModernOverlay it is a panel, in the same place as the tracker's; **Where on the screen**
  beside the box moves it, and **Show an example for 30 seconds** there lets you see where it is.
  The example depends on nothing but the overlay: it comes whatever system you are in, and at once.
  If it does not, the line under **Panel background** says why (see "If a panel is not there" above).
  The panel lets half of the game show through, so that the game's own keys behind it can still be seen,
  and is darker just behind its words, so that those can be read over a bright planet.
  **Panel background** below the box changes that: 0 is see-through, dark behind the words only, 100 hides the game
  behind it. 50 stands there to begin with. The figure is kept on this PC and nothing is sent for it.
  While there is something to do in the system this has the screen, and the tracker's waits: there
  is only ever one of the two. With stops to buy at it is the other way round: the next stop stays,
  with the best planet of the system in one line below it, until you explore: until you use the full
  spectrum scanner, map a planet or take a sample. It is
  not there while you are docked. The older EDMCOverlay has
  the first of these in plain lines, low on the right.
  - **The planet you are at**, or have just mapped: whether anyone has walked there, each kind of
    life with a box for each of its three samples, and what it pays: the same figures, in the same
    words, as in EDMC's window.
  - **The other planets with life**, the best first, each with what its life pays (`104 M with the
    bonus`, `1 in 7 chance of 95 M with the bonus`) or, where that is not known, its signals, and whether
    anyone has walked there; and **the next system**. There is no room for both figures here.
  - **Your carrier's clock**, to the second.
  - **Samples on board**, once they are worth more than 100 million: what you would lose if
    you died, and the nearest system to sell them in. As above it needs **Send my exploration to
    ED-Finder** ticked, on every PC you play on. After a sale or a death it is gone at once.
  - **Short notes at the top**, for a few seconds: when your third sample is taken, when you come
    near a planet with life that nobody has walked on, a minute before your carrier leaves, and
    when it can jump again; as your frame shift drive begins to charge for a jump to another system, away
    from a planet that nobody has walked on and that is likely worth 50 million or more with the bonus
    (**You are leaving A 2 unsampled**: let go of the key to stay. Once for a planet, not for a hop into
    supercruise, and not while you have stops to buy at. It goes by the game's Status.json on this PC;
    where that says nothing, the note comes as the jump begins, as before); and as you dock with samples worth 100 million or more where they
    are bought, your own carrier among them. Untick them under **Where on the screen**.

### The second panel: where next, and what I carry

With EDMCModernOverlay there can be two panels over the game. The one on the right says **what to do where
you are**: the planet with its kinds of life and the ones after it, or the build with what it still needs. The
second one, on the left, says **where next, and what you carry**. It is off until you switch it on:

1. In EDMC open **File → Settings** and the **ED-Finder** tab.
2. Tick **Second panel on the left: where next, and what I carry** and press **Save**. **Draw what to do here
   over the game** must be ticked too, or the tracker's **Draw it over the game**: with neither nothing is drawn,
   and the line under **Panel background** says so.
3. Press **Where on the screen**, then **Show an example for 30 seconds**: both panels are there, with made-up
   names and figures. **Second panel: up a bit**, **Second panel: down a bit** and the two after them move the
   second one. It is always on the side that the first one has not.

What it has on it is taken off the first one, so nothing stands twice, and the first is shorter.

**When you explore:**

- **Next: Achenar**, how many jumps, and whether the name is on the clipboard; below it why you go there:
  `Stratum Tectonicas on A 2, 88% chance`. On a trip you sent, its next stop stands there instead;
- **your carrier's clock**;
- **On board: 11 samples**, what they pay, and the nearest place to sell them, from 100 million on;
- **This evening: 4 samples**, and what those pay.

**When you haul:**

- **the next stop** of the list you sent, and what to buy there. The table of what is still needed then has its
  place on the first panel again;
- **On your carriers for the builds**: how many tonnes of what is still to deliver are on your carriers, each good
  counted only up to what is needed, with a bar. Below it **Still to buy**, less what is in your ship, and how
  many trips that is; or **Nothing more to buy**: then the carriers, with your ship, have it all. It is for the builds that the
  first panel shows, and as old as ED-Finder's last answer, which is up to a minute;
- **your carrier's clock**, and the samples on board as above. If a next target is known, its name too.

What stays on the first panel, also when it is there: that your fuel does not last to the next star you can scoop
at, as you need to see it while the galaxy map is open; and what is worth mapping.

**How it knows which of the two.** By the last thing you did that nobody does in passing. You haul from a
delivery or a stay at a building site, goods moved to or from a carrier, or something bought at a market;
and always while you follow stops to buy at. You explore from the full spectrum scanner zoomed in on a
body, a planet mapped, or a sample. A jump, a docking or a planet with life that you pass changes nothing.

**This evening** begins with the first thing you do after four hours without play, and goes on past midnight.
It counts finished samples, those with all three scans. What you sold stays, at what Vista Genomics paid you. If you die, the
samples you had not sold are taken out of it. It counts what was sampled on this PC only, for each commander
by themselves, from the game's own journals: after a restart of EDMC it is the same. Nothing of it is written
down or sent.

**When it is not there:** on foot, in an SRV, and while one of the game's own panels, maps or scanners or a station's
services are open, by the game's Status.json. It comes back a second after. The first panel stays as it is
meanwhile, and the red warning about your SRV has its own place. It is also not there when it has nothing to say.
While you are docked it has only the clock, the stop and the carriers' goods. If you run two games at once on one PC,
both write the same Status.json, so a map opened in one can hide the panel in the other.

How solid it is goes by the same figure as the first. The older EDMCOverlay has no second panel: there nothing
changes, ticked or not. Nothing more is sent for it, and ED-Finder is asked nothing more.

### Mining for merits

For who is pledged to a power and mines.

**While you mine** it shows how full your hold is, tons an hour and about when it is full, the limpets left, the last rock you
prospected, and whether goods from this system can give merits at all: in red if no power holds it. It comes with your first
rock or ton and goes as you leave the ring, or after ten minutes without either. The tons an hour are those of the last
quarter of an hour, and are said once there are five minutes to count. A short note says **Your hold is full**.

A rock that has enough of a good you look for has a short note too: **Platinum 34%**, "Above your 25%". You type
what that is in the **ED-Finder** tab, at **Tell me about a rock with**: "Platinum 25, Osmium 30, core", say. To
begin with "Platinum 25, core" stands there: **core** is any rock to crack open. With **none** there is no note. If you are at a
stop that ED-Finder's **Mining** page sent you to, and the stop says what to keep there, the first good of that list counts as well, from 25% unless
you typed a figure for it. Every other rock is only in the panel, in grey: with your good's share, and what else is in it
that miners keep.

When you dock with goods that you mined, the plugin says whether selling
them there gives merits. It says so in a few lines in EDMC's main window and, with **Draw what to do here over the game** ticked, in the
panel over the game in the place of the system's planets. While you follow stops to buy at, those keep their place.

- **Merits: yes**, and why: mined in this system, or in reach of this free system. Once you have opened the market it
  adds what all of it pays, and about how many merits that is. The panel over the game also has each good by itself, with its
  merits and how much of it the market wants.
- **No merits for this hold**, in red, with where you mined it and where it does pay. A short note at the top says
  **Do not sell here for merits**.
- **Merits for 120 of 256 t**: the rest was mined elsewhere, bought, or is of no known place.
- **Merits: not known**: it does not know where the hold was mined, or the goods were on a carrier or in another of
  your ships, or the place may have changed hands since: that happens on Thursdays at 7:00 UTC. It never says no where it does not know.
- **Keep what you mined in the ship**, docked at a carrier: players say that goods which were on a carrier give no merits.

**The rule** is what players say, and all who wrote it down agree. Frontier never has:

- In a system that a power holds, yours or another: mine and sell in the **same system**.
- In a free system: mine in a system that your own power holds as **Fortified**, within 20 ly of it, or as a
  **Stronghold**, within 30 ly of it.

Sales in a system of your own power were measured. Of another power's system and of a free one there is only the players' word, and
where an enemy Stronghold Carrier is, they say that there are none.

**After a sale** it says what each good gave, how many merits a ton, and how many credits one merit took, and a short
note at the top says the sum: **+10,754 merits**. While you have more to sell, that leads, with **Sold so far** below it. **none came** stands
beside a sale that the game gave no merits for. **This evening** adds up your runs on this PC, from the second on. **not clear**
stands beside a sale where merits came at that moment that do not fit it, a weekly reward say. Of a large sale a part can bring
nothing, nobody knows why: beside other sales a line that is up to a fifth less is still that sale's. What the plugin cannot see is another
thing's merits that fit by chance, just after a sale that gave none.

**About how many.** Merits follow the credits of the sale, whatever the good. In your own power's system 1 merit for 2,560 credits is the
usual. Once a member was paid clearly less, 1 merit for 4,100 credits: in a Stronghold far past its level, and at rank 89 and more. Which
of the two it was nobody knows. All of it was measured in one member's own sales (43 sales, 2026 and 2027). So it
goes by your rank in the power and by how far the system is towards the next level, where 100% is all of the way, as the game said when you arrived:

- below 100%, and your rank below 85: 2,560;
- 300% and more, and your rank 85 or more: 4,100;
- anything else, or where the game did not say how far it is: both ends, "may pay less".

What was done for and against the system that week says nothing of it: one with nothing done against it paid the best rate. ED-Finder's
Mining page goes by the same rule. For a free system nobody has measured it. By Frontier's own percentages it is **at least** 1
merit for 2,200 credits (3,500 from rank 85 on), and players report about twice as many as at home. For another power's system there is no
figure. If the market wants less of your
most valuable good than you bring, only what it wants is counted: **at most 8,500 merits**, and it names the good. Less than four times
what you bring, and the price drops as you sell, players say: then too it says **at most**.

**Your own sales** take the place of those figures from the first one on: then it says **By your own sales here**, for the system you are
in, or else **in systems like this**: one below 100%, the same from rank 85 on, one at 300% and more from rank 85 on, a free one, another power's. It goes by the
middle one of your newest five visits, so that one odd visit changes little. A visit to any other system of yours counts for that system alone, and so do those that the plugin kept
up to version 0.26.0. At its first start it reads them from the journals of the last 14 days.
What your newest 40 visits gave is kept in EDMC's settings on this PC: the time, the system's number, which of these it was, the
credits, the merits and the number of sales.

**How it knows where you mined.** The game writes that nowhere. It writes one line for each ton your refinery makes, and the plugin
counts those by the system you were in. When EDMC starts it reads the journals of the last 14 days on this PC for it. What you
mined longer ago is not known, nor what you mined on another PC, unless it is the very same tons of the same good that this PC
last saw in your hold. At each start of the game its own list of your hold is held beside the count.

Nothing is sent for it, and ED-Finder is asked nothing. Its box, **Mining for merits**, is in the **ED-Finder** tab. It starts ticked, as it
says nothing to who is not pledged or has not mined. It is silent at building sites too, where you deliver.

### Before your SRV runs out of fuel

An SRV with an empty tank has no power. Its shields go, and after four or five minutes of you
sitting in it it blows up with you, and with every sample you have not sold. Docking it with
your ship does not fill it: an SRV that is put away nearly empty comes out nearly empty. Only
you can fill it: in the SRV, **right panel**, **Inventory**, **Synthesis**, **SRV Refuel** (the
plainest kind takes 1 sulphur and 1 phosphorus). From version 0.25.3 the plugin says so in
time, in EDMC's main window and at the top of the screen over the game.

New in version 0.25.4: a full Scorpion counts as a full tank (it reads 0.45 tonnes, and the
plugin took half a tonne before); with the two figures as they come it is low at a reading of 0.22 and
nearly gone at 0.05; how long the fuel lasts is measured over the last three minutes, and says
"up to" until it has been; and the red blocks with a timer no longer say what the tank reads.

- **SRV fuel low: make fuel (right panel > Inventory > Synthesis)**, a small amber line, while
  you are in the SRV or on foot beside it and the tank reads about half of a full one or less
  (a Scorpion's: 0.22 tonnes). Below it: "About 47% of a tank of fuel left, enough for some 66
  minutes". It is small because it may stand there for an hour.
- **SRV FUEL NEARLY GONE: about 15 minutes left**, large and red, at about a ninth of a tank or
  less (a Scorpion's: 0.05 tonnes), or when the fuel lasts under 10 minutes as it went: "Make fuel now: right panel >
  Inventory > Synthesis > SRV Refuel", "SRV Refuel: 1 sulphur and 1 phosphorus", what the tank
  reads, and what your samples on board would pay. No timer yet. Where the SRV left the ship in
  that state it adds **This SRV was put away nearly empty**.
- When the shields drop while you are in the SRV's seat, it says what the tank's reading says:
  - the tank reads nearly gone (the share above, or nothing; how fast the fuel goes never starts
    a timer by itself): **SRV OUT OF FUEL: 3:32 until it blows up**, in red, with
    "Make fuel now: right panel > Inventory > Synthesis > SRV Refuel" and "Or get out and walk to
    your ship. The timer stops while you are on foot." With samples on board, what they would
    pay stands below.
  - more than that: one amber line, **SRV shields down. Fuel is fine (62% of a tank)**, or
    "Fuel is low but not out (30% of a tank)". That was a knock. No timer; it goes when the
    shields are back.
  - no reading of the tank yet: **SRV shields down: check its fuel**, in red, with "If the tank
    is empty the SRV blows up in 3:32" and the two lines above.
- A tank that reads empty is **SRV OUT OF FUEL** at once, whatever the shields do.
- **Samples on board** stands under the red warnings whatever they would pay: "60 M", "1.4 M",
  "under 0.1 M". Everywhere else the plugin says it from 100 million on.

**Whether you can make fuel.** EDMC keeps its own count of your raw materials from the game's
journal. Where it has one, the red blocks say under the line to make fuel: "You have sulphur 291,
phosphorus 282". If you have none of one of the two, they do not say to make fuel. They say
**You have no phosphorus: SRV Refuel needs 1 sulphur and 1 phosphorus** instead, and with a
timer "Get out and walk to your ship. The timer stops while you are on foot." The small amber
line gets that row too, while there is time to fetch what is missing. The plugin reads only
those two counts, keeps them nowhere, and sends nothing of them.

**In EDMC's window** the same words stand in one line, below the keys: red for what is red over
the game, amber for the rest, in colours that can be read on EDMC's dark and light windows.

**The timer** starts at four minutes. It runs while you sit in the SRV and stops while you are
on foot. On foot it says **SRV out of fuel. Timer stopped: 3:32 left**, "Do not get back in
unless you make fuel at once" and "Walk to your ship: your samples are safe on foot": you can
leave the SRV behind and fetch another. Each time you get back in, the time left is the largest
thing on the screen. With 30 seconds left in the seat: **GET OUT NOW: 0:30 until the SRV blows
up**. It all goes when the shields are up again, when the tank fills, when the SRV is docked or
gone, and with a death. While the game does not run nothing is said; and a timer that has stood
at 0:00 for a minute in the seat is taken away, because by then the game has stopped writing
(it crashed, or the PC was switched off). While a timer shows, running or stopped, nothing is said of what the
tank reads: "About 8% of a tank of fuel left" under "SRV OUT OF FUEL" read as the opposite.

Four minutes is the shorter of two losses in the game in December 2026: one after five minutes
in the seat without a break, one after four minutes in the seat spread over twenty, in and out
of it. Go by the game's own warnings where they differ.

The game does not write how large an SRV's tank is. A full Scorpion reads 0.45 tonnes: one
player's reading in the game in December 2026. For any other type of SRV the plugin keeps the
fullest reading it has seen, on this PC, and takes its tank to be no smaller than 0.45 tonnes: a
guess that is too large only warns sooner. As the game switches between the ship and the SRV,
Status.json can give the ship's tank as the SRV's for a moment. A reading above a full tank is
not taken for the SRV's fuel: for a Scorpion nothing goes by it; for another type, whose full
tank the plugin cannot know, it is dropped as soon as the next reading is far below it, and is
not kept as that type's full tank. A fall of more than a tenth of a tank from one reading to
the next is never counted as fuel burnt. A new SRV's shields come up a few minutes after it
leaves the ship; nothing is said of that.

**How long the fuel lasts** goes by how fast the tank's reading really fell over your last three
minutes in the SRV's seat. So it follows what you do: driving burns more than standing, and it
shows within a few minutes. When the tank is filled the measuring starts again. Until the plugin
has measured two minutes it gives a first guess and says "up to" instead of "about" or "some":
"enough for up to 69 minutes", "SRV FUEL NEARLY GONE: up to 16 minutes left". Where the time
left comes to less than half a minute, measured or guessed, it says "under a minute" and not 0
minutes: "SRV FUEL NEARLY GONE: under a minute left". The guess is 0.19
tonnes an hour, or 0.07 after you made premium fuel in this SRV (the journal's Synthesis line
named "Fuel Premium"): the same player's readings off a parked Scorpion, which make a full tank
about 2.4 hours and about 6.4 hours. Docking the SRV does not fill it, so the guess stays at 0.07
when the same SRV comes out of the ship again; it goes back to 0.19 when you make other fuel,
when the SRV is destroyed, when you die, and when another SRV comes out. After you get back in,
or after three minutes with no reading at all, what was measured before stands until two minutes
have been measured anew.

In EDMC's settings, **ED-Finder** tab: untick **Warn me when my SRV's fuel is low, and when its
shields drop** to have none of it. Under it are the two shares, **Warn me at** 49 % fuel **and in red at** 11 %,
each of a hundred of a full tank. Left as they stand they are exactly
0.22 and 0.05 tonnes on a Scorpion, and the same shares of another SRV's tank. Over the game it needs
an overlay, and no other box: it is drawn with **Draw what to do here over the game** unticked
too, and then nothing else is drawn with it. It goes by the game's Status.json and journal on this
PC, and nothing is sent for it.

### When your fuel does not last to the next star you can scoop at

A fuel scoop fills the tank at a star of class K, G, B, F, O, A or M, and at no other. When you have plotted a
route in the game and the tank does not last until the next star on it that gives fuel, the plugin says so: at the
top of the screen as you arrive, in one red row of the panel, and in EDMC's main window. It is silent
otherwise: a brown dwarf on the way is no news while your tank reaches past it, and neither is a low tank where
this star and the next both give fuel.

- **Scoop fuel here**: "No fuel at the next 3 stars on your route, and yours lasts for 2 jumps". It goes by itself
  as the tank fills, once there is enough in it to reach the next star that gives fuel.
- **Not enough fuel for your route**: this star gives none either. "No fuel here or at the next 2 stars, and
  yours lasts for 1 jump. Plot to a nearer star that gives fuel: class K, G, B, F, O, A or M". It says the
  same where even a full tank does not reach: "and a full tank lasts for 6 jumps. Plot another way".

How much a jump burns is reckoned from what this ship burnt on its last jumps, by how far each was and what the ship
weighed. So nothing is said before you have made one jump since EDMC
was started, or since you changed ship or modules. Nothing is said either of a ship without a fuel scoop, while you
are docked, or where the route has a jump that the ship can make only with materials or a neutron star. Over the
game it needs an overlay, and the note at the top goes with **Short notes at the top**.

It goes by the star you arrive at; another star in the system may give fuel. All of it is from the game's
journal, Status.json and NavRoute.json on this PC. Nothing is sent or kept for it.

### When your carrier jumps

Once you have asked for a jump, EDMC's main window counts down: "Your carrier leaves in 6
min for Achenar". After it: "can jump again in about 4 min", and then that it can. The lines
over the game say it too. With two carriers it says which. There is nothing to switch on, and
nothing is sent for it.

- It goes by the lines the game writes on this PC, for every commander you play on it.
- **A jump asked for on your other PC** is there within a minute, if **Tell ED-Finder where
  my fleet carrier is** is ticked on that one: ED-Finder says it with its answer about your
  stops.
- The game does not write how long the wait after a jump is. It is about five minutes from
  the moment the carrier leaves, as measured in December 2026.

What it looks like in a VR headset has not been tried.

## Tell ED-Finder which system you are in

ED-Finder's Exobiology page looks for planets near you. It can start from where
you are now, if you let the plugin say. This is off until you switch it on:

1. In EDMC open **File → Settings** and the **ED-Finder** tab.
2. Tick **Tell ED-Finder which system I'm in** and press **Save**.

- **What is sent:** the system and the time, with the commander's Frontier ID.
  It is sent after each jump, after a fleet carrier's jump with you aboard, and
  at the start of a session. The first is sent as soon as you press Save, if EDMC
  has seen where you are.
- **Who sees it:** Only you can see it, signed in to ED-Finder. The site keeps
  the latest system for each commander and nothing older.
- **How to stop:** untick the box and press **Save**. Nothing more is sent, and
  ED-Finder forgets it at once, or when it can next be reached; EDMC's main
  window says when it has. A copy may stay in the site's nightly backups until
  they are replaced. Do this before you remove the plugin. Cancelling your last
  key on the Account page has the site forget it too.

The box is for every commander you play on this PC: ticked, each is kept apart,
and the page starts from the one who moved last; unticked, none is sent and all
are forgotten. If the plugin is on a second PC with the box ticked there, that PC
goes on sending.

## Tell ED-Finder where your fleet carrier is

ED-Finder's Haul page and map can show which system your carrier is in, and how
far it is from where you are hauling to. When you dock at your own carrier, or
start the game docked there, ED-Finder knows it from the docking, which Haul
gets anyway. When the carrier jumps without you, it does not, unless you switch
this on:

1. In EDMC open **File → Settings** and the **ED-Finder** tab.
2. Tick **Tell ED-Finder where my fleet carrier is** and press **Save**.
3. For where it is now, press **Send past journals**, or start the game again.

- **What is sent:** the carrier's number, the system it is in and the time, when
  the game starts and when the carrier arrives somewhere. And the jumps you ask
  for (where to, and when it leaves) or call off. With your commander's Frontier
  ID. A squadron's carrier is never sent.
- **Who sees it:** Only you can see it, signed in to ED-Finder. The site keeps
  the latest for each carrier and nothing older.
- **How to stop:** untick the box and press **Save**. Nothing more is sent. The
  last place stays, until you next dock at the carrier.

The box is for every commander you play on this PC. ED-Finder knows a carrier as
yours once you have opened Carrier Management in the game with EDMC running.

## Your next exobiology target

EDMC's main window can show the best system near you to look for high-value life,
or for Stratum Tectonicas alone: which planets, how many jumps, the chance, and what
all the life on them pays if it is there: `69% chance of 57 M, or 285 M with the bonus`.
They are the figures of **What to do in the system you are in**, above. A planet over 10,000 ls out has
its distance beside it. This is off until you
switch it on:

1. In EDMC open **File → Settings** and the **ED-Finder** tab.
2. Tick **Tell ED-Finder which system I'm in**, and below it **Show my next
   exobiology target**.
3. Beside it, choose what to **Look for**: **All high-value species**, as it is to start
   with, or **Stratum Tectonicas**. They are the two choices of ED-Finder's Exobiology
   page, and the page keeps its own.
4. If you like, type your jump range and how far away to look. Left empty, the
   range is your ship's, with a full tank and what is in its hold (50 ly until the game has
   said what you fly), and it looks within 50 ly. The most is 100 ly.
5. Press **Save**.

The range is less than the one the game calls the most: that is for an empty hold and next to no fuel.
On a way of several jumps the next star is hardly ever just where you would want it, so the window can say
`3 or 4 jumps`. Once you have plotted a route to the target in the game's galaxy map, that figure is the
route's own: `4 jumps`, and one less after each jump. The plugin gets it from the file that the game
writes on this PC when you plot (`NavRoute.json`), which EDMC reads. Nothing of it is sent or kept.

The window names the best two kinds of life on a planet and counts the others: `a Recepta,
Tussock Stigmasis and 3 more kinds on D 4`. **a Recepta** is one of several species of Recepta:
a planet has one of them at most. The chance is that of the kind it names.

**codex: new species** means that something the planet is listed for is not in your codex
yet, in the region of the galaxy it is in: see **My codex** on ED-Finder's Exobiology page.
**codex: new colour** means that you have the species there, and not in the colour it
probably has. It stands beside the next target, and on the lines of the planets when you
are there. ED-Finder says it with the target, by all your commanders' finds together, so
nothing more is asked or sent.

Then in EDMC's main window:

- **Copy** with the system's name puts that name on the clipboard, to paste into the
  game's galaxy map.
- **Skip** goes on to the next one, and skips its planets on ED-Finder's
  Exobiology page too, for all your commanders. **Put back** there undoes it, and
  the window can name it again after you restart EDMC. A system you have been to
  does not come back until then either.
- **While a trip has stops left** (a list you sent from ED-Finder's Map page, or one
  place to sell at), **or stops to buy at**, EDMC shows only the **Next stop**, so that there are
  never two different systems to go to. **Next target** is back after the last stop,
  or when you press **Take it off** on the page. The line **Here** stays. A list to buy at that you left
  unfinished hides it only until you explore: use the full spectrum scanner, map a planet or take a
  sample, and both are there. Dock at a stop of the list, or press **Next** or **Back**, and the list
  leads again.
- **At a stop of a trip** it says **Here** too, with the life to look for: `Here: Stratum
  Tectonicas on D 4 and D 6`. A planet on which that is sampled goes from the line. When none is left
  it says `Done here. Next:` and the next system, with its button to copy, before you jump; and with
  **Copy the next system's name when I am done here** ticked it is copied then. A note of your own stays.
  An older trip names the planets alone, and stays as it is.
- When you arrive, the line **Here** says which planets to look at, until you have
  sampled them, and below it is the next system. Over the game the same line is the first of
  the system's panel, in orange, as a trip's stop has it (and the first of the older overlay's lines).

It is the first part of the list on ED-Finder's Exobiology page for what you look for,
in the same order. Planets you marked Done or Skip on that page are left out here too. When you
mark the one the window names, it goes from the window within a minute, or within five
with the game shut, and the next one is there. ED-Finder says what you marked with its
answer about your stops, so nothing is asked or sent for that. Planets you have
sampled are left out if ED-Finder has those journals, by the box below or by an
upload. If you die before you sell a sample, its planet can come back.

- **What is sent:** the system you are in, your jump range, the distance to look
  within, which of the two you look for, and the systems you skipped or have been to. ED-Finder keeps none of
  it. When you press **Skip**: that system and its planets. ED-Finder keeps
  those as skipped, for a year at most, until you put them back on the page.
- **When:** only when you need a new target: on arriving at one, when the last
  one is too far away, or when you have skipped or marked them all. At most once a
  minute, and not while a trip has stops left.
  If ED-Finder is slow or away, it tries again later by itself. An ED-Finder from
  before plugin 0.16.0 looks for Stratum Tectonicas, whatever you chose.

## Send your exploration

ED-Finder keeps the journals you upload on the Account page: where you have
been, what you scanned and mapped, your samples, your codex entries and what you sold. The plugin
can send those as you play, and your deaths, so that you need not upload them. This is off until
you switch it on:

1. In EDMC open **File → Settings** and the **ED-Finder** tab.
2. Tick **Send my exploration to ED-Finder** and press **Save**.
3. To send what is from before you ticked it too, press **Send past journals**. A few
   years of journals can take half an hour, the newest first. EDMC's main window
   counts the lines, and says **Done** at the end.
   ED-Finder takes 200,000 new lines a day: with more than that, press it again
   the next day. If the box was empty, the window says that your exploration was
   **not** sent, until you press **OK, read**.

- **What is sent:** your jumps (and your fleet carrier's, with you aboard), your
  scans, mapping, samples, codex entries, your sales of scans and samples, your deaths, and
  the game's own count of samples sold and ships lost. Each
  has its time and place, the name of the journal file, and your commander's
  Frontier ID. They go every couple of minutes; a sale or a death, and what
  waits before it, at once; and the rest when you close the game.
- **Of a jump:** also how long it was, the fuel it burnt and what was left in the tank. And from
  version 0.25.5 the game's own note when it was boosted, with materials or by a star. ED-Finder
  fills in how far your ship jumps by your longest jump of the last 30 days, and leaves a boosted one out.
- **Of a death:** that it happened, and whether you kept your ship. The
  Exobiology page then stops counting what you lost. Not who did it, and not
  what coming back cost.
- **Of a codex entry:** what you found, the region, the system and the planet, and where
  on the planet if the game says. Not what it paid.
- **Of the game's own count:** at each start the game writes a line with all it counts of
  you. Three numbers of it are sent: how many samples you have ever sold, what they paid, and
  how many ships you have lost. If you sold or died on a PC that sends nothing, ED-Finder
  sees it from those, and stops counting samples that are gone. Nothing else of that line
  is sent: not your money, your fines or your crimes.
- **What is not:** where you land.
- **Who sees it:** Only you can see them, signed in to ED-Finder. They are kept
  with the journals you upload. A line that comes both ways counts once, so you
  can still upload.
- **How to stop:** untick the box and press **Save**. Nothing more is sent. What
  was already sent stays, as an uploaded journal does.

If you ticked the box in version 0.6.0, its words left deaths out. So none is
sent until you press **OK, send deaths too** in EDMC's main window. Then press
**Send past journals** once for those before that.

If you ticked it before version 0.17.0, its words left codex entries out. So none is sent until
you open **File → Settings**, look at the **ED-Finder** tab and press **Save** with the box ticked. EDMC's main
window says so once. Those of the flights the plugin has sent by itself, up to 60 days back,
then go at once. For all the older ones press **Send past journals** once after that: it sends
everything again, and what ED-Finder has already is not counted twice. Entries in journals you
uploaded are there already.

If you ticked it before version 0.25.0, its words left the game's own count out. So it is not
sent until you open **File → Settings**, look at the **ED-Finder** tab and press **Save** with
the box ticked. EDMC's main window says so once. Nothing older needs sending: the next start of
the game writes the count again.

If you ticked it before version 0.25.5, its words left out the note that a jump was boosted. Your
jumps are sent as before, without it, until you press **Save** there in the same way; EDMC's main
window says so once. If the count is not agreed to yet either, one line there names both, and one
**Save** is for both. Nothing older needs sending: only the jumps of the last 30 days are asked it,
and those without the note are told apart by the fuel they burnt, as before.

**While the box is empty**, ED-Finder does not know what you sell or lose, and its
Exobiology page goes on showing what your last journals said. So EDMC's main window
says **Samples and sales are not sent to ED-Finder** when you finish a sample, sell
samples or scans, or die: once each time you run EDMC. Nothing is sent by that. If you want
it so, open the **ED-Finder** tab and press **Save** with the box empty: it is not said
again.

The box is for every commander you play on this PC, and each is kept apart.

**If EDMC was closed while you flew**, or you closed it before the game, nothing is lost:
what you fly while EDMC is closed is sent when you next start EDMC, up to 60 days later.
That goes from the moment you ticked the box; for what is from before that there is
**Send past journals**. The plugin keeps in EDMC's settings on this PC how much of each
journal file ED-Finder has taken, so a line is not sent again and again.

## Send your mining sales

Tick **Send my mining sales to ED-Finder** in the **ED-Finder** tab and press **Save**. It starts empty, and each PC has its own.
From then on each sale of something you mined goes to your ED-Finder account, if you are pledged to a power:

- when you arrived in the system, when you docked and when you sold;
- the good, the tons and the credits;
- the station and its system;
- the system you mined it in, or why that is not known: it was on a carrier, in another ship of yours, or came from several places;
- the merits it gave;
- your power, and your rank in it;
- how the system stood when you arrived, by the game's own line: who holds it, how strongly, how far it is to its next level,
  and what was done for it and against it that week. Your own rate goes by how far it is.

They go about a quarter of a minute after your last sale, or as you leave the station. What you sell while EDMC is closed goes
when you next start EDMC, up to 14 days later. What you sold before you ticked the box goes only if you press **Send past
journals** after it. The same sale from two PCs is kept once.

Only you can see them, signed in to ED-Finder. To stop, untick the box and press **Save**: nothing more is sent, and what was
sent stays until you delete it on the Mining page. Your credits, your merits in all, and whatever else you buy or sell are not
sent. The box works without **Mining for merits** ticked too: that one is only for what is shown on this PC.

## Your carrier's bank

A line that this PC works out from what the game writes. **It is not sent**, not even to ED-Finder:

- `Your carrier's bank lasts until about 12 March. It held 40 M on 20 February, and the carrier costs 15 M a week, and 0.1 M for each jump`

It is there only while that is less than eight weeks away. The money is what the game last said on this PC,
when you had Carrier Management open or paid in, and the line gives that day. It is kept in EDMC's settings
here, so that the line is there weeks later too. The weekly cost is the sum for the services your carrier
has. Each jump adds 0.1 M to the next payment. That, and what the carrier earns, the plugin leaves out when it works
out the day. Once the day has passed it says `ran out about`, for another eight weeks.

## The system's page, one click from EDMC

Right-click the system's name at the top of EDMC's window and choose **Open in ED-Finder**: its map,
bodies, stations and your notes. To have a plain click do that, choose **ED-Finder** beside **System**
in **File → Settings → Configuration**. Nothing is sent for it but the page's address.

## What this PC sends, in a line

While all goes well EDMC's main window says one thing of it: `All sent 22:41`. That is when
ED-Finder last took something, with every box ticked and nothing waiting. If a box is empty on
this PC it says `Sent 22:41`, and below the buttons what goes and what does not:

- `This PC sends: builds, exploration, your location`
- `Not sent from here: carrier location`

**builds** is what always goes, with your carrier's cargo and fuel (**What it sends**, below); the others are the
boxes in the **ED-Finder** tab. **your location** is each system you jump to.

When something could not be sent it says how many lines wait: they go when ED-Finder can be reached,
two minutes after that at the latest. **Save** in the **ED-Finder** tab tries at once.

**With EDMC on two PCs** each has boxes of its own, and it is easily missed that one of them is
silent. So when ED-Finder was sent something in the last 30 days, with another key of yours in use, that this PC
does not send, a line says what, with two buttons:

- **Send it from this PC too** ticks those boxes here, and no others. It is the same as ticking them in
  the **ED-Finder** tab. For older flights press **Send past journals** after it.
- **Leave it**: it is not said again. A box you untick yourself is left alone too.

It needs a key of its own on each PC. ED-Finder knows it from what has come, and is told nothing for it.

## Two commanders at once

If you play two commanders at once on one PC, link both to the same
ED-Finder account (Account page, **Link another account**). EDMC itself
follows only the game you started last, so the plugin reads the game's
journal folder on its own and follows every journal file the game is
writing: both commanders are sent as you play, each as itself. EDMC's main
window shows the site of the game EDMC follows.

## What it sends

Only what ED-Finder's Haul page uses, as you play, with your commander's
Frontier ID, so that ED-Finder can check that the commander is linked to your
account, and show whose each colony is if you play two. Every line has its time.

| The game's line | What is sent of it |
|---|---|
| You dock | The station's name, kind and number, and its system |
| You start the game | That you did, whether you are docked, and where if you are |
| You are at a construction site | How far along it is, and of each good how much is needed, how much is there and what it pays |
| You claim a system | The system |
| You give a claim up | The system |
| You change ship or its modules | How much cargo the ship holds |
| Your fleet carrier's status | The carrier's number and call sign, the tonnes aboard, the free space and the fuel in its tank |
| You move goods to or from a carrier | Which goods, how many and which way |
| You buy at a market | That you did, and nothing else |
| You buy a fleet carrier | That you did, and nothing else |

And once a minute, and when the game starts or ends: the Frontier ID of the commander who
is flying, to ask for their stops, whether the game is running, and whether **Send my
exploration to ED-Finder** is ticked on this PC, so that ED-Finder's pages can say when it is not.
With **Send my exploration to ED-Finder** ticked: the question what your unsold samples are worth and where
to sell them. With a box empty: the question whether another PC of yours sends that.
If you have sent stops from the Haul page, or a trip: which stop is next, when you leave
one or press **Next** or **Back**.

With **Send my mining sales to ED-Finder** ticked: each sale of something you mined, as said above.

**Never sent:** your credits and loans, your carrier's bank balance, prices and
crew, your ship and what is fitted to it, your cargo, what you buy or sell and
for how much (but for what you mined, with the box for that ticked), what you deliver, and your name.

Before version 0.8.1 the plugin sent some of these lines whole, the carrier's
status with its bank balance among them, and some that ED-Finder never used:
your cargo, deliveries and market sales. ED-Finder read only what the table
says, and kept nothing else of them. There is nothing to clean up.

A docking names the system because Haul needs it to know which site you are at.
At your own fleet carrier it tells ED-Finder where the carrier is too. Which
system you are in otherwise, where your carrier is when you are not docked at
it, your exploration, and your mining sales are sent only if you switch them on, as above.

Nothing is sent from the game's beta or alpha. The plugin knows one by what its
journal says: the game's version in the journal's first line, or in the line the
game writes when you load in, has "beta" or "alpha" in it. What the file is
called does not matter. EDMC's own word for a beta is obeyed too. This holds for
what the game writes now, for **Send past journals**, and for what you flew while
EDMC was closed. EDMC's main window says it once: `Not sending: this journal is
from the game's beta`. The old galaxy of version 3.8 ("Legacy") is not a beta: its
journals are sent.

If one line of a journal cannot be read, that line is left out and the lines
after it are read as always. EDMC's log then has one line that begins with
`ED-Finder: a journal line`, with the kind of line and nothing that it held.

### The goods on your fleet carrier

The journal never lists what is on your carrier good by good, so Haul cannot
add it up reliably. Frontier does list it. EDMC can ask Frontier for it (EDMC
5.8.0 or newer), but only if you switch it on: in EDMC's **Settings**, on the
**Configuration** tab, tick **Enable Fleet Carrier CAPI Queries**. EDMC then asks
after you open Carrier Management, move goods to or from the carrier, or start
EDMC, at most once every 15 minutes, using your Frontier sign-in in EDMC. The
plugin sends ED-Finder the carrier's call sign and the name and tonnes of each
good on it, and nothing else of the carrier.

EDMC follows one commander at a time (the game started last), so the list
comes for that commander's carrier. To send the other commander's carrier,
close EDMC, start that commander's game, and open Carrier Management there.

MIT licence: see `LICENSE`. What each species pays (`species_prices.json`) is made from the
figures of [EDDI](https://github.com/EDCD/EDDI), copyright its contributors, Apache License 2.0:
see `LICENSE-APACHE`. The file says which of EDDI's files, and that only those were taken. Which species
grows where (`species_where.json`), and what the life on a planet pays before it is mapped
(`likely_worth.json`), are counted from the planets that players mapped and
[Spansh](https://spansh.co.uk) lists.
