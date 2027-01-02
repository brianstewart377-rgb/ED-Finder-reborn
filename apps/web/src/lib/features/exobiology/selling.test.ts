// Where to sell what is carried. The answers are the ones the site's own code
// gives for real stations and real journal lines (tests/test_to_sell.py and
// tests/test_my_samples.py hold the files to the code).
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type {
  ExobiologyHolding,
  ExobiologyMySamples,
  ExobiologySellingStation,
  ExobiologyWhereToSell,
  MyRoute,
} from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import mine from '../../../../cypress/fixtures/journeys/exobiology-my-samples.json';
import targets from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';
import ExobiologyViews from './ExobiologyViewsTestHost.svelte';
import {
  atRiskLine,
  carriedBy,
  carrierFirst,
  carrierJump,
  carrierStop,
  MUCH_AT_RISK,
  measuredFrom,
  MINUTES_A_JUMP,
  nearestInWords,
  nearestIsOwn,
  nothingKnown,
  OWN_HELP,
  ownElsewhere,
  runByYours,
  stationFacts,
  toSell,
  wayInWords,
  aboutHowLong,
  type SellingCarrier,
} from './selling';
import {
  ONE,
  theRoutes,
  TWO,
} from '$lib/features/route/__fixtures__/the-routes';
import { asNextStop } from '$lib/features/route/next-stop';
import { carries } from './my-samples';
import { commanderShown } from '$lib/persistence/stores';

vi.mock('$lib/api/client', async () => ({
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyWhereToSell: vi.fn(),
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  autocompleteSystems: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const where = recorded as ExobiologyWhereToSell;
const [TOGETHER, FIRST] = (mine as ExobiologyMySamples).holdings;
const STATION = where.samples.nearest!;
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const places = vi.mocked(api.getExobiologyWhereToSell);
const samples = vi.mocked(api.getExobiologyMySamples);

beforeEach(() => {
  // An hour after the newest line of the first commander's journals.
  vi.useFakeTimers({
    now: new Date('2026-12-21T21:00:00Z'),
    toFake: ['Date'],
  });
  localStorage.clear();
  commanderShown.set('all');
  theRoutes.clear();
  session.set({ loading: false, authenticated: true });
  samples.mockReset().mockResolvedValue(mine as ExobiologyMySamples);
  places.mockReset().mockResolvedValue(where);
  vi.mocked(api.getExobiologyLastSeen).mockReset().mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const text = (testId: string) =>
  screen.getByTestId(testId).textContent!.replace(/\s+/gu, ' ').trim();
const holding = (change: Partial<ExobiologyHolding>): ExobiologyHolding => ({
  ...TOGETHER,
  ...change,
});
const station = (
  change: Partial<ExobiologySellingStation>,
): ExobiologySellingStation => ({ ...STATION, ...change });

describe('the nearest place to sell', () => {
  async function open(): Promise<HTMLElement> {
    render(ExobiologyViews);
    await fireEvent.click(screen.getByRole('tab', { name: 'My samples' }));
    return screen.findByTestId('exo-sell');
  }

  it('names the station once where it buys both, with all it takes to go there', async () => {
    const block = await open();
    expect(screen.getAllByTestId('exo-sell-part')).toHaveLength(1);
    const said = text('exo-sell');
    for (const part of [
      'Samples and scans',
      'The Pipework',
      'NGC 5315 Sector PD-S b4-1',
      '3,118.5 ly · large pad · 5,037 ls from the star',
      'Vista Genomics and Universal Cartographics seen on 17 December 2026',
      'From Eta Carinae, where you are now.',
    ])
      expect(said).toContain(part);
    expect(
      within(block).getByRole('link', {
        name: 'Show on map: NGC 5315 Sector PD-S b4-1',
      }),
    ).toHaveAttribute('href', '/map?system=2957217181161');
    expect(
      within(block).getByRole('button', {
        name: 'Copy NGC 5315 Sector PD-S b4-1',
      }),
    ).toBeInTheDocument();
    const found = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(found.violations.map((one) => one.id)).toEqual([]);
  });

  it('names a large pad further on where the nearest may not have one', async () => {
    const nearest = station({
      name: 'Nearer',
      largest_pad: null,
      distance_to_arrival_ls: 124_809,
    });
    places.mockResolvedValue({
      ...where,
      samples: { nearest, large_pad: STATION },
    });
    await open();
    expect(text('exo-sell')).toContain(
      'pad not known · 124,809 ls from the star A long flight in',
    );
    expect(text('exo-sell-large')).toContain('The Pipework');
    // The scans have a place of their own then.
    expect(screen.getAllByTestId('exo-sell-part')).toHaveLength(2);
  });

  it('says how far it looked where it found nothing, and names no station', async () => {
    places.mockResolvedValue({
      ...where,
      samples: {},
      scans: {},
      looked_to_ly: 812.3,
    });
    await open();
    expect(text('exo-sell')).toContain('Nothing known within 812.3 ly.');
    expect(screen.queryByRole('link', { name: /on the map/iu })).toBeNull();
  });

  it('is not asked for, or shown, with nothing to sell', async () => {
    const none = holding({
      total_cr: 0,
      samples: [],
      samples_cr: 0,
      samples_total: 0,
      scans: null,
    });
    samples.mockResolvedValue({ holdings: [none] });
    render(ExobiologyViews);
    await fireEvent.click(screen.getByRole('tab', { name: 'My samples' }));
    await screen.findByTestId('exo-lose');
    expect(screen.queryByTestId('exo-sell')).toBeNull();
    expect(places).not.toHaveBeenCalled();
    expect(toSell(none, where)).toEqual([]);
  });

  it('keeps the samples on the page when the places cannot be read', async () => {
    places.mockRejectedValue(new Error('503'));
    render(ExobiologyViews);
    await fireEvent.click(screen.getByRole('tab', { name: 'My samples' }));
    expect(await screen.findByTestId('exo-sell-problem')).toBeVisible();
    expect(text('exo-lose')).toContain('120 M');
  });

  it('is plain about what it does not know', () => {
    expect(nothingKnown({ ...where, last_seen: {} })).toContain(
      'does not know where you are',
    );
    expect(nothingKnown({ ...where, looked_to_ly: null })).toContain(
      'no list of stations',
    );
    expect(
      stationFacts(station({ distance_ly: 0, distance_to_arrival_ls: null })),
    ).toBe('where you are · large pad');
  });
});

it('says where they are, or when they were there', () => {
  const from = (now: string) => measuredFrom(where, new Date(now));
  expect(from('2026-12-21T20:59:00Z')).toBe(
    'From Eta Carinae, where you are now.',
  );
  expect(from('2026-12-22T01:00:00Z')).toBe(
    'From Eta Carinae, where you were 5 hours ago.',
  );
  expect(from('2026-12-23T01:00:00Z')).toBe(
    'From Eta Carinae, where you were on 21 December 2026.',
  );
});

describe('above the target list', () => {
  it('says what is not sold and how far it is to sell it, and leads there', async () => {
    samples.mockResolvedValue({ holdings: [FIRST] });
    render(ExobiologyViews);
    await waitFor(() =>
      expect(text('exo-at-risk')).toContain(
        '108 million credits not sold yet Nearest place to sell: 3,118.5 ly.',
      ),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'See My samples' }),
    );
    expect(await screen.findByTestId('exo-lose')).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'My samples' })).toHaveFocus(),
    );
  });

  it('stands under the next target on a phone, whose large key comes first', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 40rem)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    samples.mockResolvedValue({ holdings: [FIRST] });
    vi.mocked(api.getExobiologyTargets).mockResolvedValue(
      targets as api.ExobiologyTargets,
    );
    const seen_at = new Date().toISOString();
    const { start } = targets;
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      system: start,
      place: targets.places[start.id64 as keyof typeof targets.places],
      seen_at,
      source: 'plugin',
      longest_jump: { ly: 30, at: seen_at },
    });
    render(ExobiologyViews);
    const risk = await screen.findByTestId('exo-at-risk');
    const next = await screen.findByTestId('exo-next');
    await waitFor(() =>
      expect(
        next.compareDocumentPosition(screen.getByTestId('exo-at-risk')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy(),
    );
    expect(screen.getAllByTestId('exo-at-risk')).toHaveLength(1);
    expect(risk).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('says when it was so, when that is not now', async () => {
    render(ExobiologyViews);
    await waitFor(() =>
      expect(text('exo-at-risk')).toMatch(
        /^120 million credits not sold, as far as we know We have no flights of Second Pilot since 30 November, 12:30\. Sold or lost since\? Send the missing flights Nearest place to sell/u,
      ),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Send the missing flights' }),
    );
    expect(document.querySelector('#bring-up-to-date')).toBeVisible();
  });

  it('is there only when there is much to lose', () => {
    expect(
      atRiskLine(holding({ total_cr: MUCH_AT_RISK - 1 }), where),
    ).toBeNull();
    expect(atRiskLine(null, where)).toBeNull();
    expect(atRiskLine(TOGETHER, null)).toEqual({
      sum: '120 million credits not sold yet',
      nearest: null,
    });
    // Of a day that is past: not that nothing was sold on it.
    expect(atRiskLine(TOGETHER, null, ' on 21 December, 20:00')!.sum).toBe(
      '120 million credits still not sold on 21 December, 20:00',
    );
    expect(atRiskLine(TOGETHER, null, ', as far as we know')!.sum).toBe(
      '120 million credits not sold, as far as we know',
    );
  });

  it('says "at least" where something on board is not in the sum, as Home does', () => {
    const scans = { ...TOGETHER.scans!, complete: false };
    const some = { ...TOGETHER, scans };
    expect(carries(some)).toBe('at least 120 M');
    expect(atRiskLine(some, null)!.sum).toBe(
      'At least 120 million credits not sold yet',
    );
  });

  it('goes by the greater part of it, and makes up no distance', () => {
    const scans = { nearest: station({ distance_ly: 12 }) };
    const mostlyScans = holding({ samples_cr: 1, total_cr: 50_000_000 });
    expect(atRiskLine(mostlyScans, { ...where, scans })!.nearest).toBe(
      'Nearest place to sell: 12 ly.',
    );
    expect(atRiskLine(TOGETHER, { ...where, scans })!.nearest).toBe(
      'Nearest place to sell: 3,118.5 ly.',
    );
    expect(atRiskLine(TOGETHER, { ...where, samples: {} })!.nearest).toBeNull();
    expect(
      atRiskLine(TOGETHER, { ...where, last_seen: {} })!.nearest,
    ).toBeNull();
  });
});

describe('the member’s own carrier', () => {
  /** Made up, as whose it is is: it stands in a real system. */
  const CARRIER: SellingCarrier = {
    carrier_id: '3700000007',
    callsign: 'AAA-000',
    system: { id64: '371145512098', name: 'NGC 3324 Sector WU-F c11-1' },
    distance_ly: 45.8,
    seen_at: '2026-12-21T18:00:00Z',
    sold_at: '2026-12-20T21:00:00Z',
  };
  const both = (carrier: SellingCarrier): ExobiologyWhereToSell => ({
    ...where,
    samples: { ...where.samples, carrier },
    scans: { ...where.scans, carrier },
  });
  async function open(answer: ExobiologyWhereToSell): Promise<HTMLElement> {
    places.mockResolvedValue(answer);
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      system: { id64: '11304103', name: 'Eta Carinae' },
      seen_at: '2026-12-21T20:55:00Z',
      source: 'plugin',
      longest_jump: { ly: 65, at: '2026-12-21T20:00:00Z' },
    });
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'one', commander_name: null, is_owner: false },
    } as Partial<AuthState>);
    render(ExobiologyViews, { first: 'mine' });
    return screen.findByTestId('exo-sell-carrier');
  }

  it('comes first where it is the nearest, and the stations are one line that opens', async () => {
    const block = await open(both(CARRIER));
    await waitFor(() => expect(block).toHaveTextContent('45.8 ly, 1 jump'));
    expect(block).toHaveTextContent('Your carrier AAA-000');
    expect(block).toHaveTextContent('You last sold there on 20 December 2026');
    const line = screen.getByText(/^Or at a station/u);
    expect(line).toHaveTextContent(
      'Or at a station: The Pipework, 3,118.5 ly, 48 jumps, about an hour',
    );
    expect(line.closest('details')).not.toHaveAttribute('open');
    expect((await axe.run(document.body)).violations).toEqual([]);
    const part = within(block.closest<HTMLElement>('[data-testid=exo-sell]')!);
    await fireEvent.click(
      part.getByRole('button', {
        name: `Next stop in EDMC: ${CARRIER.system.name}`,
      }),
    );
    expect(await part.findByText('Next in EDMC')).toBeVisible();
    expect(theRoutes.routes[0].stops).toMatchObject([
      {
        system_id64: CARRIER.system.id64,
        system: CARRIER.system.name,
        words: 'Sell samples and scans at your carrier AAA-000',
      },
    ]);
  });

  it('comes after a station that is nearer', async () => {
    const block = await open(both({ ...CARRIER, distance_ly: 4000 }));
    expect(screen.queryByTestId('exo-sell-stations')).toBeNull();
    const own = screen.getByTestId('exo-sell-own');
    expect(
      own.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('buys the samples alone where nothing says that it buys scans', async () => {
    await open({ ...where, samples: { ...where.samples, carrier: CARRIER } });
    const [first, second] = screen.getAllByTestId('exo-sell-part');
    expect(first).toHaveTextContent(/^Samples Your carrier/u);
    expect(second).toHaveTextContent(/^Scans The Pipework/u);
    expect(screen.getAllByTestId('exo-sell-carrier')).toHaveLength(1);
  });

  it('says that it is about to leave, and that it should have', async () => {
    const jump = (at: string) => ({
      ...CARRIER,
      jump: {
        system: { id64: '10477373803', name: 'Sol' },
        leaves_at: `2026-12-21T${at}:00Z`,
      },
    });
    const block = await open(both(jump('21:40')));
    expect(block).toHaveTextContent(/Leaves for Sol in [\dhmin ]+, at 21:40/u);
    const now = Date.parse('2026-12-21T21:00:00Z');
    expect(carrierJump(jump('20:40'), now)).toBe(
      'Was to jump to Sol at 20:40. Not seen since.',
    );
    expect(carrierJump(CARRIER, now)).toBeNull();
  });

  it('is what the line above the targets names, with the jumps', async () => {
    places.mockResolvedValue(both(CARRIER));
    samples.mockResolvedValue({ holdings: [FIRST] });
    render(ExobiologyViews);
    await waitFor(() =>
      expect(text('exo-at-risk')).toContain(
        'Nearest place to sell: your carrier AAA-000, 45.8 ly.',
      ),
    );
    const { nearest } = where.samples;
    const say = (carrier: SellingCarrier | null, station = nearest) =>
      nearestInWords({ nearest: station, carrier }, 65);
    expect(say(CARRIER)).toBe(
      'Nearest place to sell: your carrier AAA-000, 45.8 ly, 1 jump.',
    );
    expect(say({ ...CARRIER, distance_ly: 0 })).toBe(
      'You can sell it at your carrier AAA-000, where you are.',
    );
    expect(say({ ...CARRIER, distance_ly: 4000 })).toBe(
      'Nearest place to sell: 3,118.5 ly, 48 jumps, about an hour.',
    );
    expect(say(CARRIER, undefined)).toContain('your carrier AAA-000');
    expect(carrierFirst({})).toBe(false);
    expect(carrierStop(CARRIER, 'Samples').words).toBe(
      'Sell samples at your carrier AAA-000',
    );
  });
});

describe('the way there', () => {
  it('is said in jumps where the range is known, and in time where it is long', () => {
    // A target in the system they are in: never "about 0 minutes".
    expect([0, 2.4, 4.9, 5, 36, 60, 310].map(aboutHowLong)).toEqual([
      'a few minutes',
      'a few minutes',
      'a few minutes',
      'about 5 minutes',
      'about 35 minutes',
      'about an hour',
      'about 5 hours',
    ]);
    expect(wayInWords(0, 65)).toBe('where you are');
    expect(wayInWords(14.44, null)).toBe('14.4 ly');
    expect(wayInWords(65, 65)).toBe('65 ly, 1 jump');
    expect(wayInWords(500, 65)).toBe('500 ly, 8 jumps');
    expect(wayInWords(1000, 65)).toBe('1,000 ly, 16 jumps, about 20 minutes');
    expect(wayInWords(9000, 65)).toBe('9,000 ly, 139 jumps, about 3 hours');
  });

  it('takes as long as the site reckons for the targets', async () => {
    const { readFile } = await import('node:fs/promises');
    const rules = JSON.parse(
      await readFile('../api/src/edfinder_api/exobiology/rules.json', 'utf-8'),
    );
    expect(rules.time.minutes_per_jump).toBe(MINUTES_A_JUMP);
  });
});

describe('the member’s own port', () => {
  const OWN = where.samples.own!;
  const THERE: MyRoute = {
    route_id: '00000000-0000-4000-8000-000000000001',
    kind: 'trip',
    stops: [
      { system_id64: '1', system: 'Been' },
      { system_id64: '2', system: 'Next' },
    ],
    done: 1,
    sent_at: '2026-12-23T12:00:00Z',
  };
  const mySamples = async (...routes: MyRoute[]) => {
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'one', commander_name: null, is_owner: false },
    } as Partial<AuthState>);
    for (const one of routes) theRoutes.has(one);
    render(ExobiologyViews, { first: 'mine' });
    return screen.findByTestId('exo-sell-own');
  };

  it('stands beside the nearest, with its distance and the day it was seen', async () => {
    const own = await mySamples();
    expect(own).toHaveTextContent('Your own port');
    expect(own).toHaveTextContent('Zhuravleva Landing');
    expect(own).toHaveTextContent('CPD-65 2513');
    expect(own).toHaveTextContent(stationFacts(OWN).split(' · ')[0]);
    expect(own).toHaveTextContent(
      'Vista Genomics and Universal Cartographics seen on',
    );
    await fireEvent.click(
      within(own).getByRole('button', { name: 'Your own port' }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(OWN_HELP);
    expect((await axe.run(document.body)).violations).toEqual([]);
  });

  it('is the next stop in EDMC in one press, before what is left of a trip', async () => {
    await mySamples(THERE);
    const key = await screen.findByRole('button', {
      name: `Next stop in EDMC: ${OWN.system.name}`,
    });
    await fireEvent.click(key);
    const stop = {
      system_id64: OWN.system.id64,
      system: OWN.system.name,
      words: 'Sell samples and scans at Zhuravleva Landing',
    };
    expect(await screen.findByText('Next in EDMC')).toBeVisible();
    expect(theRoutes.routes).toMatchObject([
      { kind: 'trip', stops: [THERE.stops[0], stop, THERE.stops[1]], done: 1 },
    ]);
  });

  it('goes to the commander whose samples they are, and touches no other list', async () => {
    theRoutes.commanders = [ONE, TWO];
    samples.mockResolvedValue({
      ...(mine as ExobiologyMySamples),
      holdings: [
        { ...TOGETHER, commander: null, journal_fid: null },
        ...[ONE, TWO].map((one) => ({
          ...TOGETHER,
          commander: one.commander_name,
          journal_fid: one.journal_fid,
        })),
      ],
    });
    commanderShown.set(TWO.journal_fid);
    await mySamples(
      { ...THERE, commander: TWO.journal_fid },
      { ...THERE, kind: 'buying', commander: ONE.journal_fid },
    );
    await fireEvent.click(
      await screen.findByRole('button', {
        name: `Next stop in EDMC for ${TWO.commander_name}: ${OWN.system.name}`,
      }),
    );
    expect(
      await screen.findByText(`Next in EDMC for ${TWO.commander_name}`),
    ).toBeVisible();
    // One's shopping list is none of its business.
    expect(screen.queryByText(/takes the place/u)).toBeNull();
    expect(
      theRoutes.routes.map(({ commander, stops }) => [commander, stops.length]),
    ).toEqual([
      [TWO.journal_fid, 3],
      [ONE.journal_fid, 2],
    ]);
  });

  it('is of the only commander who carries any, with all of them together', () => {
    const [, first, second] = (mine as ExobiologyMySamples).holdings;
    const whose = (...theirs: ExobiologyHolding[]) =>
      carriedBy({ holdings: [TOGETHER, ...theirs] }, TOGETHER);
    expect(whose(first, { ...second, total_cr: 0 })).toBe(first.journal_fid);
    expect(whose({ ...first, total_cr: 0 }, second)).toBe(second.journal_fid);
    expect(whose(first, second)).toBeNull();
    expect(carriedBy({ holdings: [TOGETHER, first, second] }, second)).toBe(
      second.journal_fid,
    );
  });

  it('goes to the one who flew last where more than one carries samples', async () => {
    theRoutes.commanders = [TWO, ONE];
    await mySamples();
    await fireEvent.click(
      await screen.findByRole('button', {
        name: `Next stop in EDMC for ${TWO.commander_name}: ${OWN.system.name}`,
      }),
    );
    await screen.findByText(`Next in EDMC for ${TWO.commander_name}`);
    expect(theRoutes.routes[0].commander).toBe(TWO.journal_fid);
  });

  it('says so first where it would take the place of a shopping list', async () => {
    await mySamples({ ...THERE, kind: 'buying' });
    expect(
      await screen.findByText(
        'In EDMC it takes the place of the stops you sent before.',
      ),
    ).toBeVisible();
  });

  it('says what it does for a faction the member follows, where that runs the station itself', () => {
    const now = Date.parse('2026-12-21T00:00:00Z');
    expect(OWN.run_by).toBe('Kumo Council');
    const say = (followed: string[], scans = true, one = OWN) =>
      runByYours(one, followed, { scans, now });
    expect(say(['Kumo Council'])).toBe(
      'Run by your faction, Kumo Council: scans sold there lift its influence.',
    );
    expect(say(['Kumo Council'], false)).toBe(
      'Run by your faction, Kumo Council.',
    );
    const old = { ...OWN, run_by_seen_at: '2026-11-03T00:00:00Z' };
    expect(say(['Kumo Council'], true, old)).toBe(
      'Run by your faction, Kumo Council, seen on 3 November: scans sold there lift its influence.',
    );
    expect(say([])).toBeNull();
    expect(say(['Another'])).toBeNull();
    // Nobody has docked at the nearest one since that is kept.
    expect(say(['Kumo Council'], true, where.samples.nearest!)).toBeNull();
  });

  it('is not named twice, nor made up', () => {
    const nearest = where.samples.nearest!;
    expect(ownElsewhere({ nearest, own: nearest })).toBeNull();
    expect(nearestIsOwn({ nearest, own: nearest })).toBe(true);
    expect(ownElsewhere({ nearest })).toBeNull();
    expect(nearestIsOwn({ nearest })).toBe(false);
    expect(ownElsewhere({ own: OWN })).toBe(OWN);
  });
});

describe('the next stop', () => {
  const stop = { system_id64: '9', system: 'Sol', words: 'Sell samples at A' };
  /** Marked, so that no page takes it for a stop of the trip. */
  const marked = { ...stop, put_in: true };
  const route = (kind: MyRoute['kind'], ids: string[], done: number) =>
    ({
      kind,
      done,
      stops: ids.map((id) => ({ system_id64: id, system: id })),
    }) as MyRoute;
  const ids = (one: { stops: { system_id64: string }[] }) =>
    one.stops.map((each) => each.system_id64);

  it('goes before what is left of a trip, once, and else is a list of its own', () => {
    const put = asNextStop(route('trip', ['1', '2', '9', '3'], 1), stop);
    expect([ids(put), put.done, put.replaces]).toEqual([
      ['1', '9', '2', '3'],
      1,
      false,
    ]);
    expect(put.stops[1]).toEqual(marked);
    for (const [there, replaces] of [
      [null, false],
      [route('trip', ['1'], 1), false],
      [route('buying', ['1'], 1), false],
      [route('buying', ['1', '2'], 1), true],
    ] as const)
      expect(asNextStop(there, stop)).toEqual({
        stops: [marked],
        done: 0,
        replaces,
      });
  });

  it('never sends more than the site keeps', () => {
    const many = Array.from({ length: 100 }, (_, one) => String(one + 100));
    const put = asNextStop(route('trip', many, 40), stop);
    expect([put.stops.length, put.stops[0], put.done]).toEqual([61, marked, 0]);
    expect(asNextStop(route('trip', many, 0), stop).stops).toHaveLength(100);
  });
});
