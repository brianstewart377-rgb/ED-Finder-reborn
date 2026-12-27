// The picture to keep: where they went and the figures of it on one wide picture,
// drawn here in the browser and saved by the member. Nothing of it is sent
// anywhere, and what was paid is not on it.
import type { JournalYear } from '$lib/api/client';
import { figure } from '$lib/words/figures';
import { figuresOf, periodName, spanWords } from './year';
import { drawWay, viewOf, type Colours, type Mark } from './year-map';

export const PICTURE = { width: 1_600, height: 900 } as const;
/** What the figures stand on, from the left edge. */
const SIDE = 620;

/** The lines beside the map: the figure, and what it is. */
export function pictureLines(
  told: JournalYear,
): { figure: string; words: string }[] {
  const built = told.built;
  const plain: Record<string, string> = {
    'First to walk there': 'worlds I was the first to walk on',
    'First to find': 'stars and worlds I was the first to find',
    Systems: 'systems',
    'Samples of life': 'samples of life',
  };
  const flown = {
    figure: figure(told.light_years),
    words: 'light years flown',
  };
  const carried = {
    figure: figure(told.carried_ly),
    words: 'light years on a carrier',
  };
  return [
    ...(told.light_years || !told.carried_ly ? [flown] : []),
    ...(told.carried_ly ? [carried] : []),
    ...figuresOf(told).map(({ label, value }) => ({
      figure: figure(value),
      words: plain[label],
    })),
    ...(built?.builds
      ? [
          {
            figure: figure(built.builds),
            words: built.builds === 1 ? 'build finished' : 'builds finished',
          },
        ]
      : []),
    ...(built?.people
      ? [{ figure: figure(built.people), words: 'people live there now' }]
      : []),
  ];
}

export const fileName = (told: JournalYear): string =>
  `my-${told.period}-in-elite-dangerous.png`;

/** `name`: whose it is, where they want that on it. */
export function drawPicture(
  canvas: HTMLCanvasElement,
  told: JournalYear,
  colours: Colours,
  marks: readonly Mark[],
  name: string | null,
): void {
  const { width, height } = PICTURE;
  [canvas.width, canvas.height] = [width, height];
  const pen = canvas.getContext('2d');
  if (!pen) return;
  const ways = told.routes.map(({ lines }) => lines);
  const map = { x: SIDE, y: 0, width: width - SIDE, height };
  drawWay(
    pen,
    map,
    viewOf(ways.flat(), map.width / height),
    ways,
    colours,
    marks,
  );

  // The map goes dark towards the figures.
  pen.fillStyle = colours.ground;
  pen.fillRect(0, 0, SIDE, height);
  const fade = pen.createLinearGradient(SIDE, 0, SIDE + 160, 0);
  fade.addColorStop(0, colours.ground);
  fade.addColorStop(1, `${colours.ground}00`);
  pen.fillStyle = fade;
  pen.fillRect(SIDE, 0, 160, height);

  const [left, room] = [64, SIDE - 64];
  /** As large as it can be in the room there is. */
  const write = (
    text: string,
    y: number,
    size: number,
    colour: string,
    weight = 700,
  ): number => {
    pen.textBaseline = 'alphabetic';
    pen.fillStyle = colour;
    let fits = size;
    for (;;) {
      pen.font = `${weight} ${fits}px ${colours.font}`;
      const wide = pen.measureText(text).width;
      if (wide <= room || fits <= 12) break;
      fits = Math.max(12, Math.floor((fits * room) / wide));
    }
    pen.fillText(text, left, y);
    return pen.measureText(text).width;
  };

  write(`My ${periodName(told.period)}`, 128, 92, colours.text);
  if (name) write(name, 172, 30, colours.quiet, 600);
  const lines = pictureLines(told);
  const [lead, ...others] = lines;
  write(lead.figure, 300, 104, colours.ways[0]);
  write(lead.words, 340, 32, colours.text, 600);
  const step = Math.min(82, (height - 400 - 70) / Math.max(1, others.length));
  others.forEach((line, at) => {
    const y = 400 + step * (at + 0.55);
    pen.font = `700 46px ${colours.font}`;
    pen.fillStyle = colours.ways[0];
    pen.fillText(line.figure, left, y);
    const from = left + pen.measureText(line.figure).width + 16;
    pen.fillStyle = colours.text;
    let size = 26;
    do pen.font = `600 ${size}px ${colours.font}`;
    while (
      from + pen.measureText(line.words).width > SIDE + 40 &&
      (size -= 1) > 14
    );
    pen.fillText(line.words, from, y);
  });
  const days =
    told.first_day && told.last_day
      ? spanWords(told.first_day, told.last_day)
      : '';
  write(
    ['Elite Dangerous', days].filter(Boolean).join(', '),
    height - 36,
    22,
    colours.quiet,
    600,
  );
}
