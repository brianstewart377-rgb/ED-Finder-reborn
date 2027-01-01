/**
 * The signs of the map's views: one drawing for each thing a system can have
 * for the member, in a box of 24 by 24. The map draws them on its canvas and the
 * panel beside it as small pictures, from this one list.
 *
 * Each can be told from the others by its shape alone; the colour says it a
 * second time. Six-sided is life, four-sided is a sample of yours, a tick is done.
 */
export type SignId =
  'target' | 'passed' | 'aboard' | 'lost' | 'sold' | 'me' | 'sell';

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

export const SIGNS: Readonly<Record<SignId, Sign>> = {
  target: { tone: '--mark-life', fill: HEXAGON },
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
  me: { tone: '--mark-me', fill: 'M12 22.5 3.5 4.5 12 8.5 20.5 4.5Z' },
  sell: {
    tone: '--mark-me',
    fill: 'M12 2 22 9.5V22H2V9.5Z',
    cut: 'M8 15.5H16M12 11.5V19.5',
  },
};
