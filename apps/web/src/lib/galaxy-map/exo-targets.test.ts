import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ExobiologyTargets } from '$lib/api/client';
import {
  forgetTargets,
  keepTargets,
  keptTargets,
  reloadTargets,
  takeTargets,
} from '$lib/features/exobiology/kept-targets';
import recorded from '../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import {
  MORE_TARGETS_GROUP,
  NUMBERED,
  TARGETS_COLOUR,
  TARGETS_GROUP,
  targetNote,
  targetOnCard,
  targetsDrawing,
  targetsToSee,
  type TargetsOnMap,
} from './exo-targets';
import { mapContent } from './map-content';
import { STOPS_COLOUR } from './where-to-buy';

// The site's own answer for real systems (tests/test_exobiology.py).
const answer = recorded as ExobiologyTargets;
const shown: TargetsOnMap = {
  lookingFor: answer.looking_for.name,
  start: answer.start,
  ordered: false,
  targets: answer.stops.map((stop) => ({
    id64: stop.system.id64,
    name: stop.system.name,
    way: `${stop.jumps} jumps`,
    what: 'Planet A 1',
  })),
  places: answer.places,
};
const FIRST = shown.targets[0];

describe('the targets on the map', () => {
  it('have the page’s numbers up to ten, and are quieter after that', () => {
    const { records } = mapContent([targetsDrawing(shown)]);
    expect(records).toHaveLength(shown.targets.length);
    shown.targets.forEach((target, at) => {
      const record = records.find((one) => one.id64 === target.id64)!;
      if (at >= NUMBERED) {
        expect(record.categories).toEqual([MORE_TARGETS_GROUP]);
        expect(record.icons ?? []).toEqual([]);
        return;
      }
      expect(record.categories).toEqual([TARGETS_GROUP]);
      const [icon] = record.icons as readonly { url: string }[];
      const file = readFileSync(
        resolve(process.cwd(), `static${icon.url}`),
        'utf8',
      );
      expect(/>(\d+)<\/text>/u.exec(file)![1]).toBe(String(at + 1));
      const hex = TARGETS_COLOUR.map((part) => part.toString(16)).join('');
      expect(file).toContain(`fill="#${hex}"`);
    });
    expect(TARGETS_COLOUR).not.toEqual(STOPS_COLOUR);
  });

  it('are looked at with the start, and say what is there', () => {
    expect(targetsToSee(shown)).toHaveLength(NUMBERED + 1);
    expect(targetNote(shown, FIRST.id64)).toBe(
      `Stop 1 · ${FIRST.way} · Planet A 1`,
    );
    expect(targetNote(shown, shown.targets[NUMBERED].id64)).not.toContain(
      'Stop',
    );
    expect(targetOnCard(shown, FIRST.id64)).toContain('Stratum Tectonicas');
    expect(targetOnCard(shown, '10477373803')).toBeNull();
  });
});

describe('the targets the page hands the map', () => {
  const KEY = 'ed-finder:targets-for-map:v1';
  beforeEach(() => {
    forgetTargets();
    sessionStorage.clear();
    reloadTargets();
  });

  it('are the same after a reload, but not handed over again', () => {
    keepTargets({ account: 'account-a', shown });
    expect(takeTargets()).toBe(true);
    reloadTargets();
    expect(keptTargets()).toEqual({ account: 'account-a', shown });
    expect(takeTargets()).toBe(false);
  });

  it.each([
    ['half of it', (raw: string) => raw.slice(0, raw.length / 2)],
    ['no account', (raw: string) => raw.replace('"account":', '"a":')],
    ['no way there', (raw: string) => raw.replace('"way":', '"w":')],
    ['a place that is none', (raw: string) => raw.replace('"x":', '"xx":')],
  ])('are not read back from %s', (_, spoil) => {
    keepTargets({ account: 'account-a', shown });
    const raw = sessionStorage.getItem(KEY)!;
    expect(spoil(raw)).not.toBe(raw);
    sessionStorage.setItem(KEY, spoil(raw));
    reloadTargets();
    expect(keptTargets()).toBeNull();
  });
});
