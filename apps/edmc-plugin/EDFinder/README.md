# ED-Finder plugin for EDMC

Sends your construction sites' shopping lists to your ED-Finder account, and
shows the site you are docked at in EDMC's main window: how far along it is,
what it still needs, as the game itself writes it, and how many trips that is
in the ship you are flying. Below it are two buttons: **Send past journals**
and **Open Haul page**.

It also says whether anyone has walked on the planets you scan, for
exobiology's first-time bonus.

## Installing

1. On ED-Finder's Account page, make a key and copy it.
2. Download the plugin from the same page and unzip it.
3. In EDMC open **File → Settings → Plugins**, press **Open** to open the
   plugins folder, and put the `EDFinder` folder there.
4. Restart EDMC. In **File → Settings**, open the **ED-Finder** tab, paste
   the key, and press **OK**. (**Test connection** and **Send past
   journals** save the key too.)
5. With the game running, press **Test connection** in that tab. EDMC's main
   window should say "Connected to ED-Finder".
6. Press **Send past journals** once (in EDMC's main window, or in that tab),
   so builds you started before installing the plugin appear too.

## Updating

On ED-Finder's Account page press **Download the EDMC plugin**, unzip it, and
put the `EDFinder` folder in EDMC's plugins folder in place of the old one.
Restart EDMC. Your key stays in EDMC's settings. The **ED-Finder** tab there
gives the plugin's version.

## Has anyone walked here?

When you scan a planet that has an atmosphere and can be landed on, EDMC's main
window says one of:

- `A 4: nobody has walked here`
- `A 4: already walked on`

That is the game's own word, from the line it writes in your journal for the
scan. Where the line does not say, nothing is shown. Once the game has counted
the planet's signals (after a full scan of the system, or a surface map), the
number of biological signals is beside it. At most four planets are shown, those
most worth it, the newest scan first. They are cleared by your next jump.

It needs no key and no ED-Finder account. It shows what is scanned while EDMC is
running, for the commander EDMC follows.

## Tell ED-Finder which system you are in

ED-Finder's Exobiology page looks for planets near you. It can start from where
you are now, if you let the plugin say. This is off until you switch it on:

1. In EDMC open **File → Settings** and the **ED-Finder** tab.
2. Tick **Tell ED-Finder which system I'm in** and press **OK**.

- **What is sent:** the system and the time, with the commander's Frontier ID.
  It is sent after each jump, after a fleet carrier's jump with you aboard, and
  at the start of a session. The first is sent as soon as you press OK, if EDMC
  has seen where you are.
- **Who sees it:** Only you can see it, signed in to ED-Finder. The site keeps
  the latest system for each commander and nothing older.
- **How to stop:** untick the box and press **OK**. Nothing more is sent, and
  ED-Finder forgets it at once, or when it can next be reached; EDMC's main
  window says when it has. A copy may stay in the site's nightly backups until
  they are replaced. Do this before you remove the plugin. Cancelling your last
  key on the Account page has the site forget it too.

The box is for every commander you play on this PC: ticked, each is kept apart,
and the page starts from the one who moved last; unticked, none is sent and all
are forgotten. If the plugin is on a second PC with the box ticked there, that PC
goes on sending.

## Send your exploration

ED-Finder keeps the journals you upload on the Account page: where you have
been, what you scanned and mapped, your samples and what you sold. The plugin
can send those as you play, so that you need not upload them. This is off until
you switch it on:

1. In EDMC open **File → Settings** and the **ED-Finder** tab.
2. Tick **Send my exploration to ED-Finder** and press **OK**.
3. To send what you did before today too, press **Send past journals**. A few
   years of journals can take half an hour. EDMC's main window counts the lines.
   ED-Finder takes 200,000 new lines a day: with more than that, press it again
   the next day.

- **What is sent:** your jumps (and your fleet carrier's, with you aboard), your
  scans, mapping and samples, and your sales of scans and samples. Each has its
  time and place, the name of the journal file, and your commander's Frontier
  ID. They go every couple of minutes, and when you close the game.
- **What is not:** where you land, codex entries and deaths. After you die,
  upload that journal on the Account page, or the Exobiology page goes on
  counting what you lost.
- **Who sees it:** Only you can see them, signed in to ED-Finder. They are kept
  with the journals you upload. A line that comes both ways counts once, so you
  can still upload.
- **How to stop:** untick the box and press **OK**. Nothing more is sent. What
  was already sent stays, as an uploaded journal does.

The box is for every commander you play on this PC, and each is kept apart. If
you close EDMC before the game, the last lines may not be sent: start EDMC again
within two hours, or press **Send past journals**.

## Two commanders at once

If you play two commanders at once on one PC, link both to the same
ED-Finder account (Account page, **Link another identity**). EDMC itself
follows only the game you started last, so the plugin reads the game's
journal folder on its own and follows every journal file the game is
writing: both commanders are sent as you play, each as itself. EDMC's main
window shows the site of the game EDMC follows.

## What it sends

Only the journal events ED-Finder's Haul page uses: the colonisation events,
docking, your ship's cargo and loadout, carrier transfers and carrier and
market trades, and your commander's Frontier ID, so ED-Finder can check the
commander is linked to your account. From the game's Commander and LoadGame
events only the time and the Frontier ID are sent, not your credits, ship or
name. At the start of a session it sends whether you are docked, and where if you
are. A docking names the station and its system: Haul needs that to know which
site you are at. Which system you are in otherwise, and your exploration, are
sent only if you switch them on, as above. Nothing is sent from the game's beta.

### The goods on your fleet carrier

The journal never lists what is on your carrier good by good, so Haul cannot
add it up reliably. Frontier does list it. EDMC can ask Frontier for it (EDMC
5.8.0 or newer), but only if you switch it on: in EDMC's **Settings**, on the
**Configuration** tab, tick **Enable Fleetcarrier CAPI Queries**. EDMC then asks
after you open Carrier Management, move goods to or from the carrier, or start
EDMC, at most once every 15 minutes, using your Frontier sign-in in EDMC. The
plugin sends ED-Finder the carrier's call sign and the name and tonnes of each
good on it, and nothing else of the carrier.

EDMC follows one commander at a time (the game started last), so the list
comes for that commander's carrier. To send the other commander's carrier,
close EDMC, start that commander's game, and open Carrier Management there.

MIT licence: see `LICENSE`.
