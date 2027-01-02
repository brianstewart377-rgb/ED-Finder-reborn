import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type {
  HaulAnswer,
  HaulCarrier,
  HaulGood,
  HaulTable,
} from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import { commanderShown } from '$lib/persistence/stores';
import HaulBoard from './HaulBoardTestHost.svelte';
import { jumpFuel } from './carrier-fuel';
import { CONSENT_LINE } from './carrier-link';
import { percentDone, saveChoices } from './haul';
import journey from '../../../../cypress/fixtures/journeys/haul/haul.json';

vi.mock('$lib/api/client', async () => ({
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  getChanges: vi.fn(),
  getHaul: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulPace: vi.fn(),
  putCarrierStock: vi.fn(),
  removeHaulBuild: vi.fn(),
  getHaulSellers: vi.fn(),
  getHaulSellersTogether: vi.fn(),
  getHaulSellersOfGoods: vi.fn(),
  autocompleteSystems: vi.fn(),
  getPluginKeys: vi.fn(),
  makePluginKey: vi.fn(),
  cancelPluginKey: vi.fn(),
  getCarrierLink: vi.fn(),
  startCarrierLink: vi.fn(),
  removeCarrierLink: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

// EDDI's two real depot lists (tests/fixtures/haul), as the site answers
// for them: what is left of each good is needed minus delivered.
interface Depot {
  event: string;
  MarketID: number;
  timestamp: string;
  ConstructionProgress: number;
  ResourcesRequired: {
    Name: string;
    Name_Localised: string;
    RequiredAmount: number;
    ProvidedAmount: number;
  }[];
}
const depots = readFileSync(
  resolve(
    process.cwd(),
    '../../tests/fixtures/haul/eddi-colonisation-samples.jsonl',
  ),
  'utf8',
)
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line) as Depot)
  .filter((event) => event.event === 'ColonisationConstructionDepot');

function goodsOf(depot: Depot): HaulGood[] {
  return depot.ResourcesRequired.filter(
    (good) => good.RequiredAmount > good.ProvidedAmount,
  )
    .map((good) => {
      const left = good.RequiredAmount - good.ProvidedAmount;
      return {
        symbol: good.Name.slice(1, -'_name;'.length).toLowerCase(),
        name: good.Name_Localised,
        required: good.RequiredAmount,
        provided: good.ProvidedAmount,
        left,
        carrier: null,
        to_buy: left,
      };
    })
    .sort((a, b) => b.left - a.left);
}

// Both lists added up, good by good, as the site adds them up.
function addedUp(lists: HaulGood[][]): HaulGood[] {
  const summed = new Map<string, HaulGood>();
  for (const good of lists.flat()) {
    const before = summed.get(good.symbol);
    summed.set(
      good.symbol,
      before
        ? {
            ...before,
            required: before.required + good.required,
            provided: before.provided + good.provided,
            left: before.left + good.left,
            to_buy: before.to_buy + good.to_buy,
          }
        : good,
    );
  }
  return [...summed.values()].sort((a, b) => b.left - a.left);
}

function tableOf(goods: HaulGood[], hold: number | null): HaulTable {
  const left = goods.reduce((sum, good) => sum + good.left, 0);
  return {
    goods,
    left_t: left,
    to_buy_t: goods.reduce((sum, good) => sum + good.to_buy, 0),
    trips: hold ? Math.ceil(left / hold) : null,
  };
}

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number): string =>
  new Date(Date.now() - days * DAY).toISOString();

// Both builds were read an hour ago, so both count by default.
function answerFor(hold: number | null): HaulAnswer {
  const [first, second] = depots;
  // One moment for both: a millisecond between them, and the page would open
  // on the other one.
  const read_at = ago(1 / 24);
  return {
    hold_size_t: hold,
    hold_size_at: hold ? '2026-06-04T18:54:51Z' : null,
    carrier_at: null,
    builds: [
      {
        market_id: second.MarketID,
        read_at,
        system_id64: null,
        system_name: null,
        site_name: null,
        site_type: null,
        progress: second.ConstructionProgress,
        needs: tableOf(goodsOf(second), hold),
      },
      {
        market_id: first.MarketID,
        read_at,
        system_id64: null,
        system_name: 'Col 285 Sector BW-U c3-5',
        site_name: null,
        site_type: 'SpaceConstructionDepot',
        progress: first.ConstructionProgress,
        needs: tableOf(goodsOf(first), hold),
      },
    ],
    together: tableOf(addedUp([goodsOf(first), goodsOf(second)]), hold),
  };
}

function signIn(): void {
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated: true,
    loading: false,
    user: {
      account_id: 'account-one',
      commander_name: 'Test Commander',
      is_owner: false,
    },
    ownerClaimAvailable: false,
    error: null,
  });
}

// The page shows one system at a time: choose the one a build is in.
async function showSystemOf(build: {
  market_id: number;
  system_id64?: string | null;
  system_name?: string | null;
}): Promise<void> {
  await screen.findByTestId('haul-table');
  const select = screen.queryByTestId(
    'haul-system-select',
  ) as HTMLSelectElement | null;
  if (!select) return;
  const key =
    build.system_id64 ?? build.system_name ?? `site-${build.market_id}`;
  if (select.value !== key)
    await fireEvent.change(select, { target: { value: key } });
}

describe('the Haul page', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    theAccount.clear();
    fakeChanges.begin('account-one');
    vi.mocked(api.getChanges).mockImplementation(fakeChanges.answer);
    commanderShown.hydrate();
    vi.mocked(api.getPluginKeys).mockResolvedValue([]);
    // The carrier link box has its own tests (CarrierLinkBox.test.ts); here the
    // site has no lock key, so the box stays out of the way.
    vi.mocked(api.getCarrierLink).mockResolvedValue({
      available: false,
      recently_signed_in: true,
      recent_seconds_left: 600,
      consent_version: 1,
      links: [],
    });
    // Where to buy has its own tests (WhereToBuy.test.ts); here it only waits.
    vi.mocked(api.getHaulSellers).mockReturnValue(new Promise(() => {}));
    vi.mocked(api.getHaulSellersTogether).mockReturnValue(
      new Promise(() => {}),
    );
    signIn();
  });
  afterEach(() => cleanup());

  it('shows all builds together first, with trips at the hold size', async () => {
    const answer = answerFor(257);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    const table = await screen.findByTestId('haul-table');
    expect(screen.getByTestId('haul-all')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(table).getAllByRole('row')).toHaveLength(
      answer.together.goods.length + 2,
    );
    expect(screen.getByTestId('haul-left-total')).toHaveTextContent(
      `${answer.together.left_t.toLocaleString()} t`,
    );
    expect(screen.getByTestId('haul-trips')).toHaveTextContent(
      `Trips left: ${answer.together.trips} (hold 257 t)`,
    );
    // The carrier is not known yet: no column for it, and still to buy would
    // only repeat still needed.
    expect(within(table).queryByText('On your carrier')).toBeNull();
    expect(within(table).queryByText('Still to buy')).toBeNull();
    expect(screen.getByTestId('haul-carrier-note')).toHaveTextContent(
      "Your carrier's goods are not counted yet. Set up your carrier",
    );
    // The button beside it opens the panel with the ways to do that.
    await fireEvent.click(screen.getByTestId('haul-carrier-set-up'));
    expect(screen.getByTestId('haul-carrier-panel')).toBeVisible();
  });

  it('has its list of builds behind one line on a phone, and shuts it once a build is chosen', async () => {
    const answer = answerFor(257);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    const key = screen.getByTestId('haul-list-open');
    const open = () => key.getAttribute('aria-expanded') === 'true';
    expect(key.parentElement).toHaveTextContent('2 of 2 builds ticked');
    expect(open()).toBe(false);
    await fireEvent.click(key);
    expect(open()).toBe(true);
    // Ticking is not choosing: there may be more to tick.
    const [{ market_id: build }] = answer.builds;
    await fireEvent.click(screen.getByTestId(`haul-count-${build}`));
    expect(open()).toBe(true);
    await fireEvent.click(screen.getByTestId(`haul-build-${build}`));
    await waitFor(() => expect(open()).toBe(false));
    // The one that is chosen already shuts it too.
    await fireEvent.click(key);
    await fireEvent.click(screen.getByTestId(`haul-build-${build}`));
    await waitFor(() => expect(open()).toBe(false));
    // Another system is where they go on looking.
    await fireEvent.click(key);
    const [, other] = answer.builds;
    await showSystemOf(other);
    expect(
      await screen.findByTestId(`haul-build-${other.market_id}`),
    ).toBeVisible();
    expect(open()).toBe(true);
  });

  it('keeps its list of builds shut on a phone once a member has shut it, with none ticked', async () => {
    const answer = answerFor(257);
    vi.mocked(api.getHaul).mockImplementation(async () =>
      structuredClone(answer),
    );
    saveChoices(
      localStorage,
      Object.fromEntries(answer.builds.map((one) => [one.market_id, false])),
    );
    render(HaulBoard);
    const key = await screen.findByTestId('haul-list-open');
    await waitFor(() => expect(key).toHaveAttribute('aria-expanded', 'true'));
    await fireEvent.click(key);
    expect(key).toHaveAttribute('aria-expanded', 'false');
    // Asking again opens nothing.
    const asked = vi.mocked(api.getHaul).mock.calls.length;
    await fireEvent.click(screen.getByTestId('haul-refresh'));
    await waitFor(() =>
      expect(screen.getByTestId('haul-refresh')).not.toBeDisabled(),
    );
    expect(vi.mocked(api.getHaul).mock.calls.length).toBeGreaterThan(asked);
    expect(key).toHaveAttribute('aria-expanded', 'false');
  });

  it("counts trips at each commander's own hold when two have one, and says whose each is", async () => {
    const answer: HaulAnswer = {
      ...answerFor(784),
      commanders: [
        {
          commander_name: 'Test Commander One',
          hold_size_t: 257,
          hold_size_at: '2026-06-04T18:54:51Z',
        },
        {
          commander_name: 'Test Commander Two',
          hold_size_t: 784,
          hold_size_at: '2026-06-06T10:00:00Z',
        },
      ],
    };
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    const left = answer.together.left_t;
    // Nor is the account's one figure said as well. Each figure is one of
    // them alone, so they are joined with "or"; and both at the same time is
    // said too, at the two holds added up, as Where to buy shares it out.
    expect(screen.getByTestId('haul-trips')).toHaveTextContent(
      new RegExp(
        `^Trips left: Test Commander One ${Math.ceil(left / 257)} alone \\(hold 257 t\\), or Test Commander Two ${Math.ceil(left / 784)} alone \\(hold 784 t\\), or together, up to ${Math.ceil(left / (257 + 784))} each$`,
        'u',
      ),
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Trips left' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      /^Each of you carrying all of it alone, in your newest cargo ship, or both of you flying at the same time\./u,
    );
  });

  it('says last of whom no hold is known, after the ways to fly it', async () => {
    const answer: HaulAnswer = {
      ...answerFor(784),
      commanders: [257, 6, 784].map((hold_size_t, place) => ({
        commander_name: `Test Commander ${['One', 'Two', 'Three'][place]}`,
        hold_size_t,
        hold_size_at: '2026-06-06T10:00:00Z',
      })),
    };
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    expect(await screen.findByTestId('haul-trips')).toHaveTextContent(
      /\(hold 257 t\), or Test Commander Three \d+ alone \(hold 784 t\), or together, up to \d+ each, Test Commander Two not known \(only a 6 t ship seen so far\)$/u,
    );
  });

  it('does not count trips at a commander whose only ship seen has a small hold, and says so', async () => {
    const answer: HaulAnswer = {
      ...answerFor(784),
      commanders: [
        {
          commander_name: 'Test Commander One',
          hold_size_t: 257,
          hold_size_at: '2026-06-04T18:54:51Z',
        },
        {
          commander_name: 'Test Commander Two',
          hold_size_t: 6,
          hold_size_at: '2026-06-06T10:00:00Z',
        },
      ],
    };
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    const left = answer.together.left_t;
    // Never a figure counted at six tonnes.
    expect(screen.getByTestId('haul-trips')).toHaveTextContent(
      `Trips left: Test Commander One ${Math.ceil(left / 257)} (hold 257 t), Test Commander Two not known (only a 6 t ship seen so far)`,
    );
    // What to do about it is told on asking.
    await fireEvent.click(screen.getByRole('button', { name: 'Trips left' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'press Send past journals in the plugin, or fly a ship with a hold of 100 t or more.',
    );
  });

  it('keeps saying one hold size when only one commander has a hold of their own', async () => {
    const answer: HaulAnswer = {
      ...answerFor(257),
      commanders: [
        {
          commander_name: 'Test Commander One',
          hold_size_t: 257,
          hold_size_at: '2026-06-04T18:54:51Z',
        },
      ],
    };
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(screen.getByTestId('haul-trips')).toHaveTextContent(
      `Trips left: ${answer.together.trips} (hold 257 t)`,
    );
  });

  it('says at the top how far along and how much is left, for all builds and then for one', async () => {
    const answer = journey as unknown as HaulAnswer;
    // The recorded answer's builds were read on 13 and 14 December 2026, and a
    // build not read for a fortnight is not counted: the day is held an hour
    // after the answer was made, as in the journeys that play it back.
    vi.useFakeTimers({
      toFake: ['Date'],
      now: Date.parse(answer.builds[0].read_at) + 60 * 60_000,
    });
    onTestFinished(() => void vi.useRealTimers());
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    const now = await screen.findByTestId('haul-now');
    expect(now).toHaveTextContent('57% done');
    expect(now).toHaveTextContent(
      `Still to buy ${answer.together.to_buy_t.toLocaleString()} t`,
    );
    expect(now).toHaveTextContent('540 t is on your carriers');
    const [build] = answer.builds;
    await showSystemOf(build);
    await fireEvent.click(screen.getByTestId(`haul-build-${build.market_id}`));
    expect(now).toHaveTextContent(`${build.site_name}, ${build.system_name}`);
    expect(now).toHaveTextContent('24% done');
    expect(
      screen.getByRole('region', { name: `Goods for ${build.site_name}` }),
    ).toContainElement(screen.getByTestId('haul-table'));
    // Each good says how much of it is there, for its bar.
    const steel = build.needs.goods.find((good) => good.symbol === 'steel')!;
    expect(screen.getByRole('rowheader', { name: 'Steel' })).toHaveAttribute(
      'title',
      `${steel.provided.toLocaleString()} t of ${steel.required.toLocaleString()} t delivered`,
    );
  });

  it('opens Where to buy on the search the map was sent from', async () => {
    const answer = journey as unknown as HaulAnswer;
    const [, second] = answer.builds;
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    // Another system is the one the address and the browser would open.
    render(HaulBoard, { buy: String(second.market_id) });
    const panel = await screen.findByTestId('haul-where-panel');
    await waitFor(() => expect(panel).toBeVisible());
    expect(panel).toHaveAccessibleName(
      `Where to buy for ${second.site_name}, ${second.system_name}`,
    );
    cleanup();
    render(HaulBoard, { buy: 'together' });
    await waitFor(() =>
      expect(screen.getByTestId('haul-where-panel')).toHaveAccessibleName(
        'Where to buy for Ticked builds',
      ),
    );
    expect(screen.getByTestId('haul-where-panel')).toBeVisible();
    cleanup();
    // A carrier load is made anew, in the panel it is made in.
    render(HaulBoard, { buy: 'load' });
    await waitFor(() =>
      expect(screen.getByTestId('haul-fit-panel')).toBeVisible(),
    );
    cleanup();
    // One that is finished, or was never there: Haul as it opens.
    render(HaulBoard, { buy: '1' });
    await screen.findByTestId('haul-table');
    expect(screen.getByTestId('haul-where-panel')).not.toBeVisible();
    cleanup();
    // "Fill a carrier" on the front page: for the build that it names there.
    render(HaulBoard, { build: String(second.market_id), buy: 'load' });
    await waitFor(() =>
      expect(screen.getByTestId('haul-fit-panel')).toBeVisible(),
    );
    expect(
      screen.getByTestId(`haul-build-${second.market_id}`),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('has a cart button for where to buy at the top, for the builds being counted, with no build chosen', async () => {
    const answer = oneRecentOneOld();
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    const button = screen.getByTestId('haul-where-open');
    // It sits in the bar at the top, not among the goods, and has the cart.
    expect(button.closest('.haul-bar')).not.toBeNull();
    expect(button.closest('.haul-bar')).toBe(
      screen.getByTestId('haul-fit-open').closest('.haul-bar'),
    );
    expect(button.querySelector('svg')).not.toBeNull();
    expect(button).toHaveTextContent('Where to buy');
    expect(button).toHaveAccessibleName('Where to buy for the ticked builds');
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('haul-where-panel')).not.toBeVisible();
    expect(api.getHaulSellersTogether).not.toHaveBeenCalled();

    await fireEvent.click(button);
    const panel = await screen.findByTestId('haul-where-panel');
    expect(panel).toBeVisible();
    expect(panel).toHaveAccessibleName('Where to buy for Ticked builds');
    expect(button).toHaveAttribute('aria-expanded', 'true');
    // The goods of the ticked builds, added up, are what it is for.
    expect(
      within(within(panel).getByTestId('haul-buying')).getAllByRole('listitem'),
    ).toHaveLength(
      answer.together.goods.filter((good) => good.to_buy > 0).length,
    );
    // It looks by itself, once: for the ticked builds (the old one is
    // unticked), not for one build.
    expect(api.getHaulSellersTogether).toHaveBeenCalledTimes(1);
    expect(api.getHaulSellers).not.toHaveBeenCalled();
    expect(vi.mocked(api.getHaulSellersTogether).mock.calls[0][0]).toEqual([
      answer.builds[0].market_id,
    ]);
  });

  it('does the same for one build when it is chosen, and keeps the list of builds beside the panel', async () => {
    const answer = answerFor(257);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    const build = answer.builds[1];
    await showSystemOf(build);
    await fireEvent.click(screen.getByTestId(`haul-build-${build.market_id}`));
    // The old "choose a build first" line is gone: the button is always there.
    expect(screen.queryByTestId('haul-where-pick')).toBeNull();
    // It is a panel to open, not a section at the bottom of the page.
    expect(screen.queryByTestId('haul-where')).toBeNull();
    const button = screen.getByTestId('haul-where-open');
    expect(button).toHaveAccessibleName(/^Where to buy for (?!the builds)/);
    await fireEvent.click(button);
    const panel = await screen.findByTestId('haul-where-panel');
    expect(panel).toHaveAccessibleName(/^Where to buy for /);
    expect(within(panel).getByTestId('haul-where')).toBeTruthy();
    expect(screen.getByTestId(`haul-build-${build.market_id}`)).toBeTruthy();
    expect(api.getHaulSellers).toHaveBeenCalledTimes(1);
    expect(api.getHaulSellersTogether).not.toHaveBeenCalled();
    expect(vi.mocked(api.getHaulSellers).mock.calls[0][0]).toBe(
      build.market_id,
    );
  });

  it('cannot be pressed when there is nothing left to buy', async () => {
    const answer = answerFor(257);
    answer.together = {
      ...answer.together,
      goods: answer.together.goods.map((good) => ({ ...good, to_buy: 0 })),
    };
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(screen.getByTestId('haul-where-open')).toBeDisabled();
    expect(screen.getByTestId('haul-where-open')).toHaveAttribute(
      'title',
      'Nothing is left to buy',
    );
  });

  it('closes the where to buy panel with its button or Escape, and when another build is chosen', async () => {
    const answer = oneRecentOneOld();
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    const first = await screen.findByTestId(
      `haul-build-${answer.builds[0].market_id}`,
    );
    await fireEvent.click(first);
    await fireEvent.click(await screen.findByTestId('haul-where-open'));
    expect(await screen.findByTestId('haul-where-panel')).toBeVisible();
    await fireEvent.click(screen.getByTestId('haul-where-panel-close'));
    expect(screen.getByTestId('haul-where-panel')).not.toBeVisible();
    expect(screen.getByTestId('haul-where-open')).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    await fireEvent.click(screen.getByTestId('haul-where-open'));
    expect(await screen.findByTestId('haul-where-panel')).toBeVisible();
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('haul-where-panel')).not.toBeVisible();

    // Escape inside the Search near box belongs to that box.
    await fireEvent.click(screen.getByTestId('haul-where-open'));
    expect(await screen.findByTestId('haul-where-panel')).toBeVisible();
    const near = within(screen.getByTestId('haul-where-panel')).getByLabelText(
      /Search near/,
    );
    await fireEvent.keyDown(near, { key: 'Escape' });
    expect(screen.getByTestId('haul-where-panel')).toBeVisible();

    // Choosing the combined view, or another build, shuts it.
    await fireEvent.click(screen.getByTestId('haul-all'));
    expect(screen.getByTestId('haul-where-panel')).not.toBeVisible();
    expect(screen.getByTestId('haul-where-open')).toHaveAccessibleName(
      'Where to buy for the ticked builds',
    );
  });

  it('keeps the plugin a click away once there are builds', async () => {
    vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
    render(HaulBoard);
    const setup = await screen.findByTestId('haul-setup');
    expect(setup).not.toHaveAttribute('open');
    expect(within(setup).getByTestId('plugin-download')).toBeTruthy();
  });

  it('opens what each PC sends from the line about the plugin', async () => {
    vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
    render(HaulBoard);
    const setup = await screen.findByTestId('haul-setup');
    await fireEvent.click(screen.getByRole('button', { name: 'Your PCs' }));
    await waitFor(() => expect(setup).toHaveAttribute('open'));
    expect(within(setup).getByText(/^The EDMC plugin:/u)).toHaveFocus();
  });

  it('puts the plugin setup below the builds, so the table starts near the top', async () => {
    vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
    render(HaulBoard);
    const setup = await screen.findByTestId('haul-setup');
    const table = await screen.findByTestId('haul-table');
    expect(
      table.compareDocumentPosition(setup) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('offers the carrier link once there are builds, and only when the site has its lock key', async () => {
    vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
    render(HaulBoard);
    await screen.findByTestId('haul-setup');
    // The site has no lock key (see beforeEach): nothing is offered.
    await waitFor(() => expect(api.getCarrierLink).toHaveBeenCalled());
    expect(screen.queryByTestId('haul-carrier-link')).toBeNull();
    cleanup();

    vi.mocked(api.getCarrierLink).mockResolvedValue({
      available: true,
      recently_signed_in: true,
      recent_seconds_left: 600,
      consent_version: 1,
      links: [],
    });
    render(HaulBoard);
    await screen.findByTestId('haul-setup');
    // It waits in the panel: nothing opens by itself.
    expect(screen.getByTestId('haul-carrier-panel')).not.toBeVisible();
    await fireEvent.click(screen.getByTestId('haul-carrier-open'));
    expect(await screen.findByTestId('haul-carrier-link-button')).toBeVisible();
  });

  describe('the one place to set up a carrier', () => {
    const links = (...states: ('ready' | 'sign_in_needed')[]) => ({
      available: true,
      recently_signed_in: true,
      recent_seconds_left: 600,
      consent_version: 1,
      links: states.map((state, index) => ({
        journal_fid: `F100000${index}`,
        commander_name: `Test Commander ${index}`,
        state,
        agreed_at: ago(2),
        last_read_at: null as string | null,
        last_problem: null as string | null,
      })),
    });
    afterEach(() => window.history.replaceState(null, '', '/'));

    it('has a button that says how the carrier stands', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
      render(HaulBoard);
      const button = await screen.findByTestId('haul-carrier-open');
      expect(button).toHaveTextContent('Carrier: not set up');
      expect(button.closest('.haul-bar')).toBe(
        screen.getByTestId('haul-fit-open').closest('.haul-bar'),
      );
      cleanup();

      vi.mocked(api.getHaul).mockResolvedValue({
        ...answerFor(257),
        carrier_at: new Date(Date.now() - 12 * 60_000).toISOString(),
        carrier_counted_t: 340,
      });
      render(HaulBoard);
      expect(await screen.findByTestId('haul-carrier-open')).toHaveTextContent(
        'Carrier: updated 12 minutes ago',
      );
      cleanup();

      vi.mocked(api.getCarrierLink).mockResolvedValue(
        links('ready', 'sign_in_needed'),
      );
      render(HaulBoard);
      const needs = await screen.findByTestId('haul-carrier-open');
      await waitFor(() =>
        expect(needs).toHaveTextContent('Carrier: Test Commander 1 needs you'),
      );
      expect(needs).toHaveClass('haul-carrier-needs-you');
      // Even then the member opens it themselves.
      expect(screen.getByTestId('haul-carrier-panel')).not.toBeVisible();
    });

    it('is about the commander whose list came, with a quiet mark for the one whose is late', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
      const both = links('ready', 'ready');
      both.links[0].last_problem = 'frontier_down';
      both.links[1].last_read_at = new Date(
        Date.now() - 5 * 60_000,
      ).toISOString();
      vi.mocked(api.getCarrierLink).mockResolvedValue(both);
      render(HaulBoard);
      const mark = await screen.findByTestId('haul-carrier-late');
      const button = screen.getByTestId('haul-carrier-open');
      expect(button).toContainElement(mark);
      expect(button).toHaveTextContent(
        'Carrier: Test Commander 1’s list 5 minutes ago',
      );
      expect(mark).toHaveTextContent(
        'Test Commander 0: Frontier not answering',
      );
      expect(button).not.toHaveClass('haul-carrier-needs-you');
    });

    it('holds all three ways, with the words to agree to in full', async () => {
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answerFor(257),
        carrier_total_t: 18_777,
        carrier_total_at: ago(1 / 24),
        carrier_counted_t: 0,
      });
      vi.mocked(api.getCarrierLink).mockResolvedValue(links());
      render(HaulBoard);
      await fireEvent.click(await screen.findByTestId('haul-carrier-open'));
      await screen.findByTestId('haul-carrier-link-button');
      const panel = screen.getByTestId('haul-carrier-panel');
      expect(
        within(panel)
          .getAllByRole('heading', { level: 3 })
          .map((heading) => heading.textContent),
      ).toEqual([
        'Where it is',
        'From Frontier',
        'From EDMC',
        'Type it yourself',
      ]);
      const consent = within(panel).getByTestId('haul-carrier-link-consent');
      expect(consent).toBeVisible();
      expect(consent).toHaveTextContent(CONSENT_LINE);
      expect(consent.closest('details')).toBeNull();
      expect(
        within(panel).getByText(/Enable Fleet Carrier CAPI Queries/),
      ).toBeVisible();
      expect(within(panel).getByTestId('haul-carrier-type')).toBeVisible();
    });

    it('says where the carrier is, and how far from the system being hauled to', async () => {
      const [build] = answerFor(257).builds;
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answerFor(257),
        builds: [{ ...build, system_id64: '3', system_name: 'Test System' }],
      });
      vi.mocked(api.getCarrierLink).mockResolvedValue(links());
      vi.mocked(api.getHaulCarriers).mockRejectedValueOnce(new Error('away'));
      render(HaulBoard);
      await fireEvent.click(await screen.findByTestId('haul-carrier-open'));
      const where = within(screen.getByTestId('haul-carrier-where'));
      const again = await where.findByRole('button', { name: 'Try again' });
      vi.mocked(api.getHaulCarriers).mockResolvedValue({
        ready: true,
        carriers: [
          {
            carrier_id: '3700000007',
            callsign: 'AAA-000',
            commander_name: 'Test Pilot',
            system_id64: '1694121347427',
            system_name: 'HR 3635',
            seen_at: ago(1 / 12),
            distance_ly: 612.4,
          },
        ],
      });
      await fireEvent.click(again);
      await where.findByText('HR 3635');
      expect(api.getHaulCarriers).toHaveBeenLastCalledWith('3');
      const said = screen.getByTestId('haul-carrier-where');
      expect(said).toHaveTextContent('AAA-000, Test Pilot');
      expect(said).toHaveTextContent('seen 2 hours ago');
      expect(said).toHaveTextContent(
        '612.4 ly from Test System: 2 carrier jumps',
      );
      expect(
        where.getByRole('button', { name: /copy hr 3635/iu }),
      ).toBeVisible();
      // Asked when a panel that says it opens, not with every look at Haul.
      expect(api.getHaulCarriers).toHaveBeenCalledTimes(2);
    });

    it('opens by itself only when the member is back from Frontier, and only once', async () => {
      window.history.replaceState(
        null,
        '',
        '/build/haul?system=1&carrier=kept',
      );
      vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
      vi.mocked(api.getCarrierLink).mockResolvedValue(links('ready'));
      render(HaulBoard);
      await waitFor(() =>
        expect(screen.getByTestId('haul-carrier-panel')).toBeVisible(),
      );
      expect(screen.getByTestId('haul-carrier-link-note')).toHaveTextContent(
        /^Kept\./,
      );
      // Loading the page again does not open it again.
      expect(location.search).toBe('?system=1');
      // Nothing opened it, so shutting it goes to its button.
      await fireEvent.click(screen.getByTestId('haul-carrier-panel-close'));
      expect(screen.getByTestId('haul-carrier-open')).toHaveFocus();
    });
  });

  it('shows one build’s list, biggest first, with its share done', async () => {
    const answer = answerFor(257);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    const build = answer.builds[1];
    await showSystemOf(build);
    const button = await screen.findByTestId(`haul-build-${build.market_id}`);
    // The system's name is on the box the build sits in.
    expect(button.closest('li.haul-system')).toHaveTextContent(
      'Col 285 Sector BW-U c3-5',
    );
    expect(button).toHaveTextContent('Site not named yet');
    expect(button).toHaveTextContent('Orbital site');
    expect(button).toHaveTextContent('24% done');
    await fireEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    // The game's own share, also when the site names no finished goods.
    expect(screen.getByTestId('haul-now')).toHaveTextContent('24% done');
    // The site is not named yet, so the heading is the system's name.
    expect(
      screen.getByRole('heading', { name: 'Col 285 Sector BW-U c3-5' }),
    ).toBeTruthy();
    const rows = within(screen.getByTestId('haul-table')).getAllByRole('row');
    const names = rows
      .slice(1, -1)
      .map((row) => within(row).getByRole('rowheader').textContent);
    expect(names).toEqual(build.needs.goods.map((good) => good.name));
  });

  it('shows the carrier’s column once it is known, and none for the hold', async () => {
    const answer = answerFor(257);
    const first = answer.builds[1].needs.goods[0];
    answer.builds[1].needs.goods[0] = {
      ...first,
      carrier: Math.floor(first.left / 2),
      to_buy: first.left - Math.floor(first.left / 2),
    };
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await showSystemOf(answer.builds[1]);
    await fireEvent.click(
      await screen.findByTestId(`haul-build-${answer.builds[1].market_id}`),
    );
    const table = screen.getByTestId('haul-table');
    expect(within(table).getByText('On your carrier')).toBeTruthy();
    // What is in the ship is not shown or counted: the owner had the column
    // taken out.
    expect(within(table).queryByText('In your hold')).toBeNull();
    expect(within(table).getByText('Still to buy')).toBeTruthy();
    const changed = answer.builds[1].needs.goods[0];
    const cells = within(
      within(table).getByRole('row', { name: new RegExp(`^${changed.name}`) }),
    ).getAllByRole('cell');
    expect(cells.map((cell) => cell.textContent)).toEqual([
      `${changed.left.toLocaleString()} t`,
      `${(changed.carrier ?? 0).toLocaleString()} t`,
      `${changed.to_buy.toLocaleString()} t`,
    ]);
  });

  it('says of a first port not read for four weeks that its claim is over', async () => {
    const answer = oneRecentOneOld();
    answer.builds[1] = { ...answer.builds[1], claim_over: true };
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    await showSystemOf(answer.builds[1]);
    expect(screen.getByTestId('haul-stale')).toHaveTextContent(
      /^Not read for over four weeks: the port is finished, or its claim has run out\.$/u,
    );
  });

  // The first build was read yesterday, the second 40 days ago.
  function oneRecentOneOld(): HaulAnswer {
    const answer = answerFor(257);
    answer.builds[0] = { ...answer.builds[0], read_at: ago(1) };
    answer.builds[1] = { ...answer.builds[1], read_at: ago(40) };
    return answer;
  }

  it('asks once, and counts every build, when all were read lately', async () => {
    vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(api.getHaul).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.getHaul).mock.calls[0]).toEqual([]);
    expect(screen.getByTestId('haul-all')).toHaveTextContent('2 of 2 builds');
    expect(screen.queryByTestId('haul-stale')).toBeNull();
  });

  it('starts a build not read for a fortnight unticked, and says it may be finished', async () => {
    const answer = oneRecentOneOld();
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    // The page opens on the system docked at most recently: the recent build.
    const recent = await screen.findByTestId(
      `haul-count-${answer.builds[0].market_id}`,
    );
    expect(recent).toBeChecked();
    expect(screen.queryByTestId('haul-stale')).toBeNull();
    // The old one is in the other system: still counted out, and marked.
    await showSystemOf(answer.builds[1]);
    const old = screen.getByTestId(`haul-count-${answer.builds[1].market_id}`);
    expect(old).not.toBeChecked();
    expect(screen.getByTestId('haul-stale')).toHaveTextContent(
      'Not read for over 14 days: it may be finished.',
    );
    expect(screen.getAllByTestId('haul-stale')).toHaveLength(1);
    expect(screen.getByTestId('haul-all')).toHaveTextContent('1 of 2 builds');
    // The total was asked for again, adding up the recent build alone.
    await waitFor(() => expect(api.getHaul).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.getHaul).mock.calls[1][1]).toEqual([
      answer.builds[0].market_id,
    ]);
  });

  it('asks once at each look after that, and twice only when what counts has changed', async () => {
    const answer = oneRecentOneOld();
    const [recentId, oldId] = answer.builds.map((build) => build.market_id);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await screen.findByTestId(`haul-count-${recentId}`);
    await waitFor(() => expect(api.getHaul).toHaveBeenCalledTimes(2));
    const refresh = async (times: number) => {
      vi.mocked(api.getHaul).mockClear();
      await fireEvent.click(screen.getByTestId('haul-refresh'));
      await waitFor(() =>
        expect(screen.getByTestId('haul-refresh')).not.toBeDisabled(),
      );
      expect(api.getHaul).toHaveBeenCalledTimes(times);
      return vi.mocked(api.getHaul).mock.calls.map((call) => call[1]);
    };
    // The same builds as last time, so the total is right the first time.
    expect(await refresh(1)).toEqual([[recentId]]);
    // The old one has been docked at again: it counts now, so the total
    // that was asked for lacks it.
    const both = {
      ...answer,
      builds: answer.builds.map((build) => ({
        ...build,
        read_at: answer.builds[0].read_at,
      })),
    };
    vi.mocked(api.getHaul).mockResolvedValue(both);
    expect(await refresh(2)).toEqual([[recentId], [recentId, oldId]]);
    expect(screen.getByTestId('haul-all')).toHaveTextContent('2 of 2 builds');
    // All of them count: none need naming.
    expect(await refresh(1)).toEqual([undefined]);
    // One is finished and gone from the list.
    vi.mocked(api.getHaul).mockResolvedValue({
      ...both,
      builds: both.builds.slice(0, 1),
    });
    expect(await refresh(1)).toEqual([undefined]);
  });

  it('adds up again when a build is ticked or unticked, and keeps the choice', async () => {
    const answer = oneRecentOneOld();
    const [recentId, oldId] = answer.builds.map((build) => build.market_id);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await showSystemOf(answer.builds[1]);
    await fireEvent.click(await screen.findByTestId(`haul-count-${oldId}`));
    await waitFor(() =>
      expect(vi.mocked(api.getHaul).mock.calls.at(-1)?.[1]).toEqual([
        recentId,
        oldId,
      ]),
    );
    expect(screen.getByTestId('haul-all')).toHaveTextContent('2 of 2 builds');
    await showSystemOf(answer.builds[0]);
    await fireEvent.click(screen.getByTestId(`haul-count-${recentId}`));
    await waitFor(() =>
      expect(vi.mocked(api.getHaul).mock.calls.at(-1)?.[1]).toEqual([oldId]),
    );
    await waitFor(() =>
      expect(theAccount.has['account-one'].build).toEqual({
        [oldId]: 'on',
        [recentId]: 'off',
      }),
    );

    // Next visit: the member's own ticks win over how old a reading is, and
    // the page opens on the system looked at last (the recent build's).
    cleanup();
    vi.mocked(api.getHaul).mockClear();
    render(HaulBoard);
    expect(
      await screen.findByTestId(`haul-count-${recentId}`),
    ).not.toBeChecked();
    await showSystemOf(answer.builds[1]);
    expect(screen.getByTestId(`haul-count-${oldId}`)).toBeChecked();
    await waitFor(() => expect(api.getHaul).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.getHaul).mock.calls[1][1]).toEqual([oldId]);
  });

  it('counts what was ticked on another device, from the next look on', async () => {
    const answer = oneRecentOneOld();
    const [recentId, oldId] = answer.builds.map((build) => build.market_id);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    theAccount.has['account-one'] = { build: { [oldId]: 'on' } };
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    const lastAsked = () => vi.mocked(api.getHaul).mock.calls.at(-1)?.[1];
    // All of them: none need naming.
    expect(lastAsked()).toBeUndefined();
    expect(screen.getByTestId('haul-all')).toHaveTextContent('2 of 2 builds');
    // Unticked on the phone.
    theAccount.has['account-one'] = {
      build: { [oldId]: 'on', [recentId]: 'off' },
    };
    fakeChanges.say('marks');
    await waitFor(() =>
      expect(screen.getByTestId('haul-all')).toHaveTextContent('1 of 2 builds'),
    );
    await waitFor(() => expect(lastAsked()).toEqual([oldId]));
  });

  it('shows no other total while a slow account still has to say what is ticked', async () => {
    const answer = oneRecentOneOld();
    const [recentId, oldId] = answer.builds.map((build) => build.market_id);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    theAccount.has['account-one'] = {
      build: { [oldId]: 'on', [recentId]: 'off' },
    };
    theAccount.takes = 30;
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(vi.mocked(api.getHaul).mock.calls.map((call) => call[1])).toEqual([
      undefined,
      [oldId],
    ]);
  });

  it('adds up again when a build is ticked in another tab', async () => {
    const answer = oneRecentOneOld();
    const [recentId, oldId] = answer.builds.map((build) => build.market_id);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    const key = `${PERSISTENCE_KEYS.buildMarks}:account-one`;
    const kept = { build: { [recentId]: 'off', [oldId]: 'on' } };
    theAccount.has['account-one'] = structuredClone(kept) as never;
    localStorage.setItem(key, JSON.stringify({ kept, waiting: [] }));
    window.dispatchEvent(
      new StorageEvent('storage', { key, storageArea: localStorage }),
    );
    await waitFor(() =>
      expect(vi.mocked(api.getHaul).mock.calls.at(-1)?.[1]).toEqual([oldId]),
    );
  });

  it('keeps a tick while the account cannot be reached, and says so', async () => {
    const answer = oneRecentOneOld();
    const [recentId, oldId] = answer.builds.map((build) => build.market_id);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    theAccount.reachable = false;
    render(HaulBoard);
    await showSystemOf(answer.builds[1]);
    await fireEvent.click(await screen.findByTestId(`haul-count-${oldId}`));
    await waitFor(() =>
      expect(vi.mocked(api.getHaul).mock.calls.at(-1)?.[1]).toEqual([
        recentId,
        oldId,
      ]),
    );
    expect(await screen.findByTestId('marks-unreachable')).toHaveTextContent(
      'Your account cannot be reached. Your ticks are kept in this browser until it can.',
    );
    theAccount.reachable = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() =>
      expect(screen.queryByTestId('marks-unreachable')).toBeNull(),
    );
    expect(theAccount.has['account-one']).toEqual({ build: { [oldId]: 'on' } });
  });

  it('counts none when every build is unticked', async () => {
    const answer = answerFor(257);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    for (const build of answer.builds) {
      await showSystemOf(build);
      await fireEvent.click(
        await screen.findByTestId(`haul-count-${build.market_id}`),
      );
    }
    await waitFor(() =>
      expect(vi.mocked(api.getHaul).mock.calls.at(-1)?.[1]).toEqual([]),
    );
    expect(screen.getByTestId('haul-all')).toHaveTextContent('0 of 2 builds');
  });

  it('says no build is ticked when none is, not that nothing more is needed', async () => {
    const answer = answerFor(257);
    vi.mocked(api.getHaul).mockImplementation(async (_, counted) =>
      counted && counted.length === 0
        ? {
            ...answer,
            together: { goods: [], left_t: 0, to_buy_t: 0, trips: null },
          }
        : answer,
    );
    render(HaulBoard);
    for (const build of answer.builds) {
      await showSystemOf(build);
      await fireEvent.click(
        await screen.findByTestId(`haul-count-${build.market_id}`),
      );
    }
    const line = await screen.findByTestId('haul-nothing-to-add');
    expect(line).toHaveTextContent('No build is ticked');
    expect(line).not.toHaveTextContent('Nothing more is needed');
  });

  it('says it is adding up, not that nothing more is needed, while a first tick is being counted', async () => {
    const answer = answerFor(257);
    const nothing: HaulAnswer = {
      ...answer,
      together: { goods: [], left_t: 0, to_buy_t: 0, trips: null },
    };
    let finish: (counted: HaulAnswer) => void = () => {};
    let holdBack = false;
    vi.mocked(api.getHaul).mockImplementation((_, counted) => {
      if (counted && counted.length === 0) return Promise.resolve(nothing);
      if (holdBack && counted && counted.length > 0)
        return new Promise<HaulAnswer>((resolve) => {
          finish = resolve;
        });
      return Promise.resolve(answer);
    });
    render(HaulBoard);
    for (const build of answer.builds) {
      await showSystemOf(build);
      await fireEvent.click(
        await screen.findByTestId(`haul-count-${build.market_id}`),
      );
    }
    expect(await screen.findByTestId('haul-nothing-to-add')).toHaveTextContent(
      'No build is ticked',
    );
    // On a phone the list opens by itself then, and stays open as they tick.
    const list = screen.getByTestId('haul-list-open');
    expect(list).toHaveAttribute('aria-expanded', 'true');

    // Tick one again (the last one unticked is still the one on screen). The
    // site has not added it up yet: the table on screen is still the empty
    // one, and must not be read as "nothing is needed".
    holdBack = true;
    const last = answer.builds[answer.builds.length - 1];
    await fireEvent.click(
      await screen.findByTestId(`haul-count-${last.market_id}`),
    );
    const line = await screen.findByTestId('haul-nothing-to-add');
    expect(line).toHaveTextContent('Adding up');
    expect(line).not.toHaveTextContent('Nothing more is needed');
    expect(list).toHaveAttribute('aria-expanded', 'true');

    // Its answer comes, and the table is there.
    finish(answer);
    expect(await screen.findByTestId('haul-table')).toBeInTheDocument();
    expect(screen.queryByTestId('haul-nothing-to-add')).toBeNull();
  });

  it('does not leave Refresh stuck when a tick overtakes it', async () => {
    const answer = answerFor(257);
    let finishRefresh: (next: HaulAnswer) => void = () => {};
    let holdRefresh = false;
    vi.mocked(api.getHaul).mockImplementation((_, counted) => {
      // Refresh asks for everything; a tick asks for the builds it counts.
      if (holdRefresh && counted === undefined)
        return new Promise<HaulAnswer>((resolve) => {
          finishRefresh = resolve;
        });
      return Promise.resolve(answer);
    });
    render(HaulBoard);
    const build = answer.builds[answer.builds.length - 1];
    await showSystemOf(build);

    // Press Refresh and, before it answers, untick a build.
    holdRefresh = true;
    await fireEvent.click(screen.getByTestId('haul-refresh'));
    expect(screen.getByTestId('haul-refresh')).toHaveTextContent('Refreshing…');
    await fireEvent.click(
      await screen.findByTestId(`haul-count-${build.market_id}`),
    );

    // The tick's answer is the newest one. When it is in, nothing is waiting
    // any more, and Refresh can be pressed again.
    await waitFor(() =>
      expect(screen.getByTestId('haul-refresh').textContent?.trim()).toBe(
        'Refresh',
      ),
    );
    expect(screen.getByTestId('haul-refresh')).not.toBeDisabled();

    // The overtaken Refresh answers late: it is dropped, and does not go on to
    // ask again for the builds counted (which it would, were it still taken
    // for the newest question). A turn of the event loop lets it run to the end.
    const asked = vi.mocked(api.getHaul).mock.calls.length;
    finishRefresh(answer);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(vi.mocked(api.getHaul).mock.calls.length).toBe(asked);
    expect(screen.getByTestId('haul-refresh').textContent?.trim()).toBe(
      'Refresh',
    );
  });

  it('still says nothing more is needed when the builds counted need nothing', async () => {
    const answer = answerFor(257);
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      together: { goods: [], left_t: 0, to_buy_t: 0, trips: null },
    });
    render(HaulBoard);
    expect(await screen.findByTestId('haul-nothing-to-add')).toHaveTextContent(
      'Nothing more is needed.',
    );
  });

  // The two real lists, both in one system: one read lately, one a while ago.
  function oneSystemRecentAndOld(): HaulAnswer {
    const answer = oneRecentOneOld();
    answer.builds = answer.builds.map((build) => ({
      ...build,
      system_id64: '148100877195',
      system_name: 'Col 285 Sector BW-U c3-5',
    }));
    return answer;
  }

  it("copies a system's name in one press, from its heading and from a build's title, without ticking anything", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>();
    writeText.mockResolvedValue();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const answer = oneSystemRecentAndOld();
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    const box = (await screen.findByTestId(
      'haul-count-system-148100877195',
    )) as HTMLInputElement;
    await waitFor(() => expect(api.getHaul).toHaveBeenCalledTimes(2));
    const heading = box.closest('label') as HTMLElement;
    const copy = within(heading).getByTestId('copy-text');
    expect(copy).toHaveAccessibleName('Copy Col 285 Sector BW-U c3-5');
    await fireEvent.click(copy);
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('Col 285 Sector BW-U c3-5'),
    );
    // The box the heading belongs to is as it was, and the site is not asked.
    expect(box.checked).toBe(false);
    expect(box.indeterminate).toBe(true);
    expect(api.getHaul).toHaveBeenCalledTimes(2);
    // The title is the one build that is ticked, and copies its system.
    const one = document.getElementById('haul-needs-heading') as HTMLElement;
    expect(one).toHaveTextContent('Col 285 Sector BW-U c3-5');
    writeText.mockClear();
    await fireEvent.click(within(one).getByTestId('copy-text'));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('Col 285 Sector BW-U c3-5'),
    );
  });

  it('names the one build that is ticked at the top, and says "Ticked builds" of more than one', async () => {
    const answer = oneSystemRecentAndOld();
    answer.builds[0].site_name = 'Judson Depot';
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    const heading = await screen.findByRole('heading', {
      name: /^Judson Depot, Col 285 Sector BW-U c3-5/u,
      level: 2,
    });
    // As the list has it: the game's own share, and when it was read.
    const share = percentDone(answer.builds[0].progress);
    const now = within(screen.getByTestId('haul-now'));
    expect(now.getByText(`${share}%`)).toBeInTheDocument();
    expect(screen.getByTestId('haul-about')).toHaveTextContent(/^As of /u);
    expect(
      screen.getByRole('heading', { name: 'Goods for Judson Depot' }),
    ).toBeInTheDocument();
    // Both ticked: the title is no one build's, and has no system to copy.
    await fireEvent.click(
      screen.getByTestId(`haul-count-${answer.builds[1].market_id}`),
    );
    await waitFor(() => expect(heading).toHaveTextContent('Ticked builds'));
    expect(within(heading).queryByTestId('copy-text')).toBeNull();
    expect(screen.getByTestId('haul-about')).toHaveTextContent(
      '2 builds together',
    );
  });

  it('says that one trip finishes the build, in place of the trips, and Where to buy is no longer the main key', async () => {
    const answer = oneSystemRecentAndOld();
    const [build] = answer.builds;
    const [good] = build.needs.goods;
    const carrier_id = '3700000011';
    const load = (tonnes: number): HaulTable =>
      tableOf(
        [
          {
            ...good,
            left: 250,
            carrier: tonnes,
            to_buy: 250 - tonnes,
            by_carrier: { [carrier_id]: tonnes },
          },
        ],
        257,
      );
    // The carrier has room for what is to buy as well: a ship's last trip is
    // said before a carrier's load, and Where to buy stays the main key.
    answer.carriers = [
      {
        carrier_id,
        commander_name: 'Test Commander',
        counted_t: 250,
        capacity_t: 25_000,
      },
    ];
    answer.carrier_counted_t = 250;
    build.needs = answer.together = load(250);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    const { unmount } = render(HaulBoard);
    expect(await screen.findByTestId('haul-next')).toHaveTextContent(
      /^One trip finishes it\. All of it is on your carrier\.$/u,
    );
    expect(screen.queryByTestId('haul-trips')).toBeNull();
    expect(screen.getByTestId('haul-where-open')).toBeDisabled();
    expect(screen.getByTestId('haul-where-open')).not.toHaveClass('main');
    unmount();

    // With some of it still to buy, that is the main key.
    build.needs = answer.together = load(200);
    render(HaulBoard);
    expect(await screen.findByTestId('haul-next')).toHaveTextContent(
      `One trip finishes it. 50 t of ${good.name} is still to buy. The rest is on your carrier.`,
    );
    expect(screen.getByTestId('haul-where-open')).toHaveClass('main');
  });

  it('says that one load of a carrier finishes the build, and Fill a carrier is then the main key', async () => {
    const answer = oneSystemRecentAndOld();
    const [build] = answer.builds;
    const toBuy = build.needs.to_buy_t;
    const carrier = (capacity_t: number) => [
      {
        carrier_id: '3700000011',
        commander_name: 'Test Commander',
        counted_t: 0,
        capacity_t,
      },
    ];
    // As the site answers with that one build ticked.
    answer.together = build.needs;
    // Room for all that is to buy, to the tonne.
    answer.carriers = carrier(toBuy);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    const { unmount } = render(HaulBoard);
    expect(await screen.findByTestId('haul-next')).toHaveTextContent(
      `One load of your carrier finishes it. ${build.needs.goods.length} goods, ${toBuy.toLocaleString()} t, are still to buy. It has ${toBuy.toLocaleString()} t free.`,
    );
    // The ship's trips from the carrier to the site are still counted.
    expect(screen.getByTestId('haul-trips')).toHaveTextContent(
      /^Trips left: \d+ \(hold 257 t\)$/u,
    );
    expect(screen.getByTestId('haul-fit-open')).toHaveClass('main');
    expect(screen.getByTestId('haul-where-open')).not.toHaveClass('main');
    expect(screen.getByTestId('haul-where-open')).toBeEnabled();
    unmount();

    // A tonne short: nothing is promised, and Where to buy leads as before.
    answer.carriers = carrier(toBuy - 1);
    render(HaulBoard);
    await screen.findByTestId('haul-trips');
    expect(screen.queryByTestId('haul-next')).toBeNull();
    expect(screen.getByTestId('haul-fit-open')).not.toHaveClass('main');
    expect(screen.getByTestId('haul-where-open')).toHaveClass('main');
  });

  it('counts the trips, and promises none, while more than one is left', async () => {
    vi.mocked(api.getHaul).mockResolvedValue(oneSystemRecentAndOld());
    render(HaulBoard);
    expect(await screen.findByTestId('haul-trips')).toHaveTextContent(
      /^Trips left: \d+ \(hold 257 t\)$/u,
    );
    expect(screen.queryByTestId('haul-next')).toBeNull();
  });

  it('puts the builds of one system under a heading that counts them all at once', async () => {
    const answer = oneSystemRecentAndOld();
    const [recentId, oldId] = answer.builds.map((build) => build.market_id);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    const heading = (await screen.findByTestId(
      'haul-count-system-148100877195',
    )) as HTMLInputElement;
    expect(heading.closest('li')).toHaveTextContent('Col 285 Sector BW-U c3-5');
    expect(heading.closest('li')).toHaveTextContent('1 of 2 builds ticked');
    // One counted, one not: neither all nor none.
    expect(heading.checked).toBe(false);
    expect(heading.indeterminate).toBe(true);
    await waitFor(() => expect(api.getHaul).toHaveBeenCalledTimes(2));

    // Pressing it counts them all, in one new sum.
    await fireEvent.click(heading);
    await waitFor(() =>
      expect(vi.mocked(api.getHaul).mock.calls.at(-1)?.[1]).toEqual([
        recentId,
        oldId,
      ]),
    );
    expect(api.getHaul).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('haul-all')).toHaveTextContent('2 of 2 builds');
    expect(heading.checked).toBe(true);
    expect(heading.indeterminate).toBe(false);
    expect(screen.getByTestId(`haul-count-${oldId}`)).toBeChecked();

    // Pressing it again counts none of them.
    await fireEvent.click(heading);
    await waitFor(() =>
      expect(vi.mocked(api.getHaul).mock.calls.at(-1)?.[1]).toEqual([]),
    );
    expect(api.getHaul).toHaveBeenCalledTimes(4);
    expect(screen.getByTestId('haul-all')).toHaveTextContent('0 of 2 builds');
    expect(heading.checked).toBe(false);
    expect(heading.indeterminate).toBe(false);
    await waitFor(() =>
      expect(theAccount.has['account-one'].build).toEqual({
        [recentId]: 'off',
        [oldId]: 'off',
      }),
    );
  });

  it('follows the ticks of single builds, and shows one system at a time', async () => {
    const answer = oneSystemRecentAndOld();
    const [recentId, oldId] = answer.builds.map((build) => build.market_id);
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    const heading = (await screen.findByTestId(
      'haul-count-system-148100877195',
    )) as HTMLInputElement;
    await fireEvent.click(screen.getByTestId(`haul-count-${oldId}`));
    await waitFor(() => expect(heading.checked).toBe(true));
    expect(heading.indeterminate).toBe(false);
    await fireEvent.click(screen.getByTestId(`haul-count-${recentId}`));
    await fireEvent.click(screen.getByTestId(`haul-count-${oldId}`));
    await waitFor(() => expect(heading.checked).toBe(false));
    cleanup();
    // One system alone needs no drop-down.
    expect(screen.queryByTestId('haul-system-select')).toBeNull();
    cleanup();
    localStorage.clear();
    theAccount.clear();
    // Two systems, one build each: a drop-down chooses which is shown, and
    // only that system's box is on the page.
    const two = oneRecentOneOld();
    vi.mocked(api.getHaul).mockResolvedValue(two);
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    const select = screen.getByTestId(
      'haul-system-select',
    ) as HTMLSelectElement;
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['System not known yet (1 ticked)', 'Col 285 Sector BW-U c3-5']);
    // It opens on the system docked at most recently.
    expect(select.value).toBe(`site-${two.builds[0].market_id}`);
    expect(screen.getAllByTestId(/^haul-system-(?!select)/)).toHaveLength(1);
    expect(screen.getAllByTestId(/^haul-count-system-/)).toHaveLength(1);
    expect(
      screen.queryByTestId(`haul-build-${two.builds[1].market_id}`),
    ).toBeNull();
    await showSystemOf(two.builds[1]);
    expect(screen.getAllByTestId(/^haul-system-(?!select)/)).toHaveLength(1);
    expect(
      screen.getByTestId(`haul-build-${two.builds[1].market_id}`),
    ).toBeTruthy();
    expect(
      screen.queryByTestId(`haul-build-${two.builds[0].market_id}`),
    ).toBeNull();
    // The choice is kept for next time.
    expect(localStorage.getItem('edfinder.haul.system')).toBe(
      'Col 285 Sector BW-U c3-5',
    );
  });

  it('opens on the system looked at last time, and on the newest when that one is gone', async () => {
    const answer = oneRecentOneOld();
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    localStorage.setItem('edfinder.haul.system', 'Col 285 Sector BW-U c3-5');
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(
      (screen.getByTestId('haul-system-select') as HTMLSelectElement).value,
    ).toBe('Col 285 Sector BW-U c3-5');
    cleanup();
    localStorage.setItem('edfinder.haul.system', 'A system no longer here');
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(
      (screen.getByTestId('haul-system-select') as HTMLSelectElement).value,
    ).toBe(`site-${answer.builds[0].market_id}`);
  });

  // Two systems the game has named, so each has a number and a plan.
  function twoKnownSystems(): HaulAnswer {
    const answer = oneRecentOneOld();
    answer.builds[0] = {
      ...answer.builds[0],
      system_id64: '10477373803',
      system_name: 'Sol',
    };
    answer.builds[1] = {
      ...answer.builds[1],
      system_id64: '148100877195',
      system_name: 'Col 285 Sector BW-U c3-5',
    };
    return answer;
  }

  it('opens on the system named in the address, before the one looked at last time, and says so when it has no builds', async () => {
    vi.mocked(api.getHaul).mockResolvedValue(twoKnownSystems());
    localStorage.setItem('edfinder.haul.system', '10477373803');
    render(HaulBoard, { system: '148100877195' });
    // Its only build was not read for a fortnight: it is not ticked.
    expect(await screen.findByTestId('haul-nothing-to-add')).toHaveTextContent(
      'No build in Col 285 Sector BW-U c3-5 is ticked. Tick the ones to add up in the list.',
    );
    expect(
      (screen.getByTestId('haul-system-select') as HTMLSelectElement).value,
    ).toBe('148100877195');
    cleanup();
    // A system the address names that has no builds is not taken for another
    // one, nor for the one looked at last time.
    localStorage.setItem('edfinder.haul.system', '148100877195');
    render(HaulBoard, { system: '999' });
    await screen.findByTestId('haul-none-here');
    expect(
      (screen.getByTestId('haul-system-select') as HTMLSelectElement).value,
    ).toBe('999');
  });

  describe('with two commanders on one account', () => {
    const [ONE, TWO] = ['F1000011', 'F1000013'];
    const SOL = '10477373803';
    const COL = '148100877195';
    /** Sol is One's, the other is Two's, or not known. Both were read just now, so both count. */
    function theirs(second: string | null = TWO): HaulAnswer {
      const answer = twoKnownSystems();
      answer.builds = answer.builds.map((build, index) => ({
        ...build,
        read_at: ago((index + 1) / 24),
        journal_fid: index === 0 ? ONE : second,
      }));
      return {
        ...answer,
        claims_known: true,
        my_commanders: [
          { journal_fid: ONE, commander_name: 'Test One' },
          { journal_fid: TWO, commander_name: 'Test Two' },
        ],
      };
    }
    const pick = (name: string) =>
      fireEvent.click(
        within(
          screen.getByRole('group', { name: 'Whose systems to show' }),
        ).getByRole('button', { name }),
      );
    const systems = () =>
      screen
        .queryAllByTestId(/^haul-system-\d/)
        .map((one) => one.dataset.testid!.slice('haul-system-'.length));

    it('lists one commander’s builds and never changes what is counted, and says so', async () => {
      const answer = theirs();
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      expect(screen.getByTestId('haul-whose')).toHaveTextContent('Test One');
      const [total, all] = ['haul-left-total', 'haul-all'].map(
        (id) => screen.getByTestId(id).textContent,
      );
      expect(screen.queryByTestId('haul-counted-elsewhere')).toBeNull();

      await pick('Test Two');
      expect(systems()).toEqual([COL]);
      expect(screen.getByTestId('haul-whose')).toHaveTextContent('Test Two');
      // Only one system is left to choose from.
      expect(screen.queryByTestId('haul-system-select')).toBeNull();
      // The figures, the count and what is to buy are of both, as they were.
      expect(screen.getByTestId('haul-left-total').textContent).toBe(total);
      expect(screen.getByTestId('haul-all').textContent).toBe(all);
      expect(api.getHaul).toHaveBeenCalledTimes(1);
      const elsewhere = screen.getByTestId('haul-counted-elsewhere');
      expect(elsewhere).toHaveTextContent(
        '1 ticked build is not in this list.',
      );
      // Where to buy is asked for both builds, listed or not.
      await fireEvent.click(screen.getByTestId('haul-where-open'));
      await waitFor(() =>
        expect(api.getHaulSellersTogether).toHaveBeenCalledTimes(1),
      );
      expect(
        vi.mocked(api.getHaulSellersTogether).mock.calls.at(-1)?.[0],
      ).toEqual(answer.builds.map((build) => build.market_id));

      await fireEvent.click(
        within(elsewhere).getByRole('button', { name: 'Show all' }),
      );
      expect(screen.queryByTestId('haul-counted-elsewhere')).toBeNull();
      expect(screen.getByTestId('haul-system-select')).toBeVisible();
      expect(localStorage.getItem('ed-finder:commander-shown:v1')).toBe('all');
    });

    it('opens the system the address names, whoever’s it is, and moves on when another commander is picked', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(theirs());
      commanderShown.set(ONE);
      render(HaulBoard, { system: COL });
      await screen.findByTestId('haul-table');
      expect(systems()).toEqual([COL]);
      expect(screen.getByTestId('haul-whose')).toHaveTextContent('Test Two');
      await pick('All');
      expect(systems()).toEqual([COL]);
      await pick('Test One');
      expect(systems()).toEqual([SOL]);
      expect(localStorage.getItem('edfinder.haul.system')).toBe(SOL);
    });

    it('says when a commander has none, and when it is not known whose one is', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(theirs(null));
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      expect(screen.queryByTestId('haul-whose-not-known')).toBeNull();
      await pick('Test Two');
      expect(systems()).toEqual([]);
      expect(screen.getByTestId('haul-none-picked')).toHaveTextContent(
        "No build here is Test Two's.",
      );
      expect(screen.getByTestId('haul-whose-not-known')).toHaveTextContent(
        '1 system is only under All',
      );
      expect(screen.getByTestId('haul-counted-elsewhere')).toHaveTextContent(
        '2 ticked builds are not in this list.',
      );
    });

    it('says a commander only docked there while no claim is known', async () => {
      vi.mocked(api.getHaul).mockResolvedValue({
        ...theirs(),
        claims_known: false,
      });
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      expect(screen.getByTestId('haul-whose')).toHaveTextContent(
        'Test One docked here',
      );
      expect(screen.getByTestId('haul-claims-unknown')).toBeVisible();
    });

    it('has no switch with one commander, whatever was picked before', async () => {
      const answer = theirs();
      answer.my_commanders = answer.my_commanders!.slice(0, 1);
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      commanderShown.set(TWO);
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      expect(screen.queryByTestId('commander-switch')).toBeNull();
      expect(screen.queryByTestId('haul-whose')).toBeNull();
      expect(systems()).toEqual([SOL]);
      expect(screen.getByTestId('haul-system-select')).toBeVisible();
    });
  });

  it('links to the plan of the system being shown, when the game has named the system', async () => {
    const answer = twoKnownSystems();
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(screen.getByTestId('haul-open-plan')).toHaveAttribute(
      'href',
      '/build/plan?system=10477373803',
    );
    await showSystemOf(answer.builds[1]);
    expect(screen.getByTestId('haul-open-plan')).toHaveAttribute(
      'href',
      '/build/plan?system=148100877195',
    );
    cleanup();
    localStorage.clear();
    theAccount.clear();
    // A site whose system the game has not named has no number, so no plan.
    vi.mocked(api.getHaul).mockResolvedValue(oneRecentOneOld());
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(screen.queryByTestId('haul-open-plan')).toBeNull();
  });

  it('goes back to all builds when another system is chosen', async () => {
    const answer = oneRecentOneOld();
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await fireEvent.click(
      await screen.findByTestId(`haul-build-${answer.builds[0].market_id}`),
    );
    await fireEvent.click(await screen.findByTestId('haul-where-open'));
    expect(await screen.findByTestId('haul-where')).toBeTruthy();
    expect(screen.getByTestId('haul-all')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    // Another system's builds are not the build being looked at.
    await showSystemOf(answer.builds[1]);
    expect(screen.getByTestId('haul-all')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('haul-where-panel')).not.toBeVisible();
    expect(screen.getByTestId('haul-where-open')).toHaveAccessibleName(
      'Where to buy for the ticked builds',
    );
  });

  it('says in the system drop-down how many builds each system has in the total, as they are ticked', async () => {
    localStorage.clear();
    theAccount.clear();
    // The first build was read lately, so it counts; the second is old.
    const two = oneRecentOneOld();
    vi.mocked(api.getHaul).mockResolvedValue(two);
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    const names = () =>
      within(screen.getByTestId('haul-system-select'))
        .getAllByRole('option')
        .map((option) => option.textContent);
    expect(names()).toEqual([
      'System not known yet (1 ticked)',
      'Col 285 Sector BW-U c3-5',
    ]);
    // Tick the old one, in the other system: its system says so too.
    await showSystemOf(two.builds[1]);
    await fireEvent.click(
      screen.getByTestId(`haul-count-${two.builds[1].market_id}`),
    );
    await waitFor(() =>
      expect(names()).toEqual([
        'System not known yet (1 ticked)',
        'Col 285 Sector BW-U c3-5 (1 ticked)',
      ]),
    );
    // Untick the first: its system loses the note.
    await showSystemOf(two.builds[0]);
    await fireEvent.click(
      screen.getByTestId(`haul-count-${two.builds[0].market_id}`),
    );
    await waitFor(() =>
      expect(names()).toEqual([
        'System not known yet',
        'Col 285 Sector BW-U c3-5 (1 ticked)',
      ]),
    );
  });

  // Builds in systems the member has not claimed are left out by the site
  // itself, so the page lists what it is sent and has nothing to hide.
  it('lists every build it is sent, with no box for builds in other systems', async () => {
    const answer = answerFor(257);
    answer.claims_known = true;
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(
      within(screen.getByTestId('haul-system-select')).getAllByRole('option'),
    ).toHaveLength(2);
    expect(screen.getByTestId('haul-all')).toHaveTextContent('2 of 2 builds');
    expect(screen.queryByTestId('haul-others')).toBeNull();
    expect(screen.queryByTestId('haul-show-others')).toBeNull();
    expect(screen.queryByText(/not claimed/)).toBeNull();
    expect(screen.queryByTestId('haul-claims-unknown')).toBeNull();
  });

  it('says none of the member’s systems has a build when the site knows their claims and sends none', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({
      hold_size_t: null,
      hold_size_at: null,
      carrier_at: null,
      builds: [],
      together: { goods: [], left_t: 0, to_buy_t: 0, trips: null },
      claims_known: true,
    });
    render(HaulBoard);
    const empty = await screen.findByTestId('haul-empty');
    expect(empty).toHaveTextContent('No builds in your systems');
    expect(screen.getByTestId('haul-empty-claimed')).toHaveTextContent(
      "Sites in other commanders' systems are not.",
    );
    expect(empty).not.toHaveTextContent('No builds yet');
  });

  it('lists every site and says what to do while no claim is known', async () => {
    const answer = answerFor(257);
    answer.claims_known = false;
    vi.mocked(api.getHaul).mockResolvedValue(answer);
    render(HaulBoard);
    expect(await screen.findByTestId('haul-claims-unknown')).toHaveTextContent(
      "This list may include other commanders' sites. To fix it, press Send past journals in the plugin once.",
    );
    // Every site is listed: both systems are in the drop-down.
    expect(
      within(screen.getByTestId('haul-system-select')).getAllByRole('option'),
    ).toHaveLength(2);
  });

  it('says how much of the carrier Haul has, when it is less than the total', async () => {
    const answer = answerFor(257);
    // Once goods are counted, every good has a figure.
    const together = {
      ...answer.together,
      goods: answer.together.goods.map((good) => ({ ...good, carrier: 0 })),
    };
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      carrier_total_t: 18_777,
      carrier_total_at: ago(1 / 24),
      carrier_counted_t: 1_803,
      together,
    });
    render(HaulBoard);
    const note = await screen.findByTestId('haul-carrier-note');
    expect(note).toHaveTextContent('Your carrier holds 18,777 t in all');
    expect(note).toHaveTextContent(
      'Haul only knows about 1,803 t of it, so "Still to buy" may be too high.',
    );
    cleanup();

    // Status seen, but no list of goods (the game's or typed): nothing is
    // taken off, and the page says how to get one.
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      carrier_total_t: 18_777,
      carrier_total_at: ago(1 / 24),
      carrier_counted_t: null,
    });
    render(HaulBoard);
    const unknown = await screen.findByTestId('haul-carrier-note');
    expect(unknown).toHaveTextContent(
      'Haul does not know which goods, so none are taken off. Set up your carrier',
    );
    cleanup();

    // More counted than the game's total: one of the two is out of date, said aloud.
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      carrier_total_t: 1_803,
      carrier_total_at: ago(1 / 24),
      carrier_counted_t: 25_872,
      together,
    });
    render(HaulBoard);
    expect(await screen.findByTestId('haul-carrier-note')).toHaveTextContent(
      'Haul counts 25,872 t on it, which is more, so one of the two is out of date.',
    );
    cleanup();

    // The same figures, but the list was taken after the total was seen: the
    // total is the older one, so the page does not call anything out of date.
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      carrier_total_t: 1_803,
      carrier_total_at: ago(1),
      carrier_at: ago(1 / 24),
      carrier_counted_t: 25_872,
      together,
    });
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(screen.queryByTestId('haul-carrier-note')).toBeNull();
    cleanup();

    // Everything accounted for: no note.
    vi.mocked(api.getHaul).mockResolvedValue({
      ...answer,
      carrier_total_t: 1_803,
      carrier_counted_t: 1_803,
      together,
    });
    render(HaulBoard);
    await screen.findByTestId('haul-table');
    expect(screen.queryByTestId('haul-carrier-note')).toBeNull();
  });

  describe('goods that are finished', () => {
    const delivered = (symbol: string, name: string): HaulGood => ({
      symbol,
      name,
      required: 100,
      provided: 100,
      left: 0,
      carrier: null,
      to_buy: 0,
    });

    it('puts what is to buy first, most first, and what the carrier holds in one line that opens', async () => {
      const base = answerFor(257);
      const [first, second, ...rest] = base.together.goods;
      const goods: HaulGood[] = [
        { ...first, carrier: first.left, to_buy: 0 },
        // Most of it is aboard: there is less of it to buy than of any other.
        { ...second, carrier: second.left - 1, to_buy: 1 },
        ...rest.map((good) => ({ ...good, carrier: 0 })),
      ];
      vi.mocked(api.getHaul).mockResolvedValue({
        ...base,
        together: { ...base.together, goods },
      });
      render(HaulBoard);
      const table = await screen.findByTestId('haul-table');
      // Without the heading and the total: the goods, then the line for the rest.
      const names = () =>
        within(table)
          .getAllByRole('row')
          .slice(1, -1)
          .map((row) => row.querySelector('.haul-good-name')?.textContent);
      const buying = [...rest.map((good) => good.name), second.name];
      expect(names()).toEqual([...buying, undefined]);
      const line = screen.getByTestId('haul-held');
      expect(line).toHaveTextContent(
        new RegExp(
          `^1 good, ${first.left.toLocaleString('en-GB')} t: on your carrier$`,
          'u',
        ),
      );
      expect(line).toHaveAttribute('aria-expanded', 'false');
      await fireEvent.click(line);
      expect(line).toHaveAttribute('aria-expanded', 'true');
      expect(names()).toEqual([...buying, undefined, first.name]);
    });

    it('has the goods on the carrier open when nothing is left to buy', async () => {
      const base = answerFor(257);
      const goods = base.together.goods.map((good) => ({
        ...good,
        carrier: good.left,
        to_buy: 0,
      }));
      vi.mocked(api.getHaul).mockResolvedValue({
        ...base,
        together: { ...base.together, goods, to_buy_t: 0 },
      });
      render(HaulBoard);
      const line = await screen.findByTestId('haul-held');
      expect(line).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByText(goods[0].name ?? '')).toBeInTheDocument();
      await fireEvent.click(line);
      expect(line).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText(goods[0].name ?? '')).toBeNull();
    });

    it('says of nothing that a carrier holds it before one is known', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      expect(screen.queryByTestId('haul-held')).toBeNull();
    });

    it('keeps delivered goods in one line that opens, struck through, and out of the totals', async () => {
      const base = answerFor(257);
      vi.mocked(api.getHaul).mockResolvedValue({
        ...base,
        together: {
          ...base.together,
          delivered: [
            delivered('steel', 'Steel'),
            delivered('copper', 'Copper'),
          ],
        },
      });
      render(HaulBoard);
      const table = await screen.findByTestId('haul-table');
      expect(within(table).queryByTestId('haul-delivered-row')).toBeNull();
      const line = screen.getByTestId('haul-delivered');
      expect(line).toHaveTextContent(/^2 goods delivered$/u);
      await fireEvent.click(line);
      const rows = within(table).getAllByTestId('haul-delivered-row');
      expect(rows).toHaveLength(2);
      for (const row of rows) expect(row).toHaveClass('haul-row-delivered');
      expect(rows[0]).toHaveTextContent('Steel');
      // The rows come after every good still needed.
      const all = within(table).getAllByRole('row');
      expect(all.indexOf(rows[0])).toBeGreaterThan(base.together.goods.length);
      expect(screen.getByTestId('haul-left-total')).toHaveTextContent(
        `${base.together.left_t.toLocaleString()} t`,
      );
    });

    it('shows no delivered rows when the answer has none', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      expect(screen.queryByTestId('haul-delivered')).toBeNull();
    });
  });

  describe('a load that was brought while the page is open', () => {
    const at = (minutes: number) =>
      new Date(Date.now() - minutes * 60_000).toISOString();

    it('says what the newer list has more of, at the top and at the good', async () => {
      const before = answerFor(257);
      const [build] = before.builds;
      build.read_at = at(30);
      vi.mocked(api.getHaul).mockResolvedValue(before);
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      // The first look has nothing to compare with.
      expect(screen.queryByTestId('haul-brought')).toBeNull();

      const [good, ...rest] = build.needs.goods;
      const brought = {
        ...good,
        provided: good.provided + 257,
        left: good.left - 257,
      };
      const together = before.together.goods.map((one) =>
        one.symbol === good.symbol
          ? {
              ...one,
              provided: one.provided + 257,
              left: one.left - 257,
              to_buy: one.to_buy - 257,
            }
          : one,
      );
      vi.mocked(api.getHaul).mockResolvedValue({
        ...before,
        builds: [
          {
            ...build,
            read_at: at(2),
            needs: { ...build.needs, goods: [brought, ...rest] },
          },
          before.builds[1],
        ],
        together: { ...before.together, goods: together },
      });
      await fireEvent.click(screen.getByTestId('haul-refresh'));
      const said = await screen.findByTestId('haul-brought');
      expect(said).toHaveTextContent(
        new RegExp(`^257 t brought, \\d\\d:\\d\\d: ${good.name} 257 t$`, 'u'),
      );
      const row = screen.getByTestId('haul-row-brought');
      expect(row).toHaveTextContent(/^257 t brought, \d\d:\d\d$/u);
      expect(row.closest('tr')).toHaveTextContent(good.name ?? '');
      // The other build has had nothing.
      await fireEvent.click(
        screen.getByTestId(`haul-build-${build.market_id}`),
      );
      expect(screen.getByTestId('haul-brought')).toBeInTheDocument();
      await showSystemOf(before.builds[1]);
      await fireEvent.click(
        screen.getByTestId(`haul-build-${before.builds[1].market_id}`),
      );
      expect(screen.queryByTestId('haul-brought')).toBeNull();
    });

    it('says a load once when the list from before comes in between', async () => {
      const before = answerFor(257);
      const [build] = before.builds;
      const [good, ...rest] = build.needs.goods;
      const list = (minutes: number, more: number) => ({
        ...before,
        builds: [
          {
            ...build,
            read_at: at(minutes),
            needs: {
              ...build.needs,
              goods: [
                {
                  ...good,
                  provided: good.provided + more,
                  left: good.left - more,
                },
                ...rest,
              ],
            },
          },
          before.builds[1],
        ],
      });
      vi.mocked(api.getHaul).mockResolvedValue(list(30, 0));
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      // The load; then another commander's game with the list from before; then
      // the right list again; then one tonne more.
      const said = (tonnes: number) =>
        new RegExp(
          `^${tonnes} t brought, \\d\\d:\\d\\d: ${good.name} ${tonnes} t$`,
          'u',
        );
      for (const [minutes, more, tonnes] of [
        [3, 257, 257],
        [2.9, 0, 257],
        [2.8, 257, 257],
        [2.7, 258, 258],
      ]) {
        const asked = vi.mocked(api.getHaul).mock.calls.length;
        vi.mocked(api.getHaul).mockResolvedValue(list(minutes, more));
        await fireEvent.click(screen.getByTestId('haul-refresh'));
        await waitFor(() =>
          expect(vi.mocked(api.getHaul).mock.calls.length).toBeGreaterThan(
            asked,
          ),
        );
        await waitFor(() =>
          expect(screen.getByTestId('haul-brought')).toHaveTextContent(
            said(tonnes),
          ),
        );
      }
    });
  });

  describe('knowing what the plugin has sent', () => {
    afterEach(() => vi.useRealTimers());

    it('says when the plugin last reached the site', async () => {
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answerFor(257),
        plugin_seen_at: new Date(Date.now() - 12 * 60_000).toISOString(),
      });
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      const line = screen.getByTestId('haul-plugin-line');
      expect(line).toHaveTextContent('Plugin: 12 minutes ago');
      expect(line).not.toHaveClass('haul-plugin-quiet');
    });

    it('turns amber, and does not blame the member, when it has gone quiet', async () => {
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answerFor(257),
        plugin_seen_at: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
      });
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      const line = screen.getByTestId('haul-plugin-line');
      expect(line).toHaveTextContent(
        'Plugin: last heard 3 hours ago. Playing? Start EDMC.',
      );
      expect(line).toHaveClass('haul-plugin-quiet');
    });

    it('sends a member with no key to Account, and does not ask about an EDMC they do not have', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      const line = screen.getByTestId('haul-plugin-line');
      await waitFor(() =>
        expect(line).toHaveTextContent(
          /^Plugin: no key on this account\. Get the plugin and make a key on Account$/u,
        ),
      );
      expect(line).not.toHaveClass('haul-plugin-quiet');
      expect(screen.getByTestId('haul-get-plugin')).toHaveAttribute(
        'href',
        '/account',
      );
    });

    it('leads to the guide where that stands on the page, and not to Account', async () => {
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answerFor(257),
        builds: [],
        together: { goods: [], left_t: 0, to_buy_t: 0 },
      });
      render(HaulBoard);
      expect(await screen.findByTestId('haul-empty')).toHaveTextContent(
        'Set it up below',
      );
      const below = await screen.findByTestId('haul-set-up-below');
      expect(screen.getByTestId('haul-plugin-line')).toHaveTextContent(
        /^Plugin: no key on this account\. Set it up below$/u,
      );
      expect(screen.queryByTestId('haul-get-plugin')).toBeNull();
      // It goes to the plugin's own heading, with the download and the key.
      const [, id] = below.getAttribute('href')!.split('#');
      expect(document.getElementById(id)).toHaveTextContent('The EDMC plugin');
    });

    it('asks whether EDMC is running where a key was made and never used', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
      vi.mocked(api.getPluginKeys).mockResolvedValue([
        {
          plugin_key_id: '00000000-0000-4000-8000-000000000001',
          label: 'gaming PC',
          created_at: '2026-11-28T09:30:00Z',
          last_used_at: null,
          revoked_at: null,
        },
      ]);
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      const line = screen.getByTestId('haul-plugin-line');
      await waitFor(() =>
        expect(line).toHaveTextContent(
          /^Plugin: no key of yours has been used yet\. Playing\? Start EDMC\.$/u,
        ),
      );
      expect(line).toHaveClass('haul-plugin-quiet');
      expect(screen.queryByTestId('haul-get-plugin')).toBeNull();
    });

    it('goes along with a delivery within a beat, without a spinner, and asks little while nothing changes', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      const asked = () => vi.mocked(api.getHaul).mock.calls.length;
      const before = asked();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(asked()).toBe(before);
      fakeChanges.tell('haul');
      await vi.advanceTimersByTimeAsync(16_000);
      expect(asked()).toBe(before + 1);
      // What is on screen stays while it asks.
      expect(screen.getByTestId('haul-table')).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(asked()).toBeLessThanOrEqual(before + 5);
    });

    it('keeps what is on screen, and says nothing, when a quiet check fails', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(api.getHaul).mockResolvedValueOnce(answerFor(257));
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      vi.mocked(api.getHaul).mockRejectedValue(new Error('network down'));
      const asked = vi.mocked(api.getHaul).mock.calls.length;
      fakeChanges.tell('haul');
      await vi.advanceTimersByTimeAsync(31_000);
      expect(vi.mocked(api.getHaul).mock.calls.length).toBe(asked + 1);
      expect(screen.getByTestId('haul-table')).toBeInTheDocument();
      expect(screen.queryByTestId('haul-problem')).toBeNull();
    });

    it('does not ask again while the member is typing in a box', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      const box = document.createElement('input');
      document.body.appendChild(box);
      box.focus();
      const asked = vi.mocked(api.getHaul).mock.calls.length;
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      fakeChanges.tell('haul');
      await vi.advanceTimersByTimeAsync(65_000);
      expect(vi.mocked(api.getHaul).mock.calls.length).toBe(asked);
      box.remove();
    });

    it('goes on asking when they have left the cursor in a box and gone back to the game, and what is typed stays', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answerFor(257),
        carrier_total_t: 0,
        carrier_total_at: ago(1),
      });
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      await fireEvent.click(screen.getByTestId('haul-carrier-open'));
      const box = within(
        screen.getByTestId('haul-carrier-type'),
      ).getAllByRole<HTMLInputElement>('textbox')[0];
      box.focus();
      await fireEvent.input(box, { target: { value: '123' } });
      const asked = vi.mocked(api.getHaul).mock.calls.length;
      const window = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      fakeChanges.tell('haul');
      await vi.advanceTimersByTimeAsync(65_000);
      expect(vi.mocked(api.getHaul).mock.calls.length).toBe(asked);
      window.mockReturnValue(false);
      await vi.advanceTimersByTimeAsync(65_000);
      expect(vi.mocked(api.getHaul).mock.calls.length).toBeGreaterThan(asked);
      expect(box.isConnected).toBe(true);
      expect(box.value).toBe('123');
      expect(document.activeElement).toBe(box);
    });

    it('goes along with a carrier while its panel is open, and says no wrong time when the site is away', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const answer = answerFor(257);
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answer,
        plugin_seen_at: new Date().toISOString(),
      });
      const seen = (minutes: number, system_name: string) =>
        vi.mocked(api.getHaulCarriers).mockResolvedValue({
          ready: true,
          carriers: [
            {
              carrier_id: '3700000007',
              callsign: 'AAA-000',
              system_id64: '10477373803',
              system_name,
              seen_at: new Date(Date.now() - minutes * 60_000).toISOString(),
            },
          ],
        });
      seen(3, 'Sol');
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      const minutes = (count: number) =>
        vi.advanceTimersByTimeAsync(count * 60_000);
      await minutes(30);
      expect(api.getHaulCarriers).not.toHaveBeenCalled();
      seen(3, 'Sol');
      await fireEvent.click(screen.getByTestId('haul-carrier-open'));
      const where = screen.getByTestId('haul-carrier-where');
      await waitFor(() => expect(where).toHaveTextContent('Sol'));
      expect(where).toHaveTextContent('seen 3 minutes ago');
      await minutes(3);
      expect(where).toHaveTextContent(/seen [56] minutes ago/u);
      seen(0, 'Achenar');
      fakeChanges.tell('carriers');
      await minutes(1);
      expect(where).toHaveTextContent('Achenar');
      vi.mocked(api.getHaulCarriers).mockRejectedValue(new Error('away'));
      vi.mocked(api.getHaul).mockRejectedValue(new Error('away'));
      vi.mocked(api.getChanges).mockRejectedValue(new Error('away'));
      vi.mocked(api.getHaulCarriers).mockClear();
      await minutes(65);
      expect(where).toHaveTextContent('Achenar');
      expect(where).not.toHaveTextContent('could not be read');
      expect(
        vi.mocked(api.getHaulCarriers).mock.calls.length,
      ).toBeLessThanOrEqual(12);
      expect(screen.getByTestId('haul-plugin-line')).toHaveTextContent(
        'Plugin: last heard 1 hour ago. Playing? Start EDMC.',
      );
    });

    it('keeps asking again after a tick or a system pick, though that box keeps the focus', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const answer = answerFor(257);
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      render(HaulBoard);
      const build = answer.builds[answer.builds.length - 1];
      await showSystemOf(build);

      // A click on a tick box leaves the focus on it.
      const tick = await screen.findByTestId(`haul-count-${build.market_id}`);
      tick.focus();
      expect(document.activeElement).toBe(tick);
      let asked = vi.mocked(api.getHaul).mock.calls.length;
      fakeChanges.tell('haul');
      await vi.advanceTimersByTimeAsync(31_000);
      expect(vi.mocked(api.getHaul).mock.calls.length).toBeGreaterThan(asked);

      // So does a click on the system drop-down.
      const select = screen.getByTestId('haul-system-select');
      select.focus();
      expect(document.activeElement).toBe(select);
      asked = vi.mocked(api.getHaul).mock.calls.length;
      fakeChanges.tell('haul');
      await vi.advanceTimersByTimeAsync(31_000);
      expect(vi.mocked(api.getHaul).mock.calls.length).toBeGreaterThan(asked);
    });

    it('still waits while a figure is being typed into a number box', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      const box = document.createElement('input');
      box.type = 'number';
      document.body.appendChild(box);
      box.focus();
      const asked = vi.mocked(api.getHaul).mock.calls.length;
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      fakeChanges.tell('haul');
      await vi.advanceTimersByTimeAsync(65_000);
      expect(vi.mocked(api.getHaul).mock.calls.length).toBe(asked);
      box.remove();
    });
  });

  describe('one column for each carrier', () => {
    const IDS = ['3700000011', '3700000012'];
    function twoCarriers(): HaulAnswer {
      const base = answerFor(257);
      const [a, b, c, ...rest] = base.together.goods;
      const half = Math.ceil(b.left / 2);
      const goods: HaulGood[] = [
        // One carrier alone holds all of it: Covered.
        {
          ...a,
          carrier: a.left,
          to_buy: 0,
          by_carrier: { [IDS[0]]: a.left, [IDS[1]]: 0 },
        },
        // Only the two together hold all of it: Split.
        {
          ...b,
          carrier: b.left,
          to_buy: 0,
          by_carrier: { [IDS[0]]: half, [IDS[1]]: b.left - half },
        },
        // Not covered.
        {
          ...c,
          carrier: 5,
          to_buy: c.left - 5,
          by_carrier: { [IDS[0]]: 5, [IDS[1]]: 0 },
        },
        ...rest,
      ];
      return {
        ...base,
        carriers: [
          {
            carrier_id: IDS[0],
            callsign: 'ABC-011',
            commander_name: 'Test Commander One',
            counted_t: 100,
            capacity_t: 25000,
          },
          { carrier_id: IDS[1], callsign: 'ABC-012', counted_t: 50 },
        ],
        together: tableOf(goods, 257),
      };
    }

    it('shows a column for each carrier, headed by the commander or call sign', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(twoCarriers());
      render(HaulBoard);
      const table = await screen.findByTestId('haul-table');
      const heads = within(table).getAllByTestId('haul-carrier-head');
      expect(heads).toHaveLength(2);
      expect(heads[0]).toHaveTextContent('Test Commander One');
      expect(heads[0]).toHaveTextContent('ABC-011');
      expect(heads[1]).toHaveTextContent('ABC-012');
      expect(within(table).queryByText('On your carrier')).toBeNull();
      // One cell for each carrier in each row of goods.
      const rows = within(table).getAllByRole('row');
      expect(within(rows[1]).getAllByTestId('haul-carrier-cell')).toHaveLength(
        2,
      );
      // What a carrier has none of is an empty cell, not a figure to read.
      const held = within(table)
        .getAllByTestId('haul-carrier-cell')
        .map((cell) => cell.textContent?.trim());
      expect(held).not.toContain('0 t');
      expect(held).toContain('');
      expect(held.some((text) => /^[1-9][\d,]* t$/u.test(text!))).toBe(true);
    });

    it('says how much room each carrier has left under its heading, when Haul knows it', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(twoCarriers());
      render(HaulBoard);
      const table = await screen.findByTestId('haul-table');
      const heads = within(table).getAllByTestId('haul-carrier-head');
      // The first carrier can hold 25,000 t and Haul counts 100 t aboard.
      expect(
        within(heads[0]).getByTestId('haul-carrier-room'),
      ).toHaveTextContent('24,900 t free');
      // The second has no size yet: nothing is said rather than a guess.
      expect(within(heads[1]).queryByTestId('haul-carrier-room')).toBeNull();
    });

    // On a phone each good is a card, and each figure sits under its column's
    // name. The name comes from the cell itself, and a carrier with none of
    // the good is marked so the card can leave it out. (Widths are
    // not something this kind of test can see; the names and marks are.)
    it('names every figure of a good for the phone layout, and marks a carrier that has none of it', async () => {
      const answer = twoCarriers();
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      render(HaulBoard);
      const table = await screen.findByTestId('haul-table');
      await fireEvent.click(screen.getByTestId('haul-held'));
      const [a, b] = answer.together.goods;
      const cellsOf = (name: string | null | undefined) =>
        within(table)
          .getByRole('row', { name: new RegExp(`^${name}`) })
          .querySelectorAll('td');
      const labels = (cells: NodeListOf<Element>) =>
        [...cells].map((cell) => cell.getAttribute('data-label'));
      const none = (cells: NodeListOf<Element>) =>
        [...cells].map((cell) => cell.classList.contains('haul-cell-none'));

      // One carrier holds all of the first good; the other none.
      expect(labels(cellsOf(a.name))).toEqual([
        'Still to deliver',
        'Test Commander One',
        'ABC-012',
        'Still to buy',
      ]);
      // Nor is any of it to buy.
      expect(none(cellsOf(a.name))).toEqual([false, false, true, true]);
      // Both carriers hold some of the second.
      expect(none(cellsOf(b.name))).toEqual([false, false, false, true]);
      // A good that no carrier holds is one line, for its two figures are one.
      for (const good of answer.together.goods)
        expect(
          within(table)
            .getByRole('row', { name: new RegExp(`^${good.name}`) })
            .classList.contains('haul-row-one'),
          good.name ?? good.symbol,
        ).toBe((good.carrier ?? 0) === 0);
      // The total names its two figures too.
      expect(screen.getByTestId('haul-left-total')).toHaveAttribute(
        'data-label',
        'Still to deliver',
      );
      expect(screen.getByTestId('haul-buy-total')).toHaveAttribute(
        'data-label',
        'Still to buy',
      );
    });

    it('names the one carrier column "On your carrier" for the phone layout', async () => {
      const answer = twoCarriers();
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answer,
        carriers: [answer.carriers![0]],
      });
      render(HaulBoard);
      const table = await screen.findByTestId('haul-table');
      await fireEvent.click(screen.getByTestId('haul-held'));
      const [a, , c] = answer.together.goods;
      const rowOf = (name: string | null | undefined) =>
        within(table).getByRole('row', { name: new RegExp(`^${name}`) });
      const carrierCell = (name: string | null | undefined) =>
        rowOf(name).querySelector('td.haul-cell-carrier');
      expect(carrierCell(a.name)).toHaveAttribute(
        'data-label',
        'On your carrier',
      );
      // 5 t of the third good is aboard: not marked as none.
      expect(carrierCell(c.name)).not.toHaveClass('haul-cell-none');
      expect(rowOf(c.name).querySelector('td.haul-cell-hold')).toBeNull();
    });

    // How wide the table is cannot be seen by this kind of test, so it is told.
    // The journeys measure it in a browser.
    it('puts the carriers in one column when there is no room, each with what it holds a press away', async () => {
      const width = vi
        .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
        .mockReturnValue(560);
      try {
        const answer = twoCarriers();
        vi.mocked(api.getHaul).mockResolvedValue(answer);
        render(HaulBoard);
        const table = await screen.findByTestId('haul-table');
        await fireEvent.click(screen.getByTestId('haul-held'));
        await waitFor(() =>
          expect(
            within(table)
              .getAllByRole('columnheader')
              .map((head) => head.textContent?.trim()),
          ).toEqual([
            'Good (bar: delivered so far)',
            'Still to deliver',
            'On carriers',
            'Still to buy',
          ]),
        );
        const [a, b] = answer.together.goods;
        const rowOf = (name: string | null | undefined) =>
          within(table).getByRole('row', { name: new RegExp(`^${name}`) });
        // The two figures that matter most are still there.
        expect(
          rowOf(a.name).querySelector('.haul-cell-needed'),
        ).toHaveTextContent(`${a.left.toLocaleString()} t`);
        expect(rowOf(a.name).querySelector('.haul-cell-buy')).toHaveTextContent(
          '0 t',
        );
        expect(
          within(rowOf(b.name)).getByTestId('haul-split-mark'),
        ).toBeTruthy();
        // Whose carrier, how much room, and how much of this good on each.
        await fireEvent.click(
          within(table).getByRole('button', { name: 'On carriers' }),
        );
        expect(screen.getByRole('tooltip')).toHaveTextContent(
          'Test Commander One (ABC-011): 24,900 t free. ABC-012',
        );
        const cell = within(rowOf(b.name)).getByTestId('haul-carriers-cell');
        await fireEvent.click(within(cell).getByRole('button'));
        expect(cell).toHaveTextContent(
          `Test Commander One: ${b.by_carrier![IDS[0]].toLocaleString()} t. ABC-012: ${b.by_carrier![IDS[1]].toLocaleString()} t`,
        );
        // Every row has a cell under every heading. The line that folds some
        // of them has one across all four.
        for (const row of within(table).getAllByRole('row').slice(1))
          expect(
            [...row.children].reduce(
              (sum, cell) => sum + (cell as HTMLTableCellElement).colSpan,
              0,
            ),
          ).toBe(4);
      } finally {
        width.mockRestore();
      }
    });

    it('tags a good only the two carriers together hold as Split, and says what that is', async () => {
      const answer = twoCarriers();
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      render(HaulBoard);
      const table = await screen.findByTestId('haul-table');
      const [a, b] = answer.together.goods;
      await fireEvent.click(screen.getByTestId('haul-held'));
      const rowOf = (name: string | null | undefined) =>
        within(table).getByRole('row', { name: new RegExp(`^${name}`) });
      expect(within(rowOf(a.name)).queryByTestId('haul-split-mark')).toBeNull();
      expect(
        within(rowOf(b.name)).getByTestId('haul-split-mark'),
      ).toHaveTextContent('Split');
      await fireEvent.click(screen.getByRole('button', { name: 'Split' }));
      expect(rowOf(b.name)).toHaveTextContent(
        'No one carrier holds all of it. Your carriers together do.',
      );
    });

    it('keeps the single carrier column when only one carrier is counted', async () => {
      const answer = twoCarriers();
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answer,
        carriers: [answer.carriers![0]],
      });
      render(HaulBoard);
      const table = await screen.findByTestId('haul-table');
      expect(within(table).getByText('On your carrier')).toBeInTheDocument();
      expect(within(table).queryAllByTestId('haul-carrier-head')).toHaveLength(
        0,
      );
      expect(within(table).queryByTestId('haul-split-mark')).toBeNull();
      // Its room is under the one heading.
      expect(within(table).getByTestId('haul-carrier-room')).toHaveTextContent(
        '24,900 t free',
      );
    });

    it('keeps the single carrier column when the site names no carriers (an older answer)', async () => {
      const answer = twoCarriers();
      const { carriers: _carriers, ...older } = answer;
      void _carriers;
      vi.mocked(api.getHaul).mockResolvedValue(older as HaulAnswer);
      render(HaulBoard);
      const table = await screen.findByTestId('haul-table');
      expect(within(table).getByText('On your carrier')).toBeInTheDocument();
    });
  });

  describe('filling a carrier', () => {
    const IDS = ['3700000011', '3700000012'];
    const SYSTEM = 'Col 285 Sector BW-U c3-5';
    const carrierOf = (
      slot: number,
      over: Partial<HaulCarrier> = {},
    ): HaulCarrier => ({
      carrier_id: IDS[slot],
      callsign: `ABC-01${slot + 1}`,
      commander_name: slot === 0 ? 'Test Commander One' : 'Test Commander Two',
      counted_t: 100,
      capacity_t: 25_000,
      ...over,
    });

    // The two real depots as two named sites, in one system unless `apart`,
    // with what each carrier already holds of each good (nothing, unless
    // `stock` says: carrier number, then good).
    function fillable(
      carriers: HaulCarrier[],
      {
        stock = {},
        apart = false,
      }: {
        stock?: Record<string, Record<string, number>>;
        apart?: boolean;
      } = {},
    ): HaulAnswer {
      const base = answerFor(257);
      const names = ['Test Site A', 'Test Site B'];
      const split = (goods: HaulGood[]): HaulGood[] =>
        goods.map((good) => ({
          ...good,
          by_carrier: Object.fromEntries(
            carriers.map((one) => [
              one.carrier_id,
              stock[one.carrier_id]?.[good.symbol] ?? 0,
            ]),
          ),
        }));
      return {
        ...base,
        carriers,
        carrier_at: ago(1 / 24),
        builds: base.builds.map((build, slot) => ({
          ...build,
          system_name: apart && slot === 0 ? 'Test System Two' : SYSTEM,
          site_name: names[slot],
          needs: { ...build.needs, goods: split(build.needs.goods) },
        })),
      };
    }
    // The real depots: one needs 16,201 t over 13 goods, the other 2,117 t
    // over 3, and they share two goods.
    const sizes = (answer: HaulAnswer) => {
      const [small, big] = [...answer.builds].sort(
        (a, b) => a.needs.left_t - b.needs.left_t,
      );
      return { small, big };
    };
    const open = async (): Promise<HTMLElement> => {
      await screen.findByTestId('haul-table');
      await fireEvent.click(screen.getByTestId('haul-fit-open'));
      return screen.findByTestId('haul-fit-panel');
    };

    it('says when the carrier that is picked was read, and not when the oldest was', async () => {
      vi.mocked(api.getHaul).mockResolvedValue({
        ...fillable([
          carrierOf(0, {
            capacity_t: 25_000,
            read_at: '2026-12-12T12:00:00Z',
          }),
          carrierOf(1, {
            capacity_t: 25_000,
            read_at: '2026-12-10T00:00:00Z',
          }),
        ]),
        carrier_at: '2026-12-10T00:00:00Z',
      });
      render(HaulBoard);
      const panel = within(await open());
      expect(panel.getByTestId('haul-fit-room')).toHaveTextContent(
        /Test Commander One\..* as of 12 Dec 2026, 12:00\.$/u,
      );
      await fireEvent.click(
        panel.getByTestId('haul-fit-carrier-' + carrierOf(1).carrier_id),
      );
      expect(panel.getByTestId('haul-fit-room')).toHaveTextContent(
        /Test Commander Two\..* as of 10 Dec 2026, 00:00\.$/u,
      );
    });

    it('has a button beside Where to buy that opens a panel for the sites one load could finish', async () => {
      const { small } = sizes(fillable([carrierOf(0)]));
      const room = small.needs.left_t + 10;
      vi.mocked(api.getHaul).mockResolvedValue(
        fillable([carrierOf(0, { counted_t: 340, capacity_t: 340 + room })]),
      );
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      const button = screen.getByTestId('haul-fit-open');
      expect(button.closest('.haul-bar')).toBe(
        screen.getByTestId('haul-where-open').closest('.haul-bar'),
      );
      expect(button.querySelector('svg')).not.toBeNull();
      expect(button).toHaveTextContent('Fill a carrier');
      expect(button).toBeEnabled();
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('haul-fit-panel')).not.toBeVisible();

      await fireEvent.click(button);
      const panel = await screen.findByTestId('haul-fit-panel');
      expect(panel).toBeVisible();
      expect(panel).toHaveAccessibleName('Fill a carrier');
      expect(button).toHaveAttribute('aria-expanded', 'true');
      expect(within(panel).getByTestId('haul-fit-room')).toHaveTextContent(
        `${room.toLocaleString()} t of room on Test Commander One. It can hold ${(340 + room).toLocaleString()} t and Haul counts 340 t aboard, as of `,
      );
      // The smaller site is the one that fits; the other needs far more.
      expect(within(panel).getByTestId('haul-fit-result')).toHaveTextContent(
        `Load ${small.needs.left_t.toLocaleString()} t to finish 1 of the 2 sites. That leaves 10 t of room.`,
      );
      const inLoad = within(panel).getByTestId('haul-fit-in');
      expect(within(inLoad).getAllByRole('listitem')).toHaveLength(1);
      expect(
        within(inLoad).getByTestId(`haul-fit-site-${small.market_id}`),
      ).toHaveTextContent(`needs ${small.needs.left_t.toLocaleString()} t`);
      expect(
        within(within(panel).getByTestId('haul-fit-out')).getByTestId(
          `haul-fit-site-${sizes(fillable([carrierOf(0)])).big.market_id}`,
        ),
      ).toHaveTextContent(/Does not fit: 16,201 t to load, and the room is /);
      // Ten tonnes of room are not worth a stop: nothing is offered for them.
      expect(within(panel).queryByTestId('haul-fit-rest')).toBeNull();
    });

    it('offers to fill the room that is left with goods of the site left out, and buys for that one load', async () => {
      const { small, big } = sizes(fillable([carrierOf(0)]));
      const room = small.needs.left_t + 5_000;
      vi.mocked(api.getHaul).mockResolvedValue(
        fillable([carrierOf(0, { counted_t: 340, capacity_t: 340 + room })]),
      );
      vi.mocked(api.getHaulSellersOfGoods).mockRejectedValue(
        new ApiError(503, '', {}),
      );
      render(HaulBoard);
      const panel = within(await open());
      const result = panel.getByTestId('haul-fit-result');
      const whole = `Load ${small.needs.left_t.toLocaleString()} t to finish 1 of the 2 sites. That leaves 5,000 t of room.`;
      expect(result).toHaveTextContent(whole);
      const share = `5,000 t of the 16,201 t still to load for Test Site ${big === fillable([carrierOf(0)]).builds[0] ? 'A' : 'B'} (30%)`;
      expect(panel.getByTestId('haul-fit-rest')).toHaveTextContent(
        `The room that is left takes ${share}. Fill the rest`,
      );
      const total = () => panel.getByTestId('haul-fit-load-total').textContent;
      expect(total()).toBe(`${small.needs.left_t.toLocaleString()} t`);

      await fireEvent.click(panel.getByTestId('haul-fit-fill-rest'));
      expect(result).toHaveTextContent(
        `Load ${room.toLocaleString()} t to finish 1 of the 2 sites and fill the rest: ${share}. That leaves 0 t of room.`,
      );
      expect(total()).toBe(`${room.toLocaleString()} t`);
      expect(
        panel.getByTestId(`haul-fit-site-${big.market_id}`),
      ).toHaveTextContent('5,000 t of it is in this load');
      // Where to buy is then for these goods, to the tonne, and not for all
      // that the two sites need.
      await fireEvent.click(panel.getByTestId('haul-fit-where'));
      await waitFor(() => expect(api.getHaulSellersOfGoods).toHaveBeenCalled());
      const [goods] = vi.mocked(api.getHaulSellersOfGoods).mock.calls[0];
      expect(goods.reduce((sum, good) => sum + good.to_buy, 0)).toBe(room);
      expect(screen.getByTestId('haul-where-panel')).toHaveAccessibleName(
        'Where to buy for A full load for Test Commander One',
      );

      // And back to the whole sites alone.
      await fireEvent.click(screen.getByTestId('haul-back-to-loads'));
      await fireEvent.click(panel.getByTestId('haul-fit-rest-undo'));
      expect(result).toHaveTextContent(whole);
      expect(total()).toBe(`${small.needs.left_t.toLocaleString()} t`);
    });

    it('loads the build that is being looked at before a smaller one, and asks about the rest anew', async () => {
      const { small, big } = sizes(fillable([carrierOf(0)]));
      // Each of the two fits alone, and not both.
      const room = big.needs.left_t + 1_000;
      vi.mocked(api.getHaul).mockResolvedValue(
        fillable([carrierOf(0, { counted_t: 340, capacity_t: 340 + room })]),
      );
      render(HaulBoard);
      const panel = within(await open());
      const result = () => panel.getByTestId('haul-fit-result');
      // All of them looked at: the smaller one, and the rest for the other.
      expect(result()).toHaveTextContent(
        `Load ${small.needs.left_t.toLocaleString()} t to finish 1 of the 2 sites.`,
      );
      await fireEvent.click(panel.getByTestId('haul-fit-fill-rest'));
      expect(result()).toHaveTextContent('and fill the rest');
      // The bigger one pressed: it is the one in the load, and what was asked
      // of the other load is not put on this one unasked.
      await fireEvent.click(screen.getByTestId(`haul-build-${big.market_id}`));
      await waitFor(() =>
        expect(result()).toHaveTextContent(
          `Load ${big.needs.left_t.toLocaleString()} t to finish 1 of the 2 sites. That leaves 1,000 t of room.`,
        ),
      );
      expect(panel.getByTestId('haul-fit-rest')).toHaveTextContent(
        /^The room that is left takes 1,000 t of the 2,117 t still to load for Test Site [AB] \(47%\)\. Fill the rest$/u,
      );
    });

    describe('opens on what the top has named', () => {
      const owned = (answer: HaulAnswer, owner: 'F1' | 'F2'): HaulAnswer => ({
        ...answer,
        my_commanders: [
          { journal_fid: 'F1', commander_name: 'Test Commander One' },
          { journal_fid: 'F2', commander_name: 'Test Commander Two' },
        ],
        builds: answer.builds.map((build) => ({
          ...build,
          journal_fid: owner,
        })),
      });
      const { small, big } = sizes(fillable([carrierOf(0)]));
      const press = (market: number) =>
        fireEvent.click(screen.getByTestId(`haul-build-${market}`));
      const top = () => screen.getByTestId('haul-next');

      it('loads the carrier that is named, of two with the room, until another is picked', async () => {
        vi.mocked(api.getHaul).mockResolvedValue(
          owned(fillable([carrierOf(0), carrierOf(1)]), 'F2'),
        );
        render(HaulBoard);
        const panel = within(await open());
        await press(big.market_id);
        await waitFor(() =>
          expect(top()).toHaveTextContent(
            /^One load of Test Commander Two's carrier finishes it\./u,
          ),
        );
        const room = () => panel.getByTestId('haul-fit-room');
        expect(room()).toHaveTextContent(
          /^24,900 t of room on Test Commander Two\./u,
        );
        expect(
          within(panel.getByTestId('haul-fit-in')).getByTestId(
            `haul-fit-site-${big.market_id}`,
          ),
        ).toBeInTheDocument();
        // Another carrier picked by hand is the one shown.
        await fireEvent.click(panel.getByTestId(`haul-fit-carrier-${IDS[0]}`));
        expect(room()).toHaveTextContent(/of room on Test Commander One\./u);
        // And it was picked for that build: another one opens on its own.
        await press(small.market_id);
        await waitFor(() =>
          expect(room()).toHaveTextContent(/of room on Test Commander Two\./u),
        );
      });

      it('goes by the carrier that has the room for it, and not by the first', async () => {
        vi.mocked(api.getHaul).mockResolvedValue(
          owned(
            fillable([carrierOf(0, { capacity_t: 5_100 }), carrierOf(1)]),
            'F1',
          ),
        );
        render(HaulBoard);
        const panel = within(await open());
        await press(big.market_id);
        await waitFor(() =>
          expect(top()).toHaveTextContent(
            /^One load of Test Commander Two's carrier finishes it\./u,
          ),
        );
        expect(panel.getByTestId('haul-fit-room')).toHaveTextContent(
          /^24,900 t of room on Test Commander Two\./u,
        );
        expect(
          within(panel.getByTestId('haul-fit-in')).getByTestId(
            `haul-fit-site-${big.market_id}`,
          ),
        ).toBeInTheDocument();
      });

      it('has a build in the load that is looked at and not ticked, and says so', async () => {
        vi.mocked(api.getHaul).mockResolvedValue(fillable([carrierOf(0)]));
        render(HaulBoard);
        const panel = within(await open());
        await fireEvent.click(
          screen.getByTestId(`haul-count-${big.market_id}`),
        );
        const fitPanel = screen.getByTestId('haul-fit-panel');
        await waitFor(() =>
          expect(
            within(fitPanel).queryByTestId(`haul-fit-site-${big.market_id}`),
          ).toBeNull(),
        );
        await press(big.market_id);
        await waitFor(() => expect(top()).toHaveTextContent('finishes it.'));
        expect(
          within(panel.getByTestId('haul-fit-in')).getByTestId(
            `haul-fit-site-${big.market_id}`,
          ),
        ).toBeInTheDocument();
        expect(fitPanel).toHaveTextContent(
          new RegExp(`${SYSTEM}: Test Site [AB] and the ticked builds`, 'u'),
        );
      });

      it('has that build in the load also where two small ones would fit instead', async () => {
        const answer = fillable([
          carrierOf(0, { counted_t: 0, capacity_t: big.needs.left_t + 1_000 }),
        ]);
        const little = sizes(answer).small;
        answer.builds.push({
          ...little,
          market_id: little.market_id + 7,
          site_name: 'Test Site C',
        });
        vi.mocked(api.getHaul).mockResolvedValue(answer);
        render(HaulBoard);
        const panel = within(await open());
        // Nothing pressed: the most sites.
        expect(panel.getByTestId('haul-fit-result')).toHaveTextContent(
          'to finish 2 of the 3 sites',
        );
        await press(big.market_id);
        await waitFor(() =>
          expect(panel.getByTestId('haul-fit-result')).toHaveTextContent(
            `Load ${big.needs.left_t.toLocaleString()} t to finish 1 of the 3 sites.`,
          ),
        );
        expect(top()).toHaveTextContent(
          'One load of your carrier finishes it.',
        );
      });

      it('shares that one build out where it is one load of each carrier', async () => {
        vi.mocked(api.getHaulSellersOfGoods).mockRejectedValue(
          new ApiError(503, '', {}),
        );
        // The small site fits either of them alone: it is not what was named.
        vi.mocked(api.getHaul).mockResolvedValue(
          fillable([
            carrierOf(0, { capacity_t: 9_100 }),
            carrierOf(1, { capacity_t: 9_100 }),
          ]),
        );
        render(HaulBoard);
        const panel = within(await open());
        await press(big.market_id);
        await waitFor(() =>
          expect(top()).toHaveTextContent(
            /^One load of each carrier finishes it\./u,
          ),
        );
        expect(panel.getByTestId('haul-fit-carrier-all')).toHaveAttribute(
          'aria-pressed',
          'true',
        );
        const count = () => panel.getByTestId('haul-loads-count');
        await waitFor(() =>
          expect(count()).toHaveTextContent(
            `2 loads to finish the site, with ${big.needs.left_t.toLocaleString()} t to buy.`,
          ),
        );
        // All the sites together are one press away, and so is the way back.
        const key = () => panel.getByTestId('haul-fit-each');
        expect(key()).toHaveTextContent('All 2 sites');
        await fireEvent.click(key());
        await waitFor(() =>
          expect(count()).toHaveTextContent('to finish all 2 sites'),
        );
        expect(key()).toHaveTextContent(/^Only Test Site [AB]$/u);
        await fireEvent.click(key());
        await waitFor(() =>
          expect(count()).toHaveTextContent('2 loads to finish the site,'),
        );
      });
    });

    it('says what the way there takes with that load aboard', async () => {
      const { small } = sizes(fillable([carrierOf(0)]));
      const room = small.needs.left_t + 10;
      const answer = fillable([
        carrierOf(0, { counted_t: 340, capacity_t: 340 + room }),
      ]);
      vi.mocked(api.getHaul).mockResolvedValue({
        ...answer,
        // The system by its number, which the carrier's way is asked for by.
        builds: answer.builds.map((build) => ({
          ...build,
          system_id64: '1458040738922',
        })),
      });
      vi.mocked(api.getHaulCarriers).mockResolvedValue({
        ready: true,
        carriers: [
          {
            carrier_id: IDS[0],
            callsign: 'ABC-011',
            system_id64: '1694121347427',
            system_name: 'HR 3635',
            distance_ly: 900,
            fuel_t: 100,
            fuel_at: ago(1 / 24),
            used_t: 10_000,
          },
        ],
      });
      render(HaulBoard);
      const panel = await open();
      const line = await within(panel).findByTestId('haul-carrier-fuel');
      // 10,000 t taken and 2,117 t to load, by the sum of carrier-fuel.ts.
      const jump = jumpFuel(450, 10_000 + small.needs.left_t, 100);
      expect(line).toHaveTextContent(
        `To ${SYSTEM}: 2 jumps, about ${Math.ceil((2 * jump) / 10) * 10} t of tritium. In the tank: 100 t.`,
      );
      expect(line).not.toHaveTextContent('enough');
    });

    it('lists what to load, good by good, with a total, and nothing already aboard twice', async () => {
      const { small } = sizes(fillable([carrierOf(0)]));
      const room = small.needs.left_t + 10;
      const aboard = small.needs.goods[0];
      vi.mocked(api.getHaul).mockResolvedValue(
        fillable([carrierOf(0, { counted_t: 340, capacity_t: 340 + room })], {
          stock: { [IDS[0]]: { [aboard.symbol]: 100 } },
        }),
      );
      render(HaulBoard);
      const panel = await open();
      const table = within(panel).getByTestId('haul-fit-load');
      const rows = within(table)
        .getAllByRole('row')
        .slice(1, -1)
        .map((row) =>
          within(row)
            .getAllByRole('cell')
            .map((cell) => cell.textContent),
        );
      // Most to load first; the good with 100 t aboard is 100 t less to load.
      expect(rows.map((cells) => cells.at(-1))).toEqual(
        [...small.needs.goods]
          .map((good) => good.left - (good === aboard ? 100 : 0))
          .sort((a, b) => b - a)
          .map((left) => `${left.toLocaleString()} t`),
      );
      expect(screen.getByTestId('haul-fit-load-total')).toHaveTextContent(
        `${(small.needs.left_t - 100).toLocaleString()} t`,
      );
      // What the sites need, and what is already aboard, are shown beside it.
      const row = within(table).getByRole('row', {
        name: new RegExp(`^${aboard.name}`),
      });
      expect(row).toHaveTextContent(
        `${aboard.left.toLocaleString()} t100 t${(aboard.left - 100).toLocaleString()} t`,
      );
    });

    it('says when what is already aboard covers a site, with nothing to load', async () => {
      const probe = fillable([carrierOf(0)]);
      const { small, big } = sizes(probe);
      const held = Object.fromEntries(
        small.needs.goods.map((good) => [good.symbol, good.left]),
      );
      vi.mocked(api.getHaul).mockResolvedValue(
        fillable([carrierOf(0, { counted_t: 5000, capacity_t: 5000 })], {
          stock: { [IDS[0]]: held },
        }),
      );
      render(HaulBoard);
      const panel = await open();
      expect(within(panel).getByTestId('haul-fit-room')).toHaveTextContent(
        '0 t of room on Test Commander One.',
      );
      expect(within(panel).getByTestId('haul-fit-result')).toHaveTextContent(
        'Nothing to load: what is already aboard covers 1 of the 2 sites.',
      );
      expect(
        within(panel).getByTestId(`haul-fit-site-${small.market_id}`),
      ).toHaveTextContent('Already aboard');
      expect(within(panel).queryByTestId('haul-fit-load')).toBeNull();
      // The big one still needs more than there is room for.
      expect(
        within(panel).getByTestId(`haul-fit-site-${big.market_id}`),
      ).toHaveTextContent('Does not fit');
    });

    it('finishes both sites when there is room for both, and says the room is used up', async () => {
      const { small, big } = sizes(fillable([carrierOf(0)]));
      const both = small.needs.left_t + big.needs.left_t;
      vi.mocked(api.getHaul).mockResolvedValue(
        fillable([carrierOf(0, { counted_t: 0, capacity_t: both })]),
      );
      render(HaulBoard);
      const panel = await open();
      expect(within(panel).getByTestId('haul-fit-result')).toHaveTextContent(
        `Load ${both.toLocaleString()} t to finish all 2 sites. That leaves 0 t of room.`,
      );
      expect(within(panel).queryByTestId('haul-fit-out')).toBeNull();
      expect(screen.getByTestId('haul-fit-load-total')).toHaveTextContent(
        `${both.toLocaleString()} t`,
      );
    });

    it('goes load by load when no whole site fits', async () => {
      const { small, big } = sizes(fillable([carrierOf(0)]));
      vi.mocked(api.getHaul).mockResolvedValue(
        fillable([carrierOf(0, { counted_t: 340, capacity_t: 340 + 1000 })]),
      );
      render(HaulBoard);
      const panel = await open();
      // The first takes 1,000 t more, and the ones after it 1,340 t less what
      // it holds that no site needs.
      const all = small.needs.left_t + big.needs.left_t;
      await vi.waitFor(() =>
        expect(within(panel).getByTestId('haul-loads-count')).toHaveTextContent(
          `${1 + Math.ceil((all - 1000) / 1000)} loads to finish all 2 sites, with ${all.toLocaleString()} t to buy.`,
        ),
      );
      expect(within(panel).getByTestId('haul-load-sum')).toHaveTextContent(
        '1,000 t to buy',
      );
      expect(within(panel).queryByTestId('haul-fit-result')).toBeNull();
      expect(within(panel).queryByTestId('haul-fit-in')).toBeNull();
      expect(within(panel).queryByTestId('haul-fit-load')).toBeNull();
    });

    it('asks which carrier when there are two, opens on the first whose room is known, and switches', async () => {
      const { small, big } = sizes(fillable([carrierOf(0)]));
      const both = small.needs.left_t + big.needs.left_t;
      vi.mocked(api.getHaul).mockResolvedValue(
        fillable([
          carrierOf(0, { capacity_t: null }),
          carrierOf(1, { counted_t: 0, capacity_t: both }),
        ]),
      );
      render(HaulBoard);
      const panel = await open();
      const one = within(panel).getByTestId(`haul-fit-carrier-${IDS[0]}`);
      const two = within(panel).getByTestId(`haul-fit-carrier-${IDS[1]}`);
      expect(one).toHaveTextContent('Test Commander One');
      expect(one).toHaveTextContent('room not known');
      expect(two).toHaveTextContent('Test Commander Two');
      expect(two).toHaveTextContent(`${both.toLocaleString()} t free`);
      expect(two).toHaveAttribute('aria-pressed', 'true');
      expect(one).toHaveAttribute('aria-pressed', 'false');
      expect(within(panel).getByTestId('haul-fit-result')).toHaveTextContent(
        'to finish all 2 sites',
      );

      // The chosen one is ticked, so it does not take colour to tell.
      expect(two.querySelector('svg')).not.toBeNull();
      expect(one.querySelector('svg')).toBeNull();

      await fireEvent.click(one);
      expect(one).toHaveAttribute('aria-pressed', 'true');
      expect(one.querySelector('svg')).not.toBeNull();
      expect(two.querySelector('svg')).toBeNull();
      expect(within(panel).getByTestId('haul-fit-no-room')).toHaveTextContent(
        'Haul does not know how much Test Commander One can hold yet.',
      );
      expect(within(panel).queryByTestId('haul-fit-result')).toBeNull();

      await fireEvent.click(two);
      expect(within(panel).queryByTestId('haul-fit-no-room')).toBeNull();
      expect(within(panel).getByTestId('haul-fit-result')).toBeTruthy();
    });

    it('counts what the other carrier has, says so, and asks only for the rest', async () => {
      const { small } = sizes(fillable([carrierOf(0)]));
      const [first, ...goods] = small.needs.goods;
      const held = Object.fromEntries(
        goods.map((good) => [good.symbol, good.left]),
      );
      const heldT = small.needs.left_t - first.left;
      const room = first.left + 20;
      const answer = (more: Record<string, number>) =>
        fillable(
          [
            carrierOf(0, { counted_t: 100, capacity_t: 100 + room }),
            carrierOf(1, { counted_t: 4900, capacity_t: 5000 }),
          ],
          { stock: { [IDS[1]]: { ...held, ...more } } },
        );
      vi.mocked(api.getHaul).mockResolvedValue(answer({}));
      render(HaulBoard);
      const panel = await open();
      const result = () =>
        within(panel)
          .getByTestId('haul-fit-result')
          .textContent!.replace(/\s+/gu, ' ')
          .trim();
      await fireEvent.click(
        within(panel).getByTestId(`haul-fit-carrier-${IDS[0]}`),
      );
      expect(result()).toBe(
        `Load ${first.left.toLocaleString()} t to finish 1 of the 2 sites. That leaves 20 t of room. ${heldT.toLocaleString()} t it needs is on Test Commander Two already.`,
      );
      const table = within(panel).getByTestId('haul-fit-load');
      expect(table).toHaveTextContent('On your carriers');
      expect(within(table).getAllByRole('row')).toHaveLength(3);
      cleanup();

      vi.mocked(api.getHaul).mockResolvedValue(
        answer({ [first.symbol]: first.left }),
      );
      render(HaulBoard);
      const again = await open();
      await fireEvent.click(
        within(again).getByTestId(`haul-fit-carrier-${IDS[0]}`),
      );
      expect(within(again).getByTestId('haul-fit-result')).toHaveTextContent(
        `Nothing to load: what is on your carriers covers 1 of the 2 sites. ${small.needs.left_t.toLocaleString()} t it needs is on Test Commander Two already.`,
      );
      expect(within(again).queryByTestId('haul-fit-where')).toBeNull();
      // On the one that has it, it is aboard.
      await fireEvent.click(
        within(again).getByTestId(`haul-fit-carrier-${IDS[1]}`),
      );
      expect(within(again).getByTestId('haul-fit-result')).toHaveTextContent(
        /^Nothing to load: what is already aboard covers 1 of the 2 sites\.$/u,
      );
    });

    it('says so when the site has no carrier, or does not know what the carrier can hold', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(fillable([]));
      const first = render(HaulBoard);
      const panel = await open();
      expect(
        within(panel).getByTestId('haul-fit-no-carrier'),
      ).toHaveTextContent('Haul has not read any carrier of yours yet');
      expect(within(panel).queryByTestId('haul-fit-room')).toBeNull();
      first.unmount();
      cleanup();

      vi.mocked(api.getHaul).mockResolvedValue(
        fillable([carrierOf(0, { capacity_t: null })]),
      );
      render(HaulBoard);
      const again = await open();
      expect(within(again).getByTestId('haul-fit-no-room')).toHaveTextContent(
        'Haul does not know how much Test Commander One can hold yet.',
      );
      expect(
        within(again).queryByTestId('haul-fit-carrier-' + IDS[0]),
      ).toBeNull();
    });

    it('offers only the builds being counted in the system being looked at', async () => {
      const answer = fillable([carrierOf(0)], { apart: true });
      const [other, here] = answer.builds;
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      render(HaulBoard);
      await showSystemOf(here);
      const panel = await open();
      expect(within(panel).getByTestId('haul-fit-result')).toHaveTextContent(
        'to finish the site.',
      );
      expect(
        within(panel).getByTestId(`haul-fit-site-${here.market_id}`),
      ).toBeTruthy();
      expect(
        within(panel).queryByTestId(`haul-fit-site-${other.market_id}`),
      ).toBeNull();
      // Looking at the other system, the panel follows.
      await showSystemOf(other);
      expect(
        within(panel).getByTestId(`haul-fit-site-${other.market_id}`),
      ).toBeTruthy();
      expect(
        within(panel).queryByTestId(`haul-fit-site-${here.market_id}`),
      ).toBeNull();
    });

    it('follows the ticks: a build that is not counted is not offered', async () => {
      const answer = fillable([carrierOf(0, { capacity_t: 100_000 })]);
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      render(HaulBoard);
      const panel = await open();
      expect(within(panel).getByTestId('haul-fit-result')).toHaveTextContent(
        'to finish all 2 sites',
      );
      const { small } = sizes(answer);
      await fireEvent.click(
        screen.getByTestId(`haul-count-${small.market_id}`),
      );
      await waitFor(() =>
        expect(
          within(panel).queryByTestId(`haul-fit-site-${small.market_id}`),
        ).toBeNull(),
      );
      expect(within(panel).getByTestId('haul-fit-result')).toHaveTextContent(
        'to finish the site.',
      );
      // Nothing counted in the system at all: it says to tick some.
      const { big } = sizes(answer);
      await fireEvent.click(screen.getByTestId(`haul-count-${big.market_id}`));
      await waitFor(() =>
        expect(
          within(panel).getByTestId('haul-fit-no-sites'),
        ).toHaveTextContent('Tick the builds you are working on, on the left.'),
      );
    });

    it('leaves out a finished build', async () => {
      const answer = fillable([carrierOf(0, { capacity_t: 100_000 })]);
      const { small } = sizes(answer);
      answer.builds = answer.builds.map((build) =>
        build === small
          ? {
              ...build,
              needs: {
                ...build.needs,
                goods: build.needs.goods.map((good) => ({ ...good, left: 0 })),
                left_t: 0,
              },
            }
          : build,
      );
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      render(HaulBoard);
      const panel = await open();
      expect(
        within(panel).queryByTestId(`haul-fit-site-${small.market_id}`),
      ).toBeNull();
      expect(within(panel).getByTestId('haul-fit-result')).toHaveTextContent(
        'to finish the site.',
      );
    });

    it('closes with its button or Escape, and shares the place of Where to buy', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(fillable([carrierOf(0)]));
      render(HaulBoard);
      await open();
      await fireEvent.click(screen.getByTestId('haul-fit-panel-close'));
      expect(screen.getByTestId('haul-fit-panel')).not.toBeVisible();
      expect(screen.getByTestId('haul-fit-open')).toHaveAttribute(
        'aria-expanded',
        'false',
      );

      await fireEvent.click(screen.getByTestId('haul-fit-open'));
      expect(await screen.findByTestId('haul-fit-panel')).toBeVisible();
      await fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.getByTestId('haul-fit-panel')).not.toBeVisible();

      // One panel at a time: each button shuts the other's panel.
      await fireEvent.click(screen.getByTestId('haul-fit-open'));
      expect(await screen.findByTestId('haul-fit-panel')).toBeVisible();
      await fireEvent.click(screen.getByTestId('haul-where-open'));
      expect(await screen.findByTestId('haul-where-panel')).toBeVisible();
      expect(screen.getByTestId('haul-fit-panel')).not.toBeVisible();
      await fireEvent.click(screen.getByTestId('haul-fit-open'));
      expect(await screen.findByTestId('haul-fit-panel')).toBeVisible();
      expect(screen.getByTestId('haul-where-panel')).not.toBeVisible();
    });

    describe('where to buy a load', () => {
      it('opens Where to buy for the sites of the load alone, and asks the site about those', async () => {
        localStorage.clear();
        theAccount.clear();
        const { small, big } = sizes(fillable([carrierOf(0)]));
        const room = small.needs.left_t + 10;
        vi.mocked(api.getHaul).mockResolvedValue(
          fillable([carrierOf(0, { counted_t: 0, capacity_t: room })]),
        );
        render(HaulBoard);
        const panel = await open();
        // Only the smaller site fits, so the load is that site's.
        await fireEvent.click(within(panel).getByTestId('haul-fit-where'));
        expect(screen.getByTestId('haul-fit-panel')).not.toBeVisible();
        const where = await screen.findByTestId('haul-where-panel');
        expect(where).toHaveAccessibleName(
          `Where to buy for A carrier load: Test Site ${small.site_name?.slice(-1)}, ${SYSTEM}`,
        );
        expect(
          within(where).getByTestId('haul-where-load-note'),
        ).toHaveTextContent(`For the site in the load: ${small.site_name}.`);
        // Both builds are counted on the page, but only the load's is asked about.
        expect(screen.getByTestId('haul-all')).toHaveTextContent(
          '2 of 2 builds',
        );
        expect(api.getHaulSellersTogether).toHaveBeenCalledTimes(1);
        expect(vi.mocked(api.getHaulSellersTogether).mock.calls[0][0]).toEqual([
          small.market_id,
        ]);
        expect(api.getHaulSellers).not.toHaveBeenCalled();
        void big;

        // The bar's own button goes back to what is being looked at.
        await fireEvent.click(screen.getByTestId('haul-where-open'));
        expect(screen.getByTestId('haul-where-panel')).toHaveAccessibleName(
          'Where to buy for Ticked builds',
        );
        expect(screen.queryByTestId('haul-where-load-note')).toBeNull();
      });

      it('has no such button when nothing has to be loaded', async () => {
        // What is aboard already covers the smaller site.
        const { small } = sizes(fillable([carrierOf(0)]));
        const aboard = Object.fromEntries(
          small.needs.goods.map((good) => [good.symbol, good.left]),
        );
        vi.mocked(api.getHaul).mockResolvedValue(
          fillable(
            [
              carrierOf(0, {
                counted_t: small.needs.left_t,
                capacity_t: small.needs.left_t + 5,
              }),
            ],
            { stock: { [IDS[0]]: aboard } },
          ),
        );
        render(HaulBoard);
        const panel = await open();
        expect(within(panel).getByTestId('haul-fit-result')).toHaveTextContent(
          'Nothing to load',
        );
        expect(within(panel).queryByTestId('haul-fit-where')).toBeNull();
      });

      it('ends at the carrier that was picked, also where there are two', async () => {
        localStorage.clear();
        theAccount.clear();
        const { small } = sizes(fillable([carrierOf(0)]));
        const room = { counted_t: 0, capacity_t: small.needs.left_t + 10 };
        vi.mocked(api.getHaul).mockResolvedValue(
          fillable([carrierOf(0, room), carrierOf(1, room)]),
        );
        vi.mocked(api.getHaulCarriers).mockResolvedValue({
          ready: true,
          carriers: [
            ['HR 3635', '1694121347427'],
            ['Shinrarta Dezhra', '3932277478106'],
          ].map(([system_name, system_id64], slot) => ({
            ...carrierOf(slot),
            system_id64,
            system_name,
            seen_at: ago(1),
          })) as never,
        });
        const found = JSON.parse(
          readFileSync(
            'cypress/fixtures/journeys/haul/where-to-buy.json',
            'utf8',
          ),
        );
        vi.mocked(api.getHaulSellersTogether).mockResolvedValue(
          found.within_150,
        );
        render(HaulBoard);
        const panel = await open();
        await fireEvent.click(
          within(panel).getByTestId(`haul-fit-carrier-${IDS[1]}`),
        );
        await fireEvent.click(within(panel).getByTestId('haul-fit-where'));
        const where = await screen.findByTestId('haul-where-panel');
        expect(
          await within(where).findByTestId('haul-bring-to'),
        ).toHaveTextContent(/ABC-012\s*Shinrarta Dezhra/u);
      });
    });

    describe('keyboard focus in the side panels', () => {
      // A real click puts focus on the button first; the test's click does
      // not, so the tests do.
      const press = async (testid: string): Promise<void> => {
        const button = screen.getByTestId(testid);
        button.focus();
        await fireEvent.click(button);
      };

      it('goes into a panel when it opens, and back to the button that opened it when it shuts', async () => {
        vi.mocked(api.getHaul).mockResolvedValue(fillable([carrierOf(0)]));
        render(HaulBoard);
        await screen.findByTestId('haul-table');
        for (const [opener, panel, close] of [
          ['haul-fit-open', 'haul-fit-panel', 'haul-fit-panel-close'],
          ['haul-where-open', 'haul-where-panel', 'haul-where-panel-close'],
        ]) {
          // Shut with its button.
          await press(opener);
          expect(await screen.findByTestId(panel)).toBeVisible();
          expect(screen.getByTestId(close)).toHaveFocus();
          await fireEvent.click(screen.getByTestId(close));
          expect(screen.getByTestId(panel)).not.toBeVisible();
          expect(screen.getByTestId(opener)).toHaveFocus();
          // Shut with Escape.
          await press(opener);
          expect(await screen.findByTestId(panel)).toBeVisible();
          await fireEvent.keyDown(window, { key: 'Escape' });
          expect(screen.getByTestId(panel)).not.toBeVisible();
          expect(screen.getByTestId(opener)).toHaveFocus();
        }
      });

      it('goes to the new panel, not back to the old button, when one panel replaces the other', async () => {
        vi.mocked(api.getHaul).mockResolvedValue(fillable([carrierOf(0)]));
        render(HaulBoard);
        await screen.findByTestId('haul-table');
        await press('haul-where-open');
        expect(await screen.findByTestId('haul-where-panel')).toBeVisible();
        await press('haul-fit-open');
        expect(await screen.findByTestId('haul-fit-panel')).toBeVisible();
        expect(screen.getByTestId('haul-where-panel')).not.toBeVisible();
        expect(screen.getByTestId('haul-fit-panel-close')).toHaveFocus();
        // And Escape goes back to the button that opened this one.
        await fireEvent.keyDown(window, { key: 'Escape' });
        expect(screen.getByTestId('haul-fit-open')).toHaveFocus();
      });

      it('stays where the person moved it when a panel shuts because another build was chosen', async () => {
        const answer = fillable([carrierOf(0)]);
        vi.mocked(api.getHaul).mockResolvedValue(answer);
        render(HaulBoard);
        await screen.findByTestId('haul-table');
        await press('haul-where-open');
        expect(await screen.findByTestId('haul-where-panel')).toBeVisible();
        const build = screen.getByTestId(
          `haul-build-${answer.builds[0].market_id}`,
        );
        build.focus();
        await fireEvent.click(build);
        expect(screen.getByTestId('haul-where-panel')).not.toBeVisible();
        expect(build).toHaveFocus();
      });
    });
  });

  describe('typing what is on the carrier', () => {
    const withCarrier = (): HaulAnswer => ({
      ...answerFor(257),
      carrier_total_t: 18_777,
      carrier_total_at: ago(1 / 24),
      carrier_counted_t: 0,
    });

    const typeBox = async (): Promise<HTMLElement> => {
      await fireEvent.click(await screen.findByTestId('haul-carrier-open'));
      return screen.getByTestId('haul-carrier-type');
    };

    it('is offered only once the carrier has been seen, and says how until then', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      expect(screen.queryByTestId('haul-carrier-type')).toBeNull();
      await fireEvent.click(screen.getByTestId('haul-carrier-open'));
      expect(screen.getByTestId('haul-carrier-unseen')).toHaveTextContent(
        'First open Carrier Management in the game with EDMC running.',
      );
    });

    it('keeps only what was changed, then asks the site again', async () => {
      const answer = withCarrier();
      const [top, second] = answer.together.goods;
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      vi.mocked(api.putCarrierStock).mockResolvedValue({
        saved: 2,
        at: new Date().toISOString(),
      });
      render(HaulBoard);
      const box = await typeBox();
      await fireEvent.input(
        within(box).getByTestId(`haul-carrier-type-${top.symbol}`),
        { target: { value: '1,200' } },
      );
      await fireEvent.input(
        within(box).getByTestId(`haul-carrier-type-${second.symbol}`),
        { target: { value: '0' } },
      );
      // Typed as it already stands (nothing on the carrier): not sent.
      const calls = vi.mocked(api.getHaul).mock.calls.length;
      await fireEvent.click(
        within(box).getByRole('button', { name: 'Save carrier figures' }),
      );
      await waitFor(() =>
        expect(api.putCarrierStock).toHaveBeenCalledWith([
          { symbol: top.symbol, tonnes: 1200 },
        ]),
      );
      await waitFor(() =>
        expect(vi.mocked(api.getHaul).mock.calls.length).toBeGreaterThan(calls),
      );
      expect(
        await screen.findByTestId('haul-carrier-type-done'),
      ).toHaveTextContent('Kept 2 figures.');
      // The boxes are empty again.
      expect(screen.getByTestId(`haul-carrier-type-${top.symbol}`)).toHaveValue(
        '',
      );
    });

    it('says what is wrong with a figure instead of sending it', async () => {
      const answer = withCarrier();
      const top = answer.together.goods[0];
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      render(HaulBoard);
      const box = await typeBox();
      const save = () =>
        fireEvent.click(
          within(box).getByRole('button', { name: 'Save carrier figures' }),
        );
      await save();
      expect(
        await screen.findByTestId('haul-carrier-type-problem'),
      ).toHaveTextContent('Nothing has been changed.');
      for (const bad of ['lots', '-5', '25,001', '12.5']) {
        await fireEvent.input(
          within(box).getByTestId(`haul-carrier-type-${top.symbol}`),
          { target: { value: bad } },
        );
        await save();
        expect(
          await screen.findByTestId('haul-carrier-type-problem'),
        ).toHaveTextContent(
          `from 0 to 25,000 t for: ${top.name ?? top.symbol}`,
        );
      }
      expect(api.putCarrierStock).not.toHaveBeenCalled();
    });

    it("shows the site's own words when it refuses", async () => {
      const answer = withCarrier();
      const top = answer.together.goods[0];
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      vi.mocked(api.putCarrierStock).mockRejectedValue(
        new ApiError(409, '/api/v1/haul/carrier/stock', {
          detail: 'Your carrier has not been seen yet.',
        }),
      );
      render(HaulBoard);
      const box = await typeBox();
      await fireEvent.input(
        within(box).getByTestId(`haul-carrier-type-${top.symbol}`),
        { target: { value: '10' } },
      );
      await fireEvent.click(
        within(box).getByRole('button', { name: 'Save carrier figures' }),
      );
      expect(
        await screen.findByTestId('haul-carrier-type-problem'),
      ).toHaveTextContent('Your carrier has not been seen yet.');
    });
  });

  describe('removing a build that was demolished in the game', () => {
    it("has a bin on each build's own card, with no need to open the build first", async () => {
      const answer = answerFor(257);
      const build = answer.builds[1];
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      render(HaulBoard);
      await showSystemOf(build);
      const card = screen.getByTestId(`haul-build-${build.market_id}`);
      const bin = screen.getByTestId(`haul-remove-${build.market_id}`);
      // Beside the card in its row, not inside the card's own button and not
      // under the goods table.
      expect(bin.closest('li')).toBe(card.closest('li'));
      expect(card.contains(bin)).toBe(false);
      expect(screen.getByTestId('haul-table').contains(bin)).toBe(false);
      expect(bin).toHaveAccessibleName(/^Remove .+ from my list$/u);
      expect(bin).toHaveAttribute('aria-expanded', 'false');
      // The builds are still added up: pressing the bin does not choose one.
      expect(card).toHaveAttribute('aria-pressed', 'false');
      // Nothing asks, and nothing can remove, until the bin is pressed.
      expect(screen.queryByTestId('haul-remove')).toBeNull();
      expect(screen.queryByTestId('haul-remove-yes')).toBeNull();
    });

    it('asks under the card first, and "Keep it" or Escape leaves the build alone', async () => {
      const answer = answerFor(257);
      const build = answer.builds[1];
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      render(HaulBoard);
      await showSystemOf(build);
      const bin = screen.getByTestId(`haul-remove-${build.market_id}`);
      await fireEvent.click(bin);
      const strip = await screen.findByTestId('haul-remove');
      expect(strip.closest('li')).toBe(bin.closest('li'));
      expect(bin).toHaveAttribute('aria-expanded', 'true');
      expect(strip).toHaveTextContent('from your list?');
      expect(strip).toHaveTextContent(
        'Use this if you demolished it. If you dock there again, it comes back.',
      );
      // The safe answer is the one in hand.
      await waitFor(() =>
        expect(screen.getByTestId('haul-remove-no')).toHaveFocus(),
      );
      await fireEvent.click(screen.getByTestId('haul-remove-no'));
      await waitFor(() =>
        expect(screen.queryByTestId('haul-remove')).toBeNull(),
      );
      await waitFor(() => expect(bin).toHaveFocus());
      // Escape shuts it too.
      await fireEvent.click(bin);
      await fireEvent.keyDown(await screen.findByTestId('haul-remove-no'), {
        key: 'Escape',
      });
      await waitFor(() =>
        expect(screen.queryByTestId('haul-remove')).toBeNull(),
      );
      expect(api.removeHaulBuild).not.toHaveBeenCalled();
      expect(screen.getByTestId(`haul-build-${build.market_id}`)).toBeTruthy();
    });

    it('takes two presses, removes that build on the site, and asks the site again', async () => {
      const answer = answerFor(257);
      const build = answer.builds[1];
      const [other] = answer.builds;
      const without: HaulAnswer = {
        ...answer,
        builds: [other],
        together: other.needs,
      };
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      vi.mocked(api.removeHaulBuild).mockImplementation(async (marketId) => {
        vi.mocked(api.getHaul).mockResolvedValue(without);
        return { market_id: marketId, removed_at: new Date().toISOString() };
      });
      render(HaulBoard);
      await showSystemOf(build);
      await fireEvent.click(
        screen.getByTestId(`haul-remove-${build.market_id}`),
      );
      expect(api.removeHaulBuild).not.toHaveBeenCalled();
      await fireEvent.click(await screen.findByTestId('haul-remove-yes'));
      await waitFor(() =>
        expect(api.removeHaulBuild).toHaveBeenCalledWith(build.market_id),
      );
      // The build is gone from the list, and the page is on what is left.
      await waitFor(() =>
        expect(
          screen.queryByTestId(`haul-build-${build.market_id}`),
        ).toBeNull(),
      );
      await showSystemOf(other);
      expect(screen.getByTestId(`haul-build-${other.market_id}`)).toBeTruthy();
      expect(screen.queryByTestId('haul-remove')).toBeNull();
      expect(screen.getByTestId('haul-left-total')).toHaveTextContent(
        `${other.needs.left_t.toLocaleString()} t`,
      );
    });

    it('says why when the site will not, and leaves the build listed', async () => {
      const answer = answerFor(257);
      const build = answer.builds[1];
      vi.mocked(api.getHaul).mockResolvedValue(answer);
      vi.mocked(api.removeHaulBuild).mockRejectedValue(
        new ApiError(503, `/api/v1/haul/builds/${build.market_id}`, {
          detail: 'Removing a build is not set up on the site yet.',
        }),
      );
      render(HaulBoard);
      await showSystemOf(build);
      await fireEvent.click(
        screen.getByTestId(`haul-remove-${build.market_id}`),
      );
      await fireEvent.click(await screen.findByTestId('haul-remove-yes'));
      expect(
        await screen.findByTestId('haul-remove-problem'),
      ).toHaveTextContent('Removing a build is not set up on the site yet.');
      expect(screen.getByTestId(`haul-build-${build.market_id}`)).toBeTruthy();
      // The button can be pressed again.
      expect(screen.getByTestId('haul-remove-yes')).not.toBeDisabled();
    });
  });

  describe('a build’s pace and a claim’s clock', () => {
    const [site, ship] = (journey as unknown as HaulAnswer).builds;
    const DAY_MS = 24 * 60 * 60 * 1000;
    /** The colonisation ship, read just now, in a system claimed 26 days ago. */
    const withClaim = (): HaulAnswer => ({
      ...(journey as unknown as HaulAnswer),
      builds: [
        { ...ship, read_at: ago(0) },
        { ...site, read_at: ago(1) },
      ],
      first_ports: [
        {
          system_id64: ship.system_id64!,
          system_name: ship.system_name,
          claimed_at: ago(26),
          first_port: 'building',
          due_at: new Date(Date.now() + 2 * DAY_MS).toISOString(),
        },
      ],
    });
    /** Deliveries of a share each, so many days ago. */
    const brought = (share: number, ...days: number[]) => ({
      market_id: ship.market_id,
      deliveries: days.map((day) => ({ at: ago(day), share })),
    });

    it('says when a build would be done, under its percentage, once it is chosen', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(withClaim());
      // A tenth is left, and a twentieth came in on each of three days.
      vi.mocked(api.getHaulPace).mockResolvedValue(brought(0.05, 3, 2, 1));
      render(HaulBoard);
      await showSystemOf(ship);
      // Several builds together have no pace.
      expect(api.getHaulPace).not.toHaveBeenCalled();
      await fireEvent.click(screen.getByTestId(`haul-build-${ship.market_id}`));
      const pace = await screen.findByTestId('build-pace');
      expect(screen.getByTestId('haul-now')).toContainElement(pace);
      expect(pace).toHaveTextContent(
        /^At the pace of your last evenings: done about \w+day$/,
      );
      expect(api.getHaulPace).toHaveBeenCalledExactlyOnceWith(
        ship.market_id,
        expect.any(AbortSignal),
      );
    });

    it('says when that is after the claim runs out, and nothing of too few deliveries', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(withClaim());
      vi.mocked(api.getHaulPace).mockResolvedValue(brought(0.01, 3, 2, 1));
      render(HaulBoard);
      await showSystemOf(ship);
      await fireEvent.click(screen.getByTestId(`haul-build-${ship.market_id}`));
      expect(await screen.findByTestId('build-pace')).toHaveTextContent(
        /done about \d+ \w+, after the claim runs out$/,
      );
      cleanup();
      vi.mocked(api.getHaulPace).mockClear();
      vi.mocked(api.getHaulPace).mockResolvedValue(brought(0.05, 2, 1));
      render(HaulBoard);
      await showSystemOf(ship);
      await fireEvent.click(screen.getByTestId(`haul-build-${ship.market_id}`));
      await waitFor(() => expect(api.getHaulPace).toHaveBeenCalled());
      expect(screen.queryByTestId('build-pace')).toBeNull();
    });

    it('shows a first port’s clock by its system, or beside its figures, and once', async () => {
      vi.mocked(api.getHaul).mockResolvedValue(withClaim());
      vi.mocked(api.getHaulPace).mockResolvedValue(brought(0.05));
      render(HaulBoard);
      await showSystemOf(ship);
      const group = screen.getByTestId(`haul-system-${ship.system_id64}`);
      expect(within(group).getByTestId('first-port-clock')).toHaveTextContent(
        '2 days left',
      );
      await fireEvent.click(screen.getByTestId(`haul-build-${ship.market_id}`));
      expect(screen.getAllByTestId('first-port-clock')).toHaveLength(1);
      expect(
        within(screen.getByTestId('haul-now')).getByTestId('first-port-clock'),
      ).toBeVisible();
      await showSystemOf(site);
      expect(screen.queryByTestId('first-port-clock')).toBeNull();
    });
  });

  it('says how to start when there are no builds', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({
      hold_size_t: null,
      hold_size_at: null,
      carrier_at: null,
      builds: [],
      together: { goods: [], left_t: 0, to_buy_t: 0, trips: null },
    });
    render(HaulBoard);
    expect(await screen.findByTestId('haul-empty')).toHaveTextContent(
      'No builds yet',
    );
    expect(screen.queryByTestId('haul-empty-claimed')).toBeNull();
    // The plugin is right there to download, with its keys.
    expect(await screen.findByTestId('plugin-download')).toHaveAttribute(
      'href',
      '/api/v1/plugin/download',
    );
    expect(screen.queryByTestId('haul-setup')).toBeNull();
  });

  it('says so while Haul is not ready on the site', async () => {
    vi.mocked(api.getHaul).mockRejectedValue(
      new ApiError(503, '/api/v1/haul', {
        detail: 'Haul is not ready on this site yet.',
      }),
    );
    render(HaulBoard);
    expect(await screen.findByTestId('haul-not-ready')).toBeTruthy();
  });

  it('says the site could not be reached rather than showing an error page', async () => {
    vi.mocked(api.getHaul).mockRejectedValue(
      new ApiError(
        530,
        '/api/v1/haul',
        '<!DOCTYPE html><html><body>Error 1033</body></html>',
      ),
    );
    render(HaulBoard);
    expect(await screen.findByTestId('haul-problem')).toHaveTextContent(
      'The site could not be reached. Try again in a minute.',
    );
  });

  describe('on a page left open, once the site answers no more', () => {
    const MINUTE = 60_000;
    const line = () => screen.queryByTestId('not-answered');
    const away = (why: unknown = new Error('network down')) => {
      vi.mocked(api.getHaul).mockRejectedValue(why);
      vi.mocked(api.getChanges).mockRejectedValue(why);
    };
    const there = () => {
      vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
      vi.mocked(api.getChanges).mockImplementation(fakeChanges.answer);
    };
    beforeEach(() => {
      vi.useFakeTimers({
        now: new Date(2026, 11, 24, 14, 2),
        toFake: ['Date', 'setInterval', 'clearInterval'],
      });
      vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
    });
    afterEach(() => {
      cleanup();
      vi.useRealTimers();
    });

    it('says since when after five minutes, keeps the figures, and takes it back', async () => {
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      away();
      // A new build of the site is away for less than that.
      await vi.advanceTimersByTimeAsync(3 * MINUTE);
      expect(line()).toBeNull();
      await vi.advanceTimersByTimeAsync(3 * 60 * MINUTE);
      expect(line()).toHaveTextContent(
        'ED-Finder has not answered since 14:02 today. What you see here is from then.',
      );
      expect(screen.getByTestId('haul-table')).toBeInTheDocument();
      expect((await axe.run(document.body)).violations).toEqual([]);
      there();
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(line()).toBeNull();
    });

    it('says nothing of the first questions after a sleep or a hidden tab', async () => {
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      // One is asked in vain as the computer goes to sleep, and two as it wakes.
      away();
      await vi.advanceTimersByTimeAsync(MINUTE / 2);
      vi.setSystemTime(Date.now() + 8 * 60 * MINUTE);
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(line()).toBeNull();
      there();
      await vi.advanceTimersByTimeAsync(MINUTE / 2);
      // It is still away, minutes later: that is said, with the last answer.
      away();
      vi.setSystemTime(Date.now() + 60 * MINUTE);
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(line()).toBeNull();
      await vi.advanceTimersByTimeAsync(2 * MINUTE);
      expect(line()).toHaveTextContent('ED-Finder has not answered since');
    });

    it('says at once that the sign-in has ended, with the way back in', async () => {
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      away(new ApiError(401, '/api/v1/haul', { detail: 'Sign-in required' }));
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(line()).toHaveTextContent(
        'Your sign-in has ended, so nothing here changes any more.',
      );
      expect(screen.getByTestId('haul-table')).toBeInTheDocument();
      await fireEvent.click(
        screen.getByRole('button', { name: 'Sign in again' }),
      );
      expect(auth.signIn).toHaveBeenCalledOnce();
    });

    it('does not go on saying that it could not be reached once it answers', async () => {
      render(HaulBoard);
      await screen.findByTestId('haul-table');
      vi.mocked(api.getHaul).mockRejectedValueOnce(new Error('network down'));
      await fireEvent.click(screen.getByTestId('haul-refresh'));
      await screen.findByTestId('haul-problem');
      fakeChanges.tell('haul');
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(screen.queryByTestId('haul-problem')).toBeNull();
    });
  });

  it('is there by itself once the site answers, when the very first question was not', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(api.getHaul).mockRejectedValueOnce(new Error('network down'));
    vi.mocked(api.getHaul).mockRejectedValueOnce(new ApiError(503, '', {}));
    vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
    // They came for Where to buy, and that is what it opens on.
    render(HaulBoard, { buy: 'together' });
    await screen.findByTestId('haul-problem');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(screen.getByTestId('haul-problem')).toHaveTextContent(
      'network down',
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(screen.getByTestId('haul-table')).toBeInTheDocument();
    expect(screen.queryByTestId('haul-problem')).toBeNull();
    await waitFor(() =>
      expect(screen.getByTestId('haul-where-panel')).toBeVisible(),
    );
    const asked = vi.mocked(api.getHaul).mock.calls.length;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(api.getHaul).toHaveBeenCalledTimes(asked);
  });

  it('asks no more once they have signed out with the first question unanswered', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(api.getHaul).mockRejectedValue(new Error('network down'));
    render(HaulBoard);
    await screen.findByTestId('haul-problem');
    (auth as typeof auth & { set: (value: AuthState) => void }).set({
      authenticated: false,
      loading: false,
      user: null,
      ownerClaimAvailable: false,
      error: null,
    });
    vi.mocked(api.getHaul).mockClear();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(api.getHaul).not.toHaveBeenCalled();
  });

  it('is there at a press of Try again too', async () => {
    vi.mocked(api.getHaul).mockRejectedValueOnce(new Error('network down'));
    vi.mocked(api.getHaul).mockResolvedValue(answerFor(257));
    render(HaulBoard);
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Try again' }),
    );
    expect(await screen.findByTestId('haul-table')).toBeInTheDocument();
  });

  it('asks nobody to sign in while the site does not say who is there', () => {
    (auth as typeof auth & { set: (value: AuthState) => void }).set({
      authenticated: false,
      loading: false,
      user: null,
      ownerClaimAvailable: false,
      error: 'HTTP 502',
    });
    render(HaulBoard);
    expect(screen.getByRole('status')).toHaveTextContent(
      'ED-Finder does not answer just now',
    );
    expect(screen.queryByText(/sign in/iu)).toBeNull();
  });

  it('asks a visitor to sign in, and asks the site nothing', async () => {
    (auth as typeof auth & { set: (value: AuthState) => void }).set({
      authenticated: false,
      loading: false,
      user: null,
      ownerClaimAvailable: false,
      error: null,
    });
    render(HaulBoard);
    expect(
      screen.getByRole('heading', { name: 'Sign in to see your builds' }),
    ).toBeTruthy();
    await waitFor(() => expect(api.getHaul).not.toHaveBeenCalled());
  });
});
