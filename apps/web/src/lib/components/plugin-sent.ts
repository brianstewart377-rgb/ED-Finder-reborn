// What ED-Finder's EDMC plugin sends, for the page that offers it. The words
// for Haul and those for what is never sent are the plugin's own
// (apps/edmc-plugin/EDFinder/README.md): a test holds the two together, so
// that a plugin that sends something new cannot leave this page behind.

export interface Sent {
  /** What happens in the game or in EDMC. */
  when: string;
  /** What is sent of it. */
  what: string;
}

/** Always, for the Haul page: the README's table, row by row. */
export const SENT_FOR_HAUL: readonly Sent[] = [
  {
    when: 'You dock',
    what: "The station's name, kind and number, and its system",
  },
  {
    when: 'You start the game',
    what: 'That you did, whether you are docked, and where if you are',
  },
  {
    when: 'You are at a construction site',
    what: 'How far along it is, and of each good how much is needed, how much is there and what it pays',
  },
  { when: 'You claim a system', what: 'The system' },
  { when: 'You give a claim up', what: 'The system' },
  {
    when: 'You change ship or its modules',
    what: 'How much cargo the ship holds',
  },
  {
    when: "Your fleet carrier's status",
    what: "The carrier's number and call sign, the tonnes aboard, the free space and the fuel in its tank",
  },
  {
    when: 'You move goods to or from a carrier',
    what: 'Which goods, how many and which way',
  },
  { when: 'You buy at a market', what: 'That you did, and nothing else' },
  {
    when: 'You buy a fleet carrier',
    what: 'That you did, and nothing else',
  },
];

/** Always, for every page that starts from where you are. */
export const SENT_EACH_MINUTE: Sent = {
  when: 'Once a minute, and when the game starts or ends',
  what: 'The Frontier ID of the commander who is flying, to ask whether there are stops for them, and whether the game is running. So the pages here go by the commander you are playing. And whether “Send my exploration to ED-Finder” is ticked on that PC, so that they can say when it is not. With that ticked, it also asks what your unsold samples are worth and where to sell them. While a box is empty there, it asks whether another PC of yours sends that. None of this is written down',
};

/** Only for a member who uses these. */
export const SENT_IF_USED: readonly Sent[] = [
  {
    when: 'You sent stops or a trip to EDMC from here',
    what: 'Which stop is next',
  },
  {
    when: 'You press Skip on a target in EDMC',
    what: 'That system and its planets: the Exobiology page skips them too. They are kept for a year at most, or until you put them back on that page',
  },
  {
    when: 'The tracker is open',
    what: 'The builds you chose in it',
  },
  {
    when: '“Enable Fleet Carrier CAPI Queries” is ticked in EDMC',
    what: "Your carrier's call sign, and the name and tonnes of each good on it",
  },
];

export const NEVER_SENT =
  "your credits and loans, your carrier's bank balance, prices and crew, your ship and what is fitted to it, your cargo, what you buy or sell and for how much (but for what you mined, with the box for that ticked), what you deliver, and your name.";

export interface Box {
  /** Its words in EDMC's settings. */
  name: string;
  /** In short, for the page. */
  sends: string;
  gives: string;
  /** In full, behind "What is sent". */
  sent: string;
}

export const SEND_EXPLORATION: Box = {
  name: 'Send my exploration to ED-Finder',
  sends:
    "your jumps and which of them were boosted, scans, mapping, samples, codex entries, sales of scans and samples, deaths, and the game's count of samples sold and ships lost.",
  gives: 'they come here as you play, and you need not upload them.',
  sent: 'Those, each with its time, its place and the name of the journal file. Of a jump also its length, its fuel, and the game’s own note when it was boosted, with materials or by a star: the range filled in on Exobiology leaves those out. Of a death: that it happened, and whether you kept your ship. Of a codex entry: what you found and where, down to the spot on the planet if the game says, and not what it paid. At each start of the game: how many samples you have ever sold, what they paid, and how many ships you have lost, and nothing else of that line, so that samples sold or lost on a PC that sends nothing are no longer counted here. Not where you land. What you fly while EDMC is closed comes when you next start it, up to 60 days later. They are kept as an uploaded journal is.',
};

export const SEND_MINING: Box = {
  name: 'Send my mining sales to ED-Finder',
  sends:
    'what you sell of what you mined, and the merits it gave, while you are pledged to a power.',
  gives: 'Mining can show your own runs, and go by your own rate.',
  sent: 'Of each such sale: when you arrived in the system, docked and sold, the good, the tons and the credits, the station and its system, the system you mined it in or why that is not known, the merits, your power and your rank in it, and how the system stood by the game’s own line: who holds it, how strongly, how far it is to its next level, and what was done for it and against it that week. What you sell while EDMC is closed comes when you next start it, up to 14 days later. Only you can see it. It stays until you delete it on the Mining page, or your account is deleted.',
};

/** The boxes in the plugin's settings. All are off until ticked. */
export const BOXES: readonly Box[] = [
  {
    name: "Tell ED-Finder which system I'm in",
    sends: 'the system you are in.',
    gives:
      'Exobiology starts from where you are, and the plugin can show your next target.',
    sent: 'The system and the time, after each jump (your carrier’s too, with you aboard) and when you start the game. The site keeps only the latest, and forgets it when you untick the box. If you tick “Show my next exobiology target” below it: your jump range, how far to look, what you look for, and the systems you skipped or have been to. The site keeps none of that, only what you press Skip on.',
  },
  {
    name: 'Tell ED-Finder where my fleet carrier is',
    sends: 'the system your carrier is in, and its jumps.',
    gives: 'Haul and the map show where it is, also when it jumps without you.',
    sent: "The carrier's number, its system and the time, and the jumps you ask for or call off. The site keeps only the latest. A squadron's carrier is never sent.",
  },
  SEND_EXPLORATION,
  SEND_MINING,
];
