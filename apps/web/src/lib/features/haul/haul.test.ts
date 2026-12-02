import { describe, expect, it } from 'vitest';
import type { HaulBuild } from '$lib/api/client';
import {
  ageText,
  asOf,
  buildNames,
  credits,
  fromArrival,
  lightYears,
  padText,
  needsChanged,
  rememberOptions,
  rememberSearch,
  rememberedOptions,
  rememberedSearch,
  DEFAULT_OPTIONS,
  percentDone,
  showsCarrier,
  showsHold,
  siteType,
  tonnes,
  tripsText,
} from './haul';

const utc = { locale: 'en-GB', timeZone: 'UTC' };
const now = new Date('2025-04-11T15:00:00Z');

describe('the Haul page’s words and numbers', () => {
  it('names the two kinds of construction site the game writes', () => {
    expect(siteType('SpaceConstructionDepot')).toBe('Orbital site');
    expect(siteType('PlanetaryConstructionDepot')).toBe('Surface site');
    expect(siteType('ColonisationShip')).toBe('System Colonisation Ship');
    expect(siteType(null)).toBeNull();
  });

  it('never rounds a site up to finished', () => {
    // EDDI's real depot samples: 24.1349% and 90.2384% done.
    expect(percentDone(0.241349)).toBe(24);
    expect(percentDone(0.902384)).toBe(90);
    expect(percentDone(0.996)).toBe(99);
    expect(percentDone(1)).toBe(100);
    expect(percentDone(1.2)).toBe(100);
  });

  it('says when a list is from in plain words', () => {
    expect(asOf('2025-04-11T14:02:00Z', now, utc)).toBe('as of 14:02 today');
    expect(asOf('2025-04-10T14:02:00Z', now, utc)).toBe(
      'as of 14:02 yesterday',
    );
    expect(asOf('2025-03-02T08:05:00Z', now, utc)).toBe(
      'as of 2 Mar 2025, 08:05',
    );
    expect(asOf(null, now, utc)).toBe('');
    expect(asOf('not a time', now, utc)).toBe('');
  });

  it('counts tonnes and trips', () => {
    expect(tonnes(10593, 'en-GB')).toBe('10,593 t');
    expect(tripsText(1)).toBe('1 trip');
    expect(tripsText(42)).toBe('42 trips');
  });

  it('shows the carrier’s and the hold’s columns only once they are known', () => {
    const unknown = {
      goods: [
        {
          symbol: 'steel',
          name: 'Steel',
          required: 1,
          provided: 0,
          left: 1,
          carrier: null,
          hold: null,
          to_buy: 1,
        },
      ],
      left_t: 1,
      to_buy_t: 1,
      trips: null,
    };
    expect(showsCarrier(unknown)).toBe(false);
    expect(showsHold(unknown)).toBe(false);
    const known = {
      ...unknown,
      goods: [{ ...unknown.goods[0], carrier: 0, hold: 0 }],
    };
    expect(showsCarrier(known)).toBe(true);
    expect(showsHold(known)).toBe(true);
  });

  it('says so when a site or its system is not named yet', () => {
    const build = {
      system_name: null,
      site_name: null,
    } as unknown as HaulBuild;
    expect(buildNames(build)).toEqual({
      system: 'System not known yet',
      site: 'Site not named yet',
    });
    expect(
      buildNames({ ...build, system_name: 'Col 285 Sector BW-U c3-5' }).system,
    ).toBe('Col 285 Sector BW-U c3-5');
  });

  it('says how far, how old and how big for where to buy', () => {
    expect(lightYears(0)).toBe('0 ly');
    expect(lightYears(82.54)).toBe('82.5 ly');
    expect(fromArrival(null)).toBe('');
    expect(fromArrival(1234.4)).toBe('1,234 ls from the star');
    expect(padText('L')).toBe('large pad');
    expect(padText(null)).toBe('pad not known');
    expect(credits(5103)).toBe('5,103 cr');
    expect(ageText('2025-04-11T09:00:00Z', now)).toBe('today');
    expect(ageText('2025-04-10T09:00:00Z', now)).toBe('1 day old');
    expect(ageText('2025-02-01T09:00:00Z', now)).toBe('69 days old');
    expect(ageText('not a time', now)).toBe('');
  });

  it('remembers the search options on this browser, the defaults until picked', () => {
    localStorage.clear();
    expect(rememberedOptions()).toEqual(DEFAULT_OPTIONS);
    const picked = {
      ...DEFAULT_OPTIONS,
      pad: 'S' as const,
      onlyEnough: true,
      maxArrivalLs: 5000,
    };
    rememberOptions(picked);
    expect(rememberedOptions()).toEqual(picked);
    localStorage.setItem(
      'edfinder.haul.options',
      JSON.stringify({
        pad: 'XL',
        reach: 75,
        onlyEnough: 'yes',
        maxArrivalLs: 7,
      }),
    );
    expect(rememberedOptions()).toEqual(DEFAULT_OPTIONS);
    localStorage.setItem('edfinder.haul.options', '{not json');
    expect(rememberedOptions()).toEqual(DEFAULT_OPTIONS);
  });

  it('keeps the last search of the ten builds searched most recently', () => {
    localStorage.clear();
    for (let build = 1; build <= 11; build += 1)
      rememberSearch(build, {
        answer: { build },
        searchedAt: `2026-12-02T05:${String(build).padStart(2, '0')}:00Z`,
      });
    expect(rememberedSearch(1)).toBeNull();
    expect(rememberedSearch<{ build: number }>(11)?.answer.build).toBe(11);
    expect(rememberedSearch<{ build: number }>(2)?.answer.build).toBe(2);
  });

  it('sees when what a build needs has changed since a search', () => {
    const then = [
      { symbol: 'steel', to_buy: 100 },
      { symbol: 'polymers', to_buy: 20 },
    ];
    expect(
      needsChanged(then, [...then, { symbol: 'titanium', to_buy: 0 }]),
    ).toBe(false);
    expect(needsChanged(then, [{ symbol: 'steel', to_buy: 100 }])).toBe(true);
    expect(
      needsChanged(then, [
        { symbol: 'steel', to_buy: 90 },
        { symbol: 'polymers', to_buy: 20 },
      ]),
    ).toBe(true);
  });
});
