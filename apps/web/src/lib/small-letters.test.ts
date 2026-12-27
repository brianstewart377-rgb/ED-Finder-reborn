import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Nothing on the site is written smaller than 12 px, the size from which
// letters are read on a second screen beside the game, and on a phone. (Sizes in
// `em` are not seen here. The one that is smaller is a sign and no letter: the
// "?" after an explained word on a phone, Term.svelte.)
const LEAST_REM = 0.75;
const LEAST_PX = 12;

/** Where smaller letters may stand, and why. */
const MAY: Readonly<Record<string, string>> = {
  'lib/system-map/SystemMapLegend.svelte':
    'a drawing of the marks on the map, 1.15 rem wide, with its words beside it',
  'lib/system-map/SystemMap.svelte':
    'names in a drawing, which grows and shrinks with its window',
};

const root = resolve(process.cwd(), 'src');
const tooSmall = (source: string): string[] =>
  [...source.matchAll(/font-size:\s*([\d.]+)(rem|px)\b/gu)]
    .filter(([, size, unit]) => +size < (unit === 'rem' ? LEAST_REM : LEAST_PX))
    .map(([rule]) => rule);

describe('the smallest letters', () => {
  it('are 12 px, in every style of the site', () => {
    const styles = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .map((name) => name.replaceAll('\\', '/'))
      .filter((name) => /\.(svelte|css)$/u.test(name));
    expect(styles.length).toBeGreaterThan(150);
    expect(
      styles.flatMap((name) => {
        const small = tooSmall(readFileSync(resolve(root, name), 'utf8'));
        return small.length > 0 && !(name in MAY) ? [`${name}: ${small}`] : [];
      }),
    ).toEqual([]);
  });

  it('are found in rem and in px', () => {
    expect(
      tooSmall(
        'a { font-size: 0.74rem } b { font-size:11px } i { font-size: 12px } u { font-size: 0.75rem }',
      ),
    ).toEqual(['font-size: 0.74rem', 'font-size:11px']);
  });
});
