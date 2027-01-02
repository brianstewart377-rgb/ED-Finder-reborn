import { describe, expect, it } from 'vitest';
import type {
  HaulBuild,
  HaulCarrier,
  HaulCommanderHold,
  HaulGood,
} from '$lib/api/client';
import {
  marketText,
  asOf,
  clockAndDay,
  buildNames,
  carrierColumns,
  carrierLabel,
  carrierNote,
  commanderHolds,
  commanderName,
  HAULER_HOLD_T,
  isCovered,
  isLongFlight,
  isHauler,
  typedFigures,
  countedIds,
  coverText,
  credits,
  fromArrival,
  isSplit,
  isStale,
  lightSeconds,
  lightYears,
  groupTick,
  loadChoices,
  loadSystemKey,
  matchesText,
  newestGroup,
  orderedStations,
  padOrLarger,
  padText,
  needsChanged,
  onCarrier,
  rememberOptions,
  rememberSearch,
  rememberedOptions,
  rememberedSearch,
  DEFAULT_OPTIONS,
  furtherOutText,
  percentDone,
  pluginLine,
  saveChoices,
  saveSystemKey,
  showsCarrier,
  siteType,
  tripsAtHold,
  tripsLeft,
  tripsTogether,
  fewerTogether,
  whoseHold,
  STALE_AFTER_DAYS,
  searchedHere,
  sideToOpenOn,
  systemGroups,
  tableFor,
  togetherTable,
  tonnes,
  tripsText,
  asCounted,
  fewerStopsText,
  shareDelivered,
  shorterFlightsText,
} from './haul';
import journey from '../../../../cypress/fixtures/journeys/haul/haul.json';
import told from '../../../../cypress/fixtures/journeys/haul/where-to-buy.json';
import type { HaulAnswer, HaulSellersAnswer, HaulTable } from '$lib/api/client';
import CASES from './__fixtures__/which-builds-count.json';

describe('a long flight in from the star', () => {
  it('is long past 10,000 ls, and an unknown one is not called long or near', () => {
    expect(isLongFlight(10_000)).toBe(false);
    expect(isLongFlight(10_001)).toBe(true);
    expect(isLongFlight(null)).toBe(false);
    expect(fromArrival(undefined)).toContain('not known');
  });

  it('says what other stops would do about it, and nothing when none would', () => {
    // The site's own answers (tests/test_haul_sellers.py).
    const one = told.one_stop_more as unknown as HaulSellersAnswer;
    expect(shorterFlightsText(one)).toBe(
      'One more stop would avoid the 124,855 ls flight in, and all of them would be in Sol.',
    );
    const other = { ...one.shorter_flights!, stops: 1, furthest_ly: 83.57 };
    expect(shorterFlightsText({ ...one, shorter_flights: other })).toBe(
      'As many stops elsewhere would avoid the 124,855 ls flight in, and the furthest would be 83.6 ly from Sol.',
    );
    expect(
      shorterFlightsText({
        ...one,
        stops: [one.stops[0], one.stops[0], one.stops[0]],
        shorter_flights: { ...other, stops: 2 },
      }),
    ).toMatch(/^Fewer stops elsewhere would avoid the 3 long flights in, /u);
    expect(
      shorterFlightsText(told.within_150 as unknown as HaulSellersAnswer),
    ).toBeNull();
  });
});

describe('where a good that nothing in reach sells can be had', () => {
  const { sellers, ...good } = {
    ...told.within_150.goods[0],
    tonnes: 19,
    within_ly: 150,
  };
  const [first] = sellers as HaulSellersAnswer['goods'][0]['sellers'];
  const said = (enough: boolean, cheapest: boolean) =>
    furtherOutText({ ...good, sellers: [{ ...first, enough }] }, 50, cheapest);

  it('is said in the order the stations are in', () => {
    expect(said(true, false)).toBe(
      'None within 50 ly. The nearest with enough:',
    );
    expect(said(false, false)).toBe('None within 50 ly. The nearest:');
    expect(said(true, true)).toBe(
      'None within 50 ly. The cheapest with enough within 150 ly:',
    );
    expect(said(false, true)).toBe(
      'None within 50 ly. The cheapest within 150 ly:',
    );
  });
});

describe('fewer stops than the ones given', () => {
  // The site's own answer: two stops, and one station 84 ly away that has both goods.
  const one = told.one_stop_would_do as unknown as HaulSellersAnswer;
  const { fewer_stops: fewer } = one;
  const [far] = fewer!.stations;
  const near = { ...far, distance_to_arrival_ls: 500, old: false };

  it('names the one that would do, with what is worse about it', () => {
    expect(one.stops).toHaveLength(2);
    expect(fewerStopsText(one)).toBe(
      'One stop would do, but further away: Stillman Settlement (83.6 ly from Sol, 124,809 ls from the star, market may be out of date).',
    );
    expect(
      fewerStopsText({ fewer_stops: { but: 'flight', stations: [near] } }),
    ).toBe(
      'One stop would do, but with a longer flight in: Stillman Settlement (83.6 ly).',
    );
  });

  it('names more than one, and says nothing where there are none', () => {
    const three = [
      { ...near, station_name: 'A', distance_ly: 4 },
      { ...near, station_name: 'B', distance_ly: 17.04 },
      { ...near, station_name: 'C', old: true },
    ];
    expect(
      fewerStopsText({ fewer_stops: { but: 'further', stations: three } }),
    ).toBe(
      '3 stops would do, but further away: A (4 ly), B (17 ly) and C (83.6 ly, market may be out of date).',
    );
    expect(
      fewerStopsText({
        fewer_stops: { but: 'old', stations: three.slice(1) },
      }),
    ).toMatch(/^2 stops would do, but with older markets: B \(17 ly\) and C /u);
    expect(
      fewerStopsText(told.within_150 as unknown as HaulSellersAnswer),
    ).toBeNull();
    // An answer kept on a browser from before.
    expect(fewerStopsText({})).toBeNull();
  });
});

const utc = { timeZone: 'UTC' };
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
    // The last the game writes before it is finished.
    expect(percentDone(0.999999)).toBe(99);
    expect(percentDone(0.999999999)).toBe(99);
  });

  it('says each share the game can write as it is, though it was kept as a short number', () => {
    // Six decimals: every whole percent, and what is just under and over it.
    for (let whole = 1; whole < 100; whole += 1)
      for (const [millionths, said] of [
        [whole * 10_000 - 1, whole - 1],
        [whole * 10_000, whole],
        [whole * 10_000 + 1, whole],
      ])
        expect(percentDone(Math.fround(millionths / 1_000_000))).toBe(said);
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

  it('knows yesterday in the nights after the clocks have changed', () => {
    const london = { timeZone: 'Europe/London' };
    // Half past midnight on 29 March 2027: the 28th had 23 hours.
    const spring = new Date('2027-03-28T23:30:00Z');
    expect(clockAndDay('2027-03-28T13:00:00Z', spring, london)).toBe(
      '14:00 yesterday',
    );
    expect(clockAndDay('2027-03-27T23:45:00Z', spring, london)).toBe(
      '27 Mar 2027, 23:45',
    );
    // Half past eleven at night on 31 October 2027, a day of 25 hours.
    const autumn = new Date('2027-10-31T23:30:00Z');
    expect(clockAndDay('2027-10-30T09:09:00Z', autumn, london)).toBe(
      '10:09 yesterday',
    );
    expect(clockAndDay('2027-11-01T00:30:00Z', autumn, london)).toBe(
      '1 Nov 2027, 00:30',
    );
  });

  it('counts tonnes and trips', () => {
    expect(tonnes(10593)).toBe('10,593 t');
    expect(tripsText(1)).toBe('1 trip');
    expect(tripsText(42)).toBe('42 trips');
  });

  it('shows the carrier’s column only once it is known', () => {
    const unknown = {
      goods: [
        {
          symbol: 'steel',
          name: 'Steel',
          required: 1,
          provided: 0,
          left: 1,
          carrier: null,
          to_buy: 1,
        },
      ],
      left_t: 1,
      to_buy_t: 1,
      trips: null,
    };
    expect(showsCarrier(unknown)).toBe(false);
    const known = {
      ...unknown,
      goods: [{ ...unknown.goods[0], carrier: 0 }],
    };
    expect(showsCarrier(known)).toBe(true);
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
    expect(fromArrival(null)).toBe('distance from the star not known');
    expect(lightSeconds(null)).toBe('not known');
    expect(fromArrival(1234.4)).toBe('1,234 ls from the star');
    expect(padText('L')).toBe('large pad');
    expect(padOrLarger('M')).toBe('a medium pad or larger');
    expect(padOrLarger('L')).toBe('a large pad');
    expect(padText(null)).toBe('pad not known');
    expect(credits(5103)).toBe('5,103 cr');
  });

  it('says to the minute when a player looked since the night’s markets, and else the day', () => {
    const at = (minutes: number) =>
      new Date(now.valueOf() - minutes * 60_000).toISOString();
    const seen = (minutes: number, live?: boolean) =>
      marketText({ market_updated_at: at(minutes), live }, now);
    expect(seen(12, true)).toBe('seen 12 minutes ago');
    expect(seen(300, true)).toBe('seen 5 hours ago');
    // An answer this browser kept from before the site said which it was.
    expect(seen(12)).toBe('today');
    expect(seen(12, false)).toBe('today');
    expect(seen(3 * 1440)).toBe('3 days old');
    // Yesterday evening is not today, the next morning.
    const morning = new Date(2026, 11, 27, 9);
    const evening = new Date(2026, 11, 26, 21, 30).toISOString();
    expect(marketText({ market_updated_at: evening }, morning)).toBe(
      'yesterday',
    );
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

describe('which builds count', () => {
  // Only the market id and the time of the newest reading matter here.
  const build = (market_id: number, read_at: string) =>
    ({ market_id, read_at }) as HaulBuild;
  const today = new Date('2026-12-12T12:00:00Z');

  it('calls a build stale once its newest reading is over a fortnight old', () => {
    expect(STALE_AFTER_DAYS).toBe(14);
    expect(isStale('2026-11-28T12:00:00Z', today)).toBe(false);
    expect(isStale('2026-11-28T11:59:00Z', today)).toBe(true);
    expect(isStale('2026-12-12T11:00:00Z', today)).toBe(false);
    // A time that is not a time is never called stale.
    expect(isStale('soon', today)).toBe(false);
    expect(isStale(null, today)).toBe(false);
  });

  it('counts the builds read lately, and the member’s own tick beats the age', () => {
    const builds = [
      build(1, '2026-12-11T09:00:00Z'),
      build(2, '2026-10-01T09:00:00Z'),
      build(3, '2026-12-01T09:00:00Z'),
      build(4, '2026-07-10T16:32:00Z'),
    ];
    expect(countedIds(builds, {}, today)).toEqual([1, 3]);
    expect(countedIds(builds, { '2': true, '1': false }, today)).toEqual([
      2, 3,
    ]);
    expect(countedIds([], { '2': true }, today)).toEqual([]);
  });

  it('goes on counting the port they were at when they last hauled, and no other', () => {
    const old = '2026-11-01T09:00:00Z';
    const builds = [
      { ...build(1, old), becomes_port: true, still_on: true },
      { ...build(2, old), becomes_port: true, still_on: false },
      { ...build(3, old), becomes_port: false },
    ];
    expect(countedIds(builds, {}, today)).toEqual([1]);
    expect(countedIds(builds, { '1': false }, today)).toEqual([]);
  });

  // The site counts them for EDMC's tracker: tests/test_plugin_tracker.py reads
  // the same file.
  it.each(CASES)(
    'counts as the tracker does: $build',
    ({ days, still_on, tick, counts }) => {
      const read = new Date(today.valueOf() - days * 24 * 60 * 60 * 1000);
      const one = { ...build(7, read.toISOString()), still_on };
      expect(
        countedIds([one], tick ? { '7': tick === 'on' } : {}, today),
      ).toEqual(counts ? [7] : []);
      // One that does not count may be finished, or the member has unticked it.
      const { counted, mayBeFinished, unticked } = asCounted(
        [one],
        tick ? { '7': tick === 'on' } : {},
        today,
      );
      expect(counted).toEqual(counts ? [one] : []);
      expect([mayBeFinished, unticked]).toEqual(
        counts ? [0, 0] : days > 14 && !still_on ? [1, 0] : [0, 1],
      );
    },
  );

  it('adds up what some builds still need as the site does: what is left at each, with the carrier taken off once', () => {
    const good = (symbol: string, left: number, carrier: number | null) => ({
      symbol,
      name: symbol.toUpperCase(),
      required: left + 10,
      provided: 10,
      left,
      carrier,
      to_buy: Math.max(0, left - (carrier ?? 0)),
    });
    const build = (goods: ReturnType<typeof good>[]) =>
      ({ needs: { goods, left_t: 0, to_buy_t: 0, trips: null } }) as HaulBuild;
    const table = togetherTable([
      build([good('steel', 100, 150), good('water', 30, null)]),
      build([good('steel', 200, 150), good('zinc', 5, 0)]),
    ]);
    // Biggest first. Steel: 300 left, less the 150 aboard the carrier, counted
    // once, not once for every build.
    expect(
      table.goods.map((one) => [one.symbol, one.left, one.to_buy]),
    ).toEqual([
      ['steel', 300, 150],
      ['water', 30, 30],
      ['zinc', 5, 5],
    ]);
    expect(table.goods[0].required).toBe(320);
    expect(table.goods[0].provided).toBe(20);
    expect([table.left_t, table.to_buy_t, table.trips]).toEqual([
      335,
      185,
      null,
    ]);
    expect(togetherTable([]).goods).toEqual([]);
  });

  it('adds up some of the ticked builds as the site adds up all of them', () => {
    // The site's own answer for the two, which it was asked to add up.
    const { builds, together } = journey as unknown as HaulAnswer;
    const inOrder = (table: HaulTable) => ({
      ...table,
      goods: [...table.goods].sort((a, b) => a.symbol.localeCompare(b.symbol)),
      delivered: [...(table.delivered ?? [])].sort((a, b) =>
        a.symbol.localeCompare(b.symbol),
      ),
    });
    const kept = structuredClone(builds);
    expect(inOrder(tableFor(builds, null))).toEqual(inOrder(together));
    expect(tableFor(builds, 784).trips).toBe(Math.ceil(together.left_t / 784));
    expect(inOrder(tableFor([builds[0]], null))).toEqual(
      inOrder(builds[0].needs),
    );
    // How far along is known only where each says what it has had all of.
    expect(shareDelivered(tableFor(builds, null))).toBe(
      shareDelivered(together),
    );
    const unsaid = { ...builds[1].needs, delivered: undefined };
    expect(
      shareDelivered(tableFor([builds[0], { needs: unsaid }], null)),
    ).toBeNull();
    // Nothing of the site's answer was changed on the way.
    expect(builds).toEqual(kept);
  });

  it('opens on the ticks of the system the address names, and from the menu on all', () => {
    const system = '6131166483162';
    expect(sideToOpenOn({})).toBe('all');
    expect(sideToOpenOn({ system: null, buy: null, ticked: null })).toBe('all');
    expect(sideToOpenOn({ system })).toBe('here');
    expect(sideToOpenOn({ system, buy: '3954301442' })).toBe('here');
    // No system at all.
    expect(sideToOpenOn({ system: 'junk' })).toBe('all');
    // It was on all of them when the page was left, or loaded again.
    expect(sideToOpenOn({ system, ticked: 'all' })).toBe('all');
    // Back from the map, to the search it was sent from.
    expect(sideToOpenOn({ system, buy: 'together' })).toBe('all');
    expect(sideToOpenOn({ buy: `here:${system}` })).toBe('here');
    expect(searchedHere(`here:${system}`)).toBe(system);
    for (const other of ['together', 'load', '3954301442', 'here:', null])
      expect(searchedHere(other)).toBeNull();
  });

  it('keeps the ticks on this browser, and an empty set when they cannot be read', () => {
    localStorage.clear();
    expect(loadChoices(localStorage)).toEqual({});
    saveChoices(localStorage, { '7': true, '9': false });
    expect(loadChoices(localStorage)).toEqual({ '7': true, '9': false });
    localStorage.setItem(
      'edfinder.haul.counted',
      JSON.stringify({ '7': true, '8': 'yes', '9': 1 }),
    );
    expect(loadChoices(localStorage)).toEqual({ '7': true });
    for (const kept of ['{not json', '[true]', '"yes"', 'null']) {
      localStorage.setItem('edfinder.haul.counted', kept);
      expect(loadChoices(localStorage)).toEqual({});
    }
    expect(loadChoices(null)).toEqual({});
    expect(() => saveChoices(null, { '7': true })).not.toThrow();
    const full = {
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(() => saveChoices(full, { '7': true })).not.toThrow();
  });
});

describe('what the page says about the carrier’s total', () => {
  const at = '2026-11-08T10:02:43Z';
  const later = new Date('2026-11-08T12:00:00Z');

  it('says nothing without a total, or when Haul has all of it', () => {
    expect(carrierNote(null, null, at, later)).toBeNull();
    expect(carrierNote(undefined, 5, at, later)).toBeNull();
    expect(carrierNote(1803, 1803, at, later)).toBeNull();
  });

  it('says so when Haul counts more than the carrier holds', () => {
    const note = carrierNote(1000, 1803, at, later) ?? '';
    expect(note).toContain('Haul counts 1,803 t on it, which is more');
    expect(note).toContain('one of the two is out of date');
  });

  it('does not call a newer list out of date because of an older total', () => {
    // The list was taken after the total was seen, so the total is the old figure.
    expect(
      carrierNote(1000, 1803, at, later, '2026-11-08T11:00:00Z'),
    ).toBeNull();
    // A list taken before the total, or with no time, still draws the warning.
    expect(
      carrierNote(1000, 1803, at, later, '2026-11-08T09:00:00Z'),
    ).toContain('one of the two is out of date');
    expect(carrierNote(1000, 1803, at, later, null)).toContain(
      'one of the two is out of date',
    );
    expect(carrierNote(1000, 1803, at, later, 'soon')).toContain(
      'one of the two is out of date',
    );
    expect(
      carrierNote(1000, 1803, null, later, '2026-11-08T11:00:00Z'),
    ).toContain('one of the two is out of date');
    // A newer list that holds less than the total is still said aloud.
    expect(
      carrierNote(18777, 1803, at, later, '2026-11-08T11:00:00Z'),
    ).toContain('Haul only knows about 1,803 t of it');
  });

  it('says how much Haul has, and when the total was seen', () => {
    const note = carrierNote(18777, 1803, at, later) ?? '';
    expect(note).toContain('Your carrier holds 18,777 t in all, as of');
    expect(note).toContain('Haul only knows about 1,803 t of it');
    expect(carrierNote(18777, null, at, later)).toContain(
      'Haul does not know which goods, so none are taken off.',
    );
    expect(carrierNote(18777, 0, 'soon', later)).toContain(
      'Your carrier holds 18,777 t in all. Haul only knows about 0 t of it',
    );
  });
});

describe('goods the carrier covers', () => {
  const good = (over: Record<string, unknown>) => ({
    symbol: 'steel',
    name: 'Steel',
    required: 100,
    provided: 20,
    left: 80,
    carrier: null,
    to_buy: 80,
    ...over,
  });

  it('is covered when something is known and nothing is left to buy', () => {
    expect(isCovered(good({ carrier: 80, to_buy: 0 }))).toBe(true);
    expect(isCovered(good({ carrier: 95, to_buy: 0 }))).toBe(true);
  });

  it('is not covered while any of it is still to buy', () => {
    expect(isCovered(good({ carrier: 79, to_buy: 1 }))).toBe(false);
  });

  it('is not covered when the carrier is not known', () => {
    expect(isCovered(good({}))).toBe(false);
    expect(isCovered(good({ to_buy: 0 }))).toBe(false);
  });

  it('is not covered when nothing is left, since that good is delivered', () => {
    expect(isCovered(good({ left: 0, carrier: 10, to_buy: 0 }))).toBe(false);
  });
});

describe('what the member types for their carrier', () => {
  const good = (symbol: string, carrier: number | null, name?: string) => ({
    symbol,
    name: name ?? null,
    required: 100,
    provided: 0,
    left: 100,
    carrier,
    to_buy: 100,
  });
  const goods = [good('steel', null, 'Steel'), good('titanium', 300)];

  it('keeps whole numbers of tonnes that differ from what is shown', () => {
    expect(typedFigures(goods, { steel: '1,200', titanium: ' 450 ' })).toEqual({
      figures: [
        { symbol: 'steel', tonnes: 1200 },
        { symbol: 'titanium', tonnes: 450 },
      ],
      unreadable: [],
    });
    // Empty boxes and figures already shown are left out; 0 is a figure.
    expect(typedFigures(goods, { steel: '', titanium: '300' })).toEqual({
      figures: [],
      unreadable: [],
    });
    expect(typedFigures(goods, { steel: '0' }).figures).toEqual([]);
    expect(typedFigures(goods, { titanium: '0' }).figures).toEqual([
      { symbol: 'titanium', tonnes: 0 },
    ]);
  });

  // As the page itself shows 1,200 t in each language, in its own boxes.
  it.each(['en-GB', 'de-DE', 'de-CH', 'fr-FR', 'es-ES', 'pl-PL', 'en-IN'])(
    'takes a figure as %s writes it',
    (language) => {
      for (const count of [1200, 24_700])
        expect(
          typedFigures(goods, { steel: count.toLocaleString(language) }),
        ).toEqual({
          figures: [{ symbol: 'steel', tonnes: count }],
          unreadable: [],
        });
    },
  );

  it('takes a point or a comma for thousands only', () => {
    for (const text of ['1.2', '1,2', '1.2000', '12,50'])
      expect(typedFigures(goods, { steel: text })).toEqual({
        figures: [],
        unreadable: ['Steel'],
      });
  });

  it('names the goods whose box holds something else, and sends nothing for them', () => {
    expect(
      typedFigures(goods, {
        steel: '12.5',
        titanium: '25,001',
      }),
    ).toEqual({ figures: [], unreadable: ['Steel', 'titanium'] });
    expect(typedFigures(goods, { steel: '-3' }).unreadable).toEqual(['Steel']);
    expect(typedFigures(goods, { steel: '25,000' }).figures).toEqual([
      { symbol: 'steel', tonnes: 25000 },
    ]);
    expect(typedFigures(goods, { steel: '1234567' }).unreadable).toEqual([
      'Steel',
    ]);
  });
});

describe('the stations view', () => {
  const at = (
    market_id: number,
    distance_ly: number,
    distance_to_arrival_ls: number | null,
    matches: number,
  ) => ({
    matches,
    station: { market_id, distance_ly, distance_to_arrival_ls },
  });
  const found = [
    at(1, 40, 100, 9),
    at(2, 10, 900, 5),
    at(3, 10, null, 7),
    at(4, 10, 900, 6),
  ];

  it('keeps the order the site sent for the most goods first, without changing the list it was given', () => {
    const before = [...found];
    expect(
      orderedStations(found, 'goods').map((row) => row.station.market_id),
    ).toEqual([1, 2, 3, 4]);
    expect(found).toEqual(before);
  });

  it('lists the nearest first: light years, then from the star with none last, then most goods', () => {
    expect(
      orderedStations(found, 'near').map((row) => row.station.market_id),
    ).toEqual([4, 2, 3, 1]);
    const before = [...found];
    orderedStations(found, 'near');
    expect(found).toEqual(before);
  });

  it('says how many goods a station has enough of, and what it can supply of one', () => {
    expect(matchesText(13, 18)).toBe('13 of 18');
    expect(matchesText(1234, 5000)).toBe('1,234 of 5,000');
    expect(coverText({ enough: true, supply: 9000, to_buy: 1200 })).toBe(
      'all 1,200 t',
    );
    expect(coverText({ enough: false, supply: 300, to_buy: 1200 })).toBe(
      'only 300 of 1,200 t',
    );
  });
});

describe('the builds of one system', () => {
  const build = (
    market_id: number,
    system_id64: string | null,
    system_name: string | null,
  ) => ({ market_id, system_id64, system_name }) as HaulBuild;

  it('gathers a system’s builds together, the systems in the order they first appear', () => {
    const groups = systemGroups([
      build(1, '10', 'Alpha'),
      build(2, '20', 'Beta'),
      build(3, '10', 'Alpha'),
      build(4, '20', 'Beta'),
      build(5, '10', 'Alpha'),
    ]);
    expect(
      groups.map((group) => [
        group.name,
        group.builds.map((one) => one.market_id),
      ]),
    ).toEqual([
      ['Alpha', [1, 3, 5]],
      ['Beta', [2, 4]],
    ]);
  });

  it('keeps builds whose system is not known yet apart, and groups by the system’s number when that is all there is', () => {
    const groups = systemGroups([
      build(1, null, null),
      build(2, null, null),
      build(3, '30', null),
      build(4, '30', 'Gamma'),
    ]);
    expect(groups.map((group) => group.builds.length)).toEqual([1, 1, 2]);
    expect(groups[0].name).toBe('System not known yet');
    expect(new Set(groups.map((group) => group.key)).size).toBe(3);
  });

  it('says whether all, some or none of a system’s builds are counted', () => {
    const [group] = systemGroups([
      build(1, '10', 'Alpha'),
      build(2, '10', 'Alpha'),
    ]);
    expect(groupTick(group, [])).toBe('none');
    expect(groupTick(group, [2])).toBe('some');
    expect(groupTick(group, [1, 2, 9])).toBe('all');
  });

  it('opens on the system docked at most recently, and on the first when no time can be read', () => {
    const read = (market_id: number, system_id64: string, read_at: string) =>
      ({
        market_id,
        system_id64,
        system_name: 'S' + system_id64,
        read_at,
      }) as HaulBuild;
    const groups = systemGroups([
      read(1, '10', '2026-12-01T10:00:00Z'),
      read(2, '20', '2026-12-10T10:00:00Z'),
      read(3, '10', '2026-12-05T10:00:00Z'),
      read(4, '30', '2026-12-09T10:00:00Z'),
    ]);
    // A newer reading anywhere in a system makes it the newest.
    expect(newestGroup(groups)?.key).toBe('20');
    expect(newestGroup(groups.slice(0, 1))?.key).toBe('10');
    const unreadable = systemGroups([
      read(1, '10', 'soon'),
      read(2, '20', 'later'),
    ]);
    expect(newestGroup(unreadable)?.key).toBe('10');
    expect(newestGroup([])).toBeNull();
  });

  it('keeps the system looked at on this browser, and nothing when it cannot', () => {
    localStorage.clear();
    expect(loadSystemKey(localStorage)).toBeNull();
    saveSystemKey(localStorage, '148100877195');
    expect(loadSystemKey(localStorage)).toBe('148100877195');
    expect(loadSystemKey(null)).toBeNull();
    expect(() => saveSystemKey(null, 'x')).not.toThrow();
    const full = {
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(() => saveSystemKey(full, 'x')).not.toThrow();
    const broken = {
      getItem: () => {
        throw new Error('no');
      },
    };
    expect(loadSystemKey(broken)).toBeNull();
  });
});

describe('what the page says about the plugin', () => {
  const now = new Date('2026-12-13T22:00:00Z');
  const ago = (minutes: number) =>
    new Date(now.valueOf() - minutes * 60_000).toISOString();

  it('asks about EDMC only of a member who has a key, where the plugin never reported', () => {
    // With no key there is no EDMC to ask about: the next step is Account.
    expect(pluginLine(null, now, 'none')).toEqual({
      text: 'no key on this account.',
      quiet: false,
      get: true,
    });
    expect(pluginLine(null, now, 'some')).toEqual({
      text: 'no key of yours has been used yet. Playing? Start EDMC.',
      quiet: true,
    });
    // Whether there is a key is not known yet: nothing is asked.
    expect(pluginLine(null, now)).toEqual({
      text: 'not heard from yet.',
      quiet: false,
    });
    expect(pluginLine('not a time', now, 'some').quiet).toBe(true);
    // Heard from: the keys change nothing.
    expect(pluginLine(ago(12), now, 'none')).toEqual({
      text: '12 minutes ago',
      quiet: false,
    });
  });

  it('is plain for a plugin heard from lately, as the site notes use only every five minutes', () => {
    expect(pluginLine(ago(0), now)).toEqual({
      text: 'in the last 5 minutes',
      quiet: false,
    });
    expect(pluginLine(ago(4), now).text).toBe('in the last 5 minutes');
    expect(pluginLine(ago(12), now).text).toBe('12 minutes ago');
    expect(pluginLine(ago(29), now).quiet).toBe(false);
  });

  it('turns amber from 30 minutes, and does not blame the member', () => {
    const quiet = pluginLine(ago(30), now);
    expect(quiet.quiet).toBe(true);
    expect(quiet.text).toBe('last heard 30 minutes ago. Playing? Start EDMC.');
    expect(pluginLine(ago(60), now).text).toContain('1 hour ago');
    expect(pluginLine(ago(5 * 60), now).text).toContain('5 hours ago');
    expect(pluginLine(ago(2 * 24 * 60), now).text).toContain('2 days ago');
  });
});

describe('what the page says of the trips left', () => {
  const now = new Date('2026-12-13T22:00:00Z');
  const at = '2026-12-13T21:00:00Z';

  it('gives them with the hold, and when that was seen on asking', () => {
    const line = tripsLeft(7_841, 11, 784, at, [], now);
    expect(line.each).toEqual(['11 (hold 784 t)']);
    expect(line.help).toMatch(
      /^In your newest cargo ship, as of .+\. A ship with less than half the hold of the one before counts after two weeks\.$/u,
    );
  });

  it('says whose hold it is, when only one of two commanders’ ships has been seen', () => {
    const one = {
      commander_name: 'Test Commander One',
      journal_fid: 'F1',
      hold_size_t: 784,
      hold_size_at: at,
    };
    const both = ['One', 'Two'].map((who, place) => ({
      commander_name: `Test Commander ${who}`,
      journal_fid: `F${place + 1}`,
    }));
    const answer = {
      hold_size_t: 784,
      commanders: [one],
      my_commanders: both,
    };
    expect(whoseHold(answer)).toBe('Test Commander One');
    const line = tripsLeft(7_841, 11, 784, at, [], now, whoseHold(answer));
    expect(line.each).toEqual(['Test Commander One 11 (hold 784 t)']);
    expect(line.help).toMatch(
      /^In Test Commander One's newest cargo ship, as of .+ after two weeks\. No ship of your other commander/u,
    );
    // The only commander there is; the hold of nobody knows whom; and with two
    // seen each is named already.
    expect(whoseHold({ ...answer, my_commanders: both.slice(1) })).toBeNull();
    expect(
      whoseHold({ ...answer, commanders: [{ ...one, hold_size_t: 6 }] }),
    ).toBeNull();
    expect(whoseHold({ ...answer, commanders: [one, one] })).toBeNull();
    expect(whoseHold({ ...answer, commanders: [] })).toBeNull();
  });

  it('says how to see them while no hold is known', () => {
    const line = tripsLeft(7_841, null, null, null, [], now);
    expect(line.each).toEqual([
      'not known yet. Fly your cargo ship once with EDMC running',
    ]);
  });

  it('names each commander, and says when only a small ship was seen', () => {
    const line = tripsLeft(
      1_568_001,
      11,
      784,
      at,
      [
        {
          commander_name: 'Test Commander One',
          hold_size_t: 784,
          hold_size_at: at,
        },
        {
          commander_name: 'Test Commander Two',
          hold_size_t: 6,
          hold_size_at: at,
        },
      ],
      now,
    );
    expect(line.each).toEqual([
      'Test Commander One 2,001 (hold 784 t)',
      'Test Commander Two not known (only a 6 t ship seen so far)',
    ]);
    expect(line.help).toMatch(/Test Commander One: 784 t, as of .+\./u);
    expect(line.help).toContain('press Send past journals in the plugin');
    // One hauler is no choice between two: no "alone", and nothing together.
    expect(line.either).toBe(false);
    expect(line.together).toBeNull();
  });

  it('says of two haulers that each figure is one of them alone, and what both together fly', () => {
    const holds = [784, 1_232].map((hold_size_t, place) => ({
      commander_name: `Test Commander ${['One', 'Two'][place]}`,
      hold_size_t,
      hold_size_at: at,
    }));
    // 50,072 t: 63.9 loads of 784 t, 40.6 of 1,232 t, 24.8 of both.
    const line = tripsLeft(50_072, 64, 784, at, holds, now);
    expect(line.each).toEqual([
      'Test Commander One 64 alone (hold 784 t)',
      'Test Commander Two 41 alone (hold 1,232 t)',
    ]);
    expect(line.either).toBe(true);
    expect(line.together).toBe('together, up to 25 each');
    expect(line.help).toMatch(
      /^Each of you carrying all of it alone, in your newest cargo ship, or both of you flying at the same time\. /u,
    );
    // One trip each is not "up to".
    expect(tripsLeft(1_500, 2, 784, at, holds, now).together).toBe(
      'together, 1 each',
    );
    // One of them does it in one trip: both flying is no fewer.
    const short = tripsLeft(700, 1, 784, at, holds, now);
    expect(short.together).toBeNull();
    expect(short.help).toMatch(
      /^Each of you carrying all of it alone, in your newest cargo ship\. /u,
    );
  });

  it('says of a third whose hold is not known that it is no way to fly it', () => {
    const holds = [784, 4, 1_232].map((hold_size_t, place) => ({
      commander_name: `Test Commander ${['One', 'Two', 'Three'][place]}`,
      hold_size_t,
      hold_size_at: at,
    }));
    const line = tripsLeft(50_072, 64, 784, at, holds, now);
    expect(line.each).toEqual([
      'Test Commander One 64 alone (hold 784 t)',
      'Test Commander Three 41 alone (hold 1,232 t)',
    ]);
    expect(line.together).toBe('together, up to 25 each');
    expect(line.notKnown).toEqual([
      'Test Commander Two not known (only a 4 t ship seen so far)',
    ]);
  });

  it('counts the trips of several at once at their holds added up, haulers only', () => {
    expect(tripsTogether(50_072, [784, 1_232])).toBe(25);
    expect(tripsTogether(2_016, [784, 1_232])).toBe(1);
    expect(tripsTogether(2_017, [784, 1_232])).toBe(2);
    expect(tripsTogether(100, [])).toBeNull();
    // A small ship's few tonnes are not counted in.
    expect(fewerTogether(7_840, [784, 6])).toBeNull();
    expect(fewerTogether(7_840, [784, 784, 6])).toBe(5);
    expect(fewerTogether(7_840, [784])).toBeNull();
  });
});

describe("one column for each of the member's carriers", () => {
  const one: HaulCarrier = {
    carrier_id: '3700000011',
    callsign: 'ABC-011',
    commander_name: 'Test Commander One',
    counted_t: 340,
    capacity_t: 25_000,
  };
  const two: HaulCarrier = {
    carrier_id: '3700000012',
    callsign: 'ABC-012',
    counted_t: 200,
  };
  const good = (
    left: number,
    by_carrier: Record<string, number>,
  ): HaulGood => ({
    symbol: 'steel',
    required: left,
    provided: 0,
    left,
    carrier: Object.values(by_carrier).reduce((a, b) => a + b, 0),
    to_buy: Math.max(
      0,
      left - Object.values(by_carrier).reduce((a, b) => a + b, 0),
    ),
    by_carrier,
  });

  it('gives each carrier a column only when there are two or more', () => {
    expect(carrierColumns(undefined)).toEqual([]);
    expect(carrierColumns([])).toEqual([]);
    expect(carrierColumns([one])).toEqual([]);
    expect(carrierColumns([one, two])).toEqual([one, two]);
  });

  it('heads a column with the commander, else the call sign, else its place', () => {
    expect(carrierLabel(one, 0)).toBe('Test Commander One');
    expect(carrierLabel(two, 1)).toBe('ABC-012');
    expect(carrierLabel({ ...two, callsign: null }, 1)).toBe('Carrier 2');
  });

  it('reads what one carrier holds of a good, nothing when it is not listed', () => {
    const steel = good(500, { '3700000011': 300 });
    expect(onCarrier(steel, one)).toBe(300);
    expect(onCarrier(steel, two)).toBe(0);
    expect(onCarrier({ ...steel, by_carrier: undefined }, one)).toBe(0);
  });

  it('calls a good split only when both carriers are needed to cover it', () => {
    const both = [one, two];
    // Neither alone has 500, together they do.
    expect(
      isSplit(good(500, { '3700000011': 300, '3700000012': 200 }), both),
    ).toBe(true);
    // One carrier has all of it: covered, not split.
    expect(
      isSplit(good(500, { '3700000011': 600, '3700000012': 0 }), both),
    ).toBe(false);
    expect(
      isSplit(good(500, { '3700000011': 500, '3700000012': 80 }), both),
    ).toBe(false);
    // Not covered at all: not split.
    expect(
      isSplit(good(500, { '3700000011': 300, '3700000012': 100 }), both),
    ).toBe(false);
    // With one carrier there is nothing to split.
    expect(isSplit(good(500, { '3700000011': 500 }), [one])).toBe(false);
  });
});

describe("trips at each of the member's commanders' own holds", () => {
  const one: HaulCommanderHold = {
    commander_name: 'Test Commander One',
    hold_size_t: 257,
    hold_size_at: '2026-06-04T18:54:51Z',
  };
  const two: HaulCommanderHold = {
    commander_name: 'Test Commander Two',
    hold_size_t: 784,
    hold_size_at: '2026-06-06T10:00:00Z',
  };

  it('counts trips for each only when two or more have a hold of their own', () => {
    expect(commanderHolds(undefined)).toEqual([]);
    expect(commanderHolds(null)).toEqual([]);
    expect(commanderHolds([])).toEqual([]);
    // One commander: the page keeps its single hold size.
    expect(commanderHolds([one])).toEqual([]);
    expect(commanderHolds([one, two])).toEqual([one, two]);
  });

  it('names a commander, or says so when the site has no name', () => {
    expect(commanderName(one)).toBe('Test Commander One');
    expect(commanderName({ ...one, commander_name: '  Padded Name ' })).toBe(
      'Padded Name',
    );
    for (const missing of [null, undefined, '', '   ']) {
      expect(commanderName({ ...one, commander_name: missing })).toBe(
        'A commander',
      );
    }
  });

  it('takes a hold of 100 t or more as a hauler, as the site does', () => {
    expect(HAULER_HOLD_T).toBe(100);
    expect(isHauler(99)).toBe(false);
    expect(isHauler(100)).toBe(true);
    // A Viper's 6 t, and a ship with no hold at all.
    expect(isHauler(6)).toBe(false);
    expect(isHauler(0)).toBe(false);
    expect(isHauler(784)).toBe(true);
  });

  it('rounds trips up, as the site does, and has none without a hold', () => {
    expect(tripsAtHold(257, 257)).toBe(1);
    expect(tripsAtHold(258, 257)).toBe(2);
    expect(tripsAtHold(18318, 257)).toBe(72);
    expect(tripsAtHold(18318, 784)).toBe(24);
    expect(tripsAtHold(0, 257)).toBe(0);
    expect(tripsAtHold(100, 0)).toBeNull();
    expect(tripsAtHold(100, -5)).toBeNull();
  });
});

describe('the share of the builds that has been delivered', () => {
  // The game's own share for each of these two real sites is in the answer.
  it.each(journey.builds.map((build) => [build.site_name, build] as const))(
    'is what the game says for %s',
    (_, build) => {
      expect(shareDelivered(build.needs as HaulTable)).toBe(
        percentDone(build.progress),
      );
    },
  );

  it('lies between the two for both together', () => {
    const [one, two] = journey.builds.map((build) =>
      percentDone(build.progress),
    );
    const both = shareDelivered(journey.together as HaulTable)!;
    expect(both).toBeGreaterThan(Math.min(one, two));
    expect(both).toBeLessThan(Math.max(one, two));
  });

  it('is not said when the site names no finished goods, or nothing is asked for', () => {
    expect(
      shareDelivered({
        ...journey.together,
        delivered: undefined,
      } as HaulTable),
    ).toBeNull();
    expect(
      shareDelivered({ goods: [], delivered: [], left_t: 0, to_buy_t: 0 }),
    ).toBeNull();
  });
});
