/**
 * The signs of the map's views: one drawing for each thing a system can have
 * for the member, in a box of 24 by 24. The map draws them on its canvas and the
 * panel beside it as small pictures, from this one list.
 *
 * Each can be told from the others by its shape alone; the colour says it a
 * second time. Six-sided is life, four-sided is a sample of yours, a tick is done,
 * a star is found first, half a disc is half done, cross-hairs are worth a map. An
 * hourglass is a neutron star, a ball with a line through it a black hole, a dot in a
 * ring a white dwarf and a globe an earth-like world.
 */
export type SignId =
  | 'target'
  | 'life'
  | 'passed'
  | 'aboard'
  | 'lost'
  | 'sold'
  | 'first'
  | 'unfinished'
  | 'map-it'
  | 'neutron'
  | 'black-hole'
  | 'white-dwarf'
  | 'earth-like'
  | 'me'
  | 'sell';

export type Sign = Readonly<{
  /** The name of its colour (app.css). */
  tone: string;
  /** Filled with its colour. */
  fill?: string;
  /** A dark body, under lines in its colour. */
  body?: string;
  line?: string;
  /** Dark, on what is filled. */
  cut?: string;
  /** Drawn smaller than the others: it is there, and asks for nothing. */
  small?: boolean;
}>;

const HEXAGON = 'M12 1.6 21 6.8V17.2L12 22.4 3 17.2V6.8Z';
const SQUARE =
  'M6 3H18A3 3 0 0 1 21 6V18A3 3 0 0 1 18 21H6A3 3 0 0 1 3 18V6A3 3 0 0 1 6 3Z';

const RING = 'M21 12A9 9 0 1 1 3 12 9 9 0 1 1 21 12Z';

export const SIGNS: Readonly<Record<SignId, Sign>> = {
  target: { tone: '--mark-life', fill: HEXAGON },
  // On a card only: life there, of which the map has no sign.
  life: { tone: '--mark-life', body: HEXAGON, line: HEXAGON },
  passed: {
    tone: '--mark-life',
    body: HEXAGON,
    line: HEXAGON,
    fill: 'M15 12A3 3 0 1 1 9 12 3 3 0 1 1 15 12Z',
  },
  aboard: {
    tone: '--mark-sample',
    fill: SQUARE,
    cut: 'M9.5 6.5H14.5M10.5 6.5V15.5A1.5 1.5 0 0 0 13.5 15.5V6.5M10.5 11.5H13.5',
  },
  lost: {
    tone: '--mark-lost',
    body: SQUARE,
    line: `${SQUARE}M8 8 16 16M16 8 8 16`,
  },
  sold: { tone: '--mark-done', line: 'M4 12.5 9.5 18 20 6.5', small: true },
  first: {
    tone: '--mark-first',
    fill: 'M12 1.5 15.2 8.4 22.7 9.3 17.1 14.4 18.6 21.8 12 18.1 5.4 21.8 6.9 14.4 1.3 9.3 8.8 8.4Z',
  },
  unfinished: {
    tone: '--mark-left',
    body: RING,
    line: RING,
    fill: 'M12 3A9 9 0 0 0 12 21Z',
  },
  'map-it': {
    tone: '--mark-map',
    body: RING,
    line: 'M18 12A6 6 0 1 1 6 12 6 6 0 1 1 18 12ZM12 1V6M12 18V23M1 12H6M18 12H23',
    fill: 'M14 12A2 2 0 1 1 10 12 2 2 0 1 1 14 12Z',
  },
  neutron: {
    tone: '--mark-rare',
    fill: 'M5 1.5 19 1.5 12.9 12 19 22.5 5 22.5 11.1 12Z',
    body: 'M15.5 12A3.5 3.5 0 1 1 8.5 12 3.5 3.5 0 1 1 15.5 12Z',
    line: 'M15.5 12A3.5 3.5 0 1 1 8.5 12 3.5 3.5 0 1 1 15.5 12Z',
  },
  'black-hole': {
    tone: '--mark-rare',
    body: 'M18.5 12A6.5 6.5 0 1 1 5.5 12 6.5 6.5 0 1 1 18.5 12Z',
    line: 'M18.5 12A6.5 6.5 0 1 1 5.5 12 6.5 6.5 0 1 1 18.5 12ZM1 15.5C6 19 18 13 23 8.5',
  },
  'white-dwarf': {
    tone: '--mark-rare',
    body: 'M19 12A7 7 0 1 1 5 12 7 7 0 1 1 19 12Z',
    fill: 'M15.5 12A3.5 3.5 0 1 1 8.5 12 3.5 3.5 0 1 1 15.5 12Z',
    line: 'M19 12A7 7 0 1 1 5 12 7 7 0 1 1 19 12Z',
  },
  'earth-like': {
    tone: '--mark-earth',
    fill: RING,
    cut: 'M3.6 9H20.4M3.6 15H20.4M12 3C7.6 8 7.6 16 12 21C16.4 16 16.4 8 12 3',
  },
  me: { tone: '--mark-me', fill: 'M12 22.5 3.5 4.5 12 8.5 20.5 4.5Z' },
  sell: {
    tone: '--mark-me',
    fill: 'M12 2 22 9.5V22H2V9.5Z',
    cut: 'M8 15.5H16M12 11.5V19.5',
  },
};
