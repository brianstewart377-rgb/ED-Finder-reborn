import { describe, expect, it } from 'vitest';
import { checkAfter, checkBefore } from './__fixtures__/snapshot-real';
import {
  changeInWords,
  createSnapshots,
  economyShifts,
  figureChange,
  linkShifts,
  mainPortShifts,
  portThen,
  signedChange,
  snapshotTime,
  type Snapshot,
} from './snapshots';

const taken: Snapshot = {
  taken_at: new Date('2026-12-22T21:40:00Z'),
  view: 'after_plan',
  evaluation: checkBefore,
};
function port(check: typeof checkBefore, id: string) {
  return check.economies.after_plan.find((item) => item.site_id === id);
}

describe('how far a figure has moved', () => {
  it('is the newest figure less the one kept', () => {
    expect(figureChange(4, 5)).toBe(-1);
    expect(figureChange(5, -12)).toBe(17);
  });

  it('is between the figures as they are shown, with nothing left over', () => {
    expect(figureChange(0.3, 0.1, 1)).toBe(0.2);
    // Shown as 1.3 and 1.2: one tenth apart on the screen.
    expect(figureChange(1.26, 1.24, 1)).toBe(0.1);
    expect(figureChange(-2.04, -2, 1)).toBe(0);
    expect(Object.is(figureChange(-0.04, 0, 1), 0)).toBe(true);
  });

  it('is nothing when either figure is not known', () => {
    expect(figureChange(undefined, 3)).toBeNull();
    expect(figureChange(3, null)).toBeNull();
  });

  it('is written with a sign, and in words', () => {
    expect(signedChange(3)).toBe('+3');
    expect(signedChange(-18476, 'en')).toBe('−18,476');
    expect(signedChange(0)).toBe('0');
    expect(changeInWords(3)).toBe('up 3 since the snapshot');
    expect(changeInWords(-18476, ' t', 'en')).toBe(
      'down 18,476 t since the snapshot',
    );
    expect(changeInWords(0)).toBe('no change since the snapshot');
  });
});

it('writes the time it was taken on the clock', () => {
  expect(snapshotTime(taken.taken_at, 'en-GB', 'UTC')).toBe('21:40');
});

describe('a port’s economies', () => {
  it('are matched by name, whatever their order, and rounded to what is shown', () => {
    const shifts = economyShifts(
      port(checkAfter, 'site-31')!.economies,
      port(checkBefore, 'site-31')!.economies,
    );
    expect(shifts.map(({ name, change }) => [name, change])).toEqual([
      ['Extraction', 160],
      ['Tourism', -125],
      ['Industrial', 0],
      ['HighTech', 5],
      ['Agriculture', -5],
      ['Military', 0],
      ['Refinery', 0],
    ]);
  });

  it('count from 0 when new, and down to 0 when lost', () => {
    const shifts = economyShifts(
      port(checkAfter, 'site-33')!.economies,
      port(checkBefore, 'site-33')!.economies,
    );
    expect(shifts).toEqual([
      { name: 'HighTech', strength: 1.4, change: 140 },
      { name: 'Agriculture', strength: 0, change: -140 },
      { name: 'Tourism', strength: 0, change: -140 },
    ]);
  });
});

describe('the main ports', () => {
  it('are each matched with themselves: gone first, then by the largest change', () => {
    const { changed, same } = mainPortShifts(taken, checkAfter);
    expect(changed[0]).toEqual({
      site_id: 'site-45',
      state: 'gone',
      economies: [],
    });
    // Its two strongest have changed places.
    expect(changed[1]).toEqual({
      site_id: 'site-31',
      state: 'both',
      economies: [
        { name: 'Extraction', strength: 3.45, change: 160 },
        { name: 'Tourism', strength: 1.65, change: -125 },
      ],
    });
    // The finished Refinery port's two strongest are as they were.
    expect(changed.map((item) => item.site_id)).not.toContain('site-08');
    expect(same).toBe(1);
    // A port with one economy of its own is not a main port.
    expect(changed.map((item) => item.site_id)).not.toContain('site-33');
    const sizes = changed
      .slice(1)
      .map((item) =>
        Math.max(...item.economies.map((economy) => Math.abs(economy.change))),
      );
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
  });

  it('say which is new, and none when nothing has changed', () => {
    const later = { ...taken, evaluation: checkAfter };
    expect(mainPortShifts(later, checkBefore).changed[0]).toMatchObject({
      site_id: 'site-45',
      state: 'new',
      economies: [
        { name: 'Tourism', change: 290 },
        { name: 'Extraction', change: 185 },
      ],
    });
    expect(mainPortShifts(taken, checkBefore)).toEqual({
      changed: [],
      same: checkBefore.economies.after_plan.filter(
        (item) => item.role === 'main',
      ).length,
    });
  });
});

it('compares strong and weak links by economy, and keeps the ones lost', () => {
  const rows = linkShifts(
    port(checkAfter, 'site-31'),
    portThen(taken, 'site-31'),
  );
  // The two Tourism settlements beside it: one became Extraction.
  expect(rows.find((row) => row.economy === 'Tourism')).toMatchObject({
    strong: 1,
    strong_change: -1,
  });
  expect(rows.find((row) => row.economy === 'Extraction')).toMatchObject({
    strong: 1,
    strong_change: 1,
  });
  const lost = linkShifts(undefined, portThen(taken, 'site-31'));
  expect(lost.find((row) => row.economy === 'Tourism')).toEqual({
    economy: 'Tourism',
    strong: 0,
    weak: 0,
    strong_change: -2,
    weak_change: -10,
  });
  // Without a snapshot there is no change to show.
  for (const row of linkShifts(port(checkAfter, 'site-31'), null))
    expect([row.strong_change, row.weak_change]).toEqual([null, null]);
});

it('keeps one snapshot of the system and one of each site, and drops those of sites that are gone', () => {
  const snapshots = createSnapshots();
  expect(snapshots.system).toBeNull();
  snapshots.setSystem({ ...taken, attention: 6, names: {} });
  snapshots.setSite('site-31', taken);
  snapshots.setSite('site-45', taken);
  snapshots.keepSites([{ site_id: 'site-31' }]);
  expect(snapshots.site('site-31')).toBe(taken);
  expect(snapshots.site('site-45')).toBeNull();
  expect(snapshots.system?.attention).toBe(6);
  snapshots.setSite('site-31', null);
  snapshots.setSystem(null);
  expect(snapshots.site('site-31')).toBeNull();
  expect(snapshots.system).toBeNull();
});
