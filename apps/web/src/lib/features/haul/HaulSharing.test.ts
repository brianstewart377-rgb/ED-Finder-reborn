import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type {
  HaulAnswer,
  HaulBuild,
  HaulSellersAnswer,
  HaulSharedBuild,
  HaulSharing,
} from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { theRoutes } from '$lib/features/route/__fixtures__/the-routes';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { commanderShown } from '$lib/persistence/stores';
import HaulBoard from './HaulBoardTestHost.svelte';
import { togetherTable } from './haul';
import {
  broughtBy,
  isTold,
  onTheWay,
  problemText,
  readText,
  sharedWithText,
  tickedIds,
  typedTonnes,
} from './sharing';
import journey from '../../../../cypress/fixtures/journeys/haul/haul.json';
import whereToBuy from '../../../../cypress/fixtures/journeys/haul/where-to-buy.json';

vi.mock('$lib/api/client', async () => ({
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  bringAllToHaulBuild: vi.fn(),
  getHaul: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulPace: vi.fn(),
  putCarrierStock: vi.fn(),
  removeHaulBuild: vi.fn(),
  shareHaulBuild: vi.fn(),
  stopSharingHaulBuild: vi.fn(),
  tickSharedHaulBuild: vi.fn(),
  bringToHaulBuild: vi.fn(),
  getHaulSellers: vi.fn(),
  getHaulSellersTogether: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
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

const FRIEND = 'Test Commander Two';
const lately = new Date(Date.now() - 60 * 60 * 1000).toISOString();
const until = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

// The recorded answer's two real sites: the first is the member's own, the
// second is the friend's.
const [first, second] = (journey as unknown as HaulAnswer).builds;
const mine: HaulBuild = { ...first, read_at: lately };
const theirs: HaulSharedBuild = {
  ...second,
  read_at: lately,
  owner_name: FRIEND,
  read_by: FRIEND,
  helping: false,
};

function answerOf(
  own: HaulBuild[],
  shared: HaulSharedBuild[],
  more: Partial<HaulAnswer> = {},
): HaulAnswer {
  const counted = [...own, ...shared.filter((build) => build.helping)];
  return {
    ...(journey as unknown as HaulAnswer),
    claims_known: true,
    sharing_ready: true,
    builds: own,
    shared,
    together: { ...togetherTable(counted), delivered: [] },
    ...more,
  };
}

/** Opens the page, on one build of the list when one is given. */
async function open(answer: HaulAnswer, market?: number): Promise<void> {
  vi.mocked(api.getHaul).mockResolvedValue(answer);
  render(HaulBoard);
  await screen.findByTestId('haul-all');
  if (market === undefined) return;
  await fireEvent.click(
    screen.queryByTestId(`haul-shared-${market}`) ??
      screen.getByTestId(`haul-build-${market}`),
  );
}

const refused = (status: number, detail: string): ApiError =>
  new ApiError(status, '/api/v1/haul', { detail });

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  theAccount.clear();
  theRoutes.clear();
  commanderShown.hydrate();
  vi.mocked(api.getPluginKeys).mockResolvedValue([]);
  vi.mocked(api.getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [],
  });
  vi.mocked(api.getHaulPace).mockReturnValue(new Promise(() => {}));
  vi.mocked(api.getCarrierLink).mockResolvedValue({
    available: false,
    recently_signed_in: true,
    recent_seconds_left: 600,
    consent_version: 1,
    links: [],
  });
  vi.mocked(api.getHaulSellers).mockReturnValue(new Promise(() => {}));
  vi.mocked(api.getHaulSellersTogether).mockReturnValue(new Promise(() => {}));
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated: true,
    loading: false,
    user: {
      account_id: 'account-one',
      commander_name: 'Test Commander One',
      is_owner: false,
    },
    ownerClaimAvailable: false,
    error: null,
  });
});
afterEach(() => cleanup());

it('says what to load next, for each from their own carrier, and sends that way to EDMC in one press', async () => {
  const two = [
    { journal_fid: 'F1000061', commander_name: 'Test Commander One' },
    { journal_fid: 'F1000062', commander_name: 'Test Commander Two' },
  ];
  theRoutes.commanders = two;
  // The recorded carriers, with all of two of the build's goods aboard.
  const [composite, steel, ...rest] = mine.needs.goods;
  const [ofOne, ofTwo] = (journey as unknown as HaulAnswer).carriers!;
  const aboard = (good: typeof steel, on: string) => ({
    ...good,
    carrier: good.left,
    to_buy: 0,
    by_carrier: {
      [ofOne.carrier_id]: 0,
      [ofTwo.carrier_id]: 0,
      [on]: good.left,
    },
  });
  const goods = [
    aboard(composite, ofOne.carrier_id),
    aboard(steel, ofTwo.carrier_id),
    ...rest,
  ];
  const build = { ...mine, needs: { ...mine.needs, goods } };
  vi.mocked(api.getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [ofOne, ofTwo].map((one) => ({
      carrier_id: one.carrier_id,
      callsign: one.callsign,
      commander_name: one.commander_name,
      system_id64: '3932277478106',
      system_name: 'Shinrarta Dezhra',
      seen_at: lately,
    })),
  } as Awaited<ReturnType<typeof api.getHaulCarriers>>);
  await open(
    answerOf([build], [], {
      my_commanders: two,
      commanders: two.map((one, at) => ({
        ...one,
        hold_size_t: [784, 1_232][at],
        hold_size_at: lately,
      })),
    }),
  );
  const lines = within(
    await screen.findByRole('list', { name: 'To load for the next trip' }),
  );
  const [first, second] = lines.getAllByRole('listitem');
  expect(first).toHaveTextContent(
    `Load next, Test Commander One: ${composite.name} 784 t`,
  );
  expect(second).toHaveTextContent(
    `Load next, Test Commander Two: ${steel.name} 1,232 t`,
  );
  await fireEvent.click(
    await within(second).findByRole('button', { name: /^Load there/u }),
  );
  await waitFor(() => expect(theRoutes.routes).toHaveLength(1));
  const [sent] = theRoutes.routes;
  expect(sent.commander).toBe('F1000062');
  expect(sent.stops.map((stop) => stop.system)).toEqual([
    'Shinrarta Dezhra',
    build.system_name,
  ]);
});

it('opens on the build the address asks for, a friend’s or the member’s own', async () => {
  vi.mocked(api.getHaul).mockResolvedValue(answerOf([mine], [theirs]));
  for (const [build, testid] of [
    [theirs, `haul-shared-${theirs.market_id}`],
    [mine, `haul-build-${mine.market_id}`],
  ] as const) {
    render(HaulBoard, { build: String(build.market_id) });
    await waitFor(() =>
      expect(screen.getByTestId(testid)).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );
    // To look at, and nothing is pressed for them.
    for (const panel of screen.queryAllByTestId('haul-where-panel'))
      expect(panel).not.toBeVisible();
    expect(api.tickSharedHaulBuild).not.toHaveBeenCalled();
    cleanup();
  }
});

describe('sharing a build of your own', () => {
  it('is not offered until the site is ready for it, nor on all builds together', async () => {
    await open(
      answerOf([mine], [], { sharing_ready: false, shared: undefined }),
      mine.market_id,
    );
    expect(screen.queryByTestId('haul-share-open')).toBeNull();
    expect(screen.queryByText('Shared with me')).toBeNull();
    cleanup();
    // Two builds of their own, added up: it is not known which.
    await open(answerOf([mine, { ...second, read_at: lately }], []));
    expect(screen.queryByTestId('haul-share-open')).toBeNull();
    await fireEvent.click(screen.getByTestId(`haul-build-${mine.market_id}`));
    expect(screen.getByTestId('haul-share-open')).toHaveTextContent('Share');
    cleanup();
    // The only one there is needs no press.
    await open(answerOf([mine], []));
    expect(screen.getByTestId('haul-share-open')).toHaveTextContent('Share');
  });

  it('starts with nobody, says what the others will see, and shares with all members in one press', async () => {
    await open(answerOf([mine], []), mine.market_id);
    await fireEvent.click(screen.getByTestId('haul-share-open'));
    const panel = screen.getByTestId('haul-share-panel');
    expect(panel).toHaveTextContent(
      'They see the system, the site, what is still to deliver, and when you last docked there.',
    );
    expect(panel).toHaveTextContent(
      'Not your carrier, your ship, your other builds or where you are.',
    );
    expect(screen.getByTestId('haul-share-nobody')).toBeChecked();
    expect(api.shareHaulBuild).not.toHaveBeenCalled();

    // The names come before everyone: an arrow key chooses the next at once.
    expect(
      within(panel)
        .getAllByRole('radio')
        .map((one) => (one as HTMLInputElement).value),
    ).toEqual(['nobody', 'named', 'all']);
    const sharing: HaulSharing = { everyone: true, names: [] };
    vi.mocked(api.shareHaulBuild).mockImplementation(async () => {
      // Not switched off meanwhile, which would drop the keyboard's focus.
      expect(screen.getByTestId('haul-share-all')).toBeEnabled();
      vi.mocked(api.getHaul).mockResolvedValue(
        answerOf([{ ...mine, sharing }], []),
      );
      return sharing;
    });
    await fireEvent.click(screen.getByTestId('haul-share-all'));
    await waitFor(() =>
      expect(screen.getByTestId('haul-share-open')).toHaveTextContent(
        'Shared with all members',
      ),
    );
    expect(api.shareHaulBuild).toHaveBeenCalledWith(mine.market_id, {
      everyone: true,
    });
    expect(screen.getByTestId('haul-share-all')).toBeChecked();
    expect(screen.getByTestId('haul-share-said')).toHaveTextContent(
      'All members can see it now.',
    );
    // The card in the list says so too.
    expect(await screen.findByTestId('haul-shared-mark')).toHaveTextContent(
      'Shared with all members',
    );
  });

  it('stops sharing with all before a name is asked for, then takes names one at a time', async () => {
    let sharing: HaulSharing | null = { everyone: true, names: [] };
    const now = (): HaulAnswer => answerOf([{ ...mine, sharing }], []);
    vi.mocked(api.stopSharingHaulBuild).mockImplementation(async () => {
      sharing = null;
      vi.mocked(api.getHaul).mockResolvedValue(now());
    });
    vi.mocked(api.shareHaulBuild).mockImplementation(async (_, change) => {
      const names =
        'add' in change
          ? [...(sharing?.names ?? []), FRIEND]
          : (sharing?.names ?? []).filter(
              (name) => 'remove' in change && name !== change.remove,
            );
      const next = { everyone: false, names };
      sharing = names.length > 0 ? next : null;
      vi.mocked(api.getHaul).mockResolvedValue(now());
      return next;
    });
    await open(now(), mine.market_id);
    await fireEvent.click(screen.getByTestId('haul-share-open'));
    await fireEvent.click(screen.getByTestId('haul-share-named'));
    await screen.findByTestId('haul-share-none-named');
    expect(api.stopSharingHaulBuild).toHaveBeenCalledWith(mine.market_id);
    expect(screen.getByTestId('haul-share-open')).toHaveTextContent('Share');

    expect(screen.getByTestId('haul-share-add')).toBeDisabled();
    await fireEvent.input(screen.getByTestId('haul-share-name'), {
      target: { value: ` ${FRIEND.toLowerCase()} ` },
    });
    await fireEvent.click(screen.getByTestId('haul-share-add'));
    await waitFor(() =>
      expect(screen.getByTestId('haul-share-open')).toHaveTextContent(
        `Shared with ${FRIEND}`,
      ),
    );
    expect(api.shareHaulBuild).toHaveBeenCalledWith(mine.market_id, {
      add: FRIEND.toLowerCase(),
    });
    await waitFor(() =>
      expect(screen.getByTestId('haul-share-name')).toHaveValue(''),
    );

    const remove = screen.getByRole('button', {
      name: `Remove ${FRIEND}`,
    });
    // Not until the page has asked again.
    await waitFor(() => expect(remove).toBeEnabled());
    remove.focus();
    await fireEvent.click(remove);
    await screen.findByTestId('haul-share-none-named');
    // Its button is gone, and the focus is still in the panel.
    await waitFor(() =>
      expect(screen.getByTestId('haul-share-name')).toHaveFocus(),
    );
    expect(api.shareHaulBuild).toHaveBeenLastCalledWith(mine.market_id, {
      remove: FRIEND,
    });
    // Nobody is left, and the box for a name is still there.
    expect(screen.getByTestId('haul-share-named')).toBeChecked();
  });

  it('says why when the site will not, and never shows a choice that was not kept', async () => {
    vi.mocked(api.shareHaulBuild).mockRejectedValue(
      refused(409, 'Press Send past journals in the plugin once.'),
    );
    await open(answerOf([mine], []), mine.market_id);
    await fireEvent.click(screen.getByTestId('haul-share-open'));
    await fireEvent.click(screen.getByTestId('haul-share-all'));
    expect(await screen.findByTestId('haul-share-problem')).toHaveTextContent(
      'Press Send past journals in the plugin once.',
    );
    await waitFor(() =>
      expect(screen.getByTestId('haul-share-nobody')).toBeChecked(),
    );
    expect(screen.getByTestId('haul-share-all')).not.toBeChecked();
    expect(screen.getByTestId('haul-share-open')).toHaveTextContent('Share');
  });

  it("says whose docking the list is from when it was a helper's", async () => {
    await open(answerOf([{ ...mine, read_by: FRIEND }], []), mine.market_id);
    expect(screen.getByTestId('haul-now')).toHaveTextContent(
      new RegExp(`As of .+, by ${FRIEND}`, 'u'),
    );
    expect(
      screen.getByTestId(`haul-build-${mine.market_id}`),
    ).toHaveTextContent(`by ${FRIEND}`);
  });
});

it('leaves the next name alone when it is typed while the page asks again', async () => {
  vi.mocked(api.shareHaulBuild).mockResolvedValue({
    everyone: false,
    names: [FRIEND],
  });
  await open(answerOf([mine], []), mine.market_id);
  await fireEvent.click(screen.getByTestId('haul-share-open'));
  await fireEvent.click(screen.getByTestId('haul-share-named'));
  // The page's own question after the change is still under way.
  let answered = (): void => {};
  vi.mocked(api.getHaul).mockReturnValue(
    new Promise((resolve) => {
      answered = () => resolve(answerOf([mine], []));
    }),
  );
  const box = await screen.findByTestId('haul-share-name');
  await fireEvent.input(box, { target: { value: FRIEND } });
  await fireEvent.click(screen.getByTestId('haul-share-add'));
  await waitFor(() => expect(box).toHaveValue(''));
  await fireEvent.input(box, { target: { value: 'N' } });
  answered();
  await screen.findByText(`${FRIEND} can see it now.`);
  await waitFor(() =>
    expect(screen.getByTestId('haul-share-add')).toBeEnabled(),
  );
  expect(box).toHaveValue('N');
});

describe('a build shared with you', () => {
  it('stands apart from your own, says whose it is, and is in no sum until it is ticked', async () => {
    await open(answerOf([mine], [theirs]));
    const section = screen.getByRole('region', { name: 'Shared with me' });
    const card = within(section).getByTestId(`haul-shared-${theirs.market_id}`);
    expect(card).toHaveTextContent(`${FRIEND}'s build`);
    expect(card).toHaveTextContent('Judson Depot');
    expect(screen.queryByTestId(`haul-build-${theirs.market_id}`)).toBeNull();
    expect(section).toHaveTextContent('then see when you dock there');
    expect(screen.getByTestId('haul-all')).toHaveTextContent('1 of 1 build');
    // The site is not asked again: what it added up is right.
    expect(api.getHaul).toHaveBeenCalledTimes(1);

    vi.mocked(api.tickSharedHaulBuild).mockImplementation(async () => {
      vi.mocked(api.getHaul).mockResolvedValue(
        answerOf([mine], [{ ...theirs, helping: true }]),
      );
    });
    await fireEvent.click(
      screen.getByTestId(`haul-shared-tick-${theirs.market_id}`),
    );
    await waitFor(() =>
      expect(screen.getByTestId('haul-all')).toHaveTextContent('2 of 2 builds'),
    );
    expect(api.tickSharedHaulBuild).toHaveBeenCalledWith(
      theirs.market_id,
      true,
    );
    // It is not one that the commander switch hides.
    expect(screen.queryByTestId('haul-counted-elsewhere')).toBeNull();
    // Unticking one of the member's own asks for the sum with the shared one still in it.
    await fireEvent.click(screen.getByTestId(`haul-count-${mine.market_id}`));
    await waitFor(() =>
      expect(api.getHaul).toHaveBeenLastCalledWith(undefined, [
        theirs.market_id,
      ]),
    );
  });

  it('puts the tick back when the site could not keep it', async () => {
    vi.mocked(api.tickSharedHaulBuild).mockRejectedValue(
      refused(404, 'No such build is shared with you.'),
    );
    await open(answerOf([mine], [theirs]));
    const box = screen.getByTestId(`haul-shared-tick-${theirs.market_id}`);
    await fireEvent.click(box);
    expect(await screen.findByTestId('haul-shared-problem')).toHaveTextContent(
      'No such build is shared with you.',
    );
    expect(box).not.toBeChecked();
  });

  it('opens like any build, with Where to buy, and cannot be shared on or removed', async () => {
    await open(answerOf([mine], [theirs]), theirs.market_id);
    expect(screen.getByTestId('haul-whose-build')).toHaveTextContent(
      `${FRIEND}'s build.`,
    );
    expect(screen.getByTestId('haul-left-total')).toHaveTextContent(
      `${theirs.needs.left_t.toLocaleString()} t`,
    );
    expect(screen.queryByTestId('haul-share-open')).toBeNull();
    expect(screen.queryByTestId(`haul-remove-${theirs.market_id}`)).toBeNull();
    // Its pace would be worked out from the member's own dockings there alone.
    expect(api.getHaulPace).not.toHaveBeenCalledWith(
      theirs.market_id,
      expect.anything(),
    );
    await fireEvent.click(screen.getByTestId('haul-where-open'));
    expect(screen.getByTestId('haul-where-panel')).toHaveTextContent(
      'Judson Depot',
    );
  });

  it('is opened by itself for who has nothing of their own, and only as the page opens', async () => {
    const older = { ...theirs, market_id: 9, site_name: 'Womack Landing' };
    await open(answerOf([], [theirs, older]));
    expect(await screen.findByTestId('haul-whose-build')).toHaveTextContent(
      `${FRIEND}'s build.`,
    );
    expect(screen.getByTestId('haul-where-open')).toBeEnabled();
    // They look at the ticked ones: that stays, also when Haul asks again.
    await fireEvent.click(screen.getByTestId('haul-all'));
    await fireEvent.click(screen.getByTestId('haul-refresh'));
    await waitFor(() => expect(api.getHaul).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('haul-whose-build')).toBeNull();
    cleanup();
    // With a build of their own, or one ticked, the page is about those.
    for (const answer of [
      answerOf([mine], [theirs]),
      answerOf([], [{ ...theirs, helping: true }]),
    ]) {
      await open(answer);
      await screen.findByTestId('haul-table');
      expect(screen.queryByTestId('haul-whose-build')).toBeNull();
      cleanup();
    }
  });

  it('is asked of the friend by the name they have to type', async () => {
    vi.mocked(api.getHaul).mockResolvedValue(answerOf([], []));
    render(HaulBoard);
    const how = await screen.findByTestId('haul-empty-friend');
    expect(how).toHaveTextContent('press Share and add Test Commander One');
    expect(
      within(how).getByRole('button', { name: 'Copy Test Commander One' }),
    ).toBeVisible();
  });

  it('is all there is for a member with no build of their own, and Fill a carrier takes it once ticked', async () => {
    await open(answerOf([], [{ ...theirs, helping: true }]));
    expect(screen.queryByTestId('haul-empty')).toBeNull();
    await fireEvent.click(screen.getByTestId('haul-fit-open'));
    const panel = screen.getByTestId('haul-fit-panel');
    expect(panel).toHaveTextContent(`${theirs.system_name}: the ticked builds`);
    expect(panel).toHaveTextContent('Judson Depot');
  });
});

describe('who is bringing what', () => {
  const good = theirs.needs.goods[0];
  const row = (): HTMLElement =>
    within(screen.getByTestId('haul-table'))
      .getByText(good.name ?? '')
      .closest('tr')!;

  it('is said on the good, and your own can be taken back there', async () => {
    const bringing = [
      { symbol: good.symbol, who: FRIEND, tonnes: 90, until },
      { symbol: good.symbol, who: null, tonnes: 40, until },
    ];
    await open(answerOf([mine], [{ ...theirs, bringing }]), theirs.market_id);
    expect(row()).toHaveTextContent(`${FRIEND} is bringing 90 t`);
    expect(row()).toHaveTextContent('You are bringing 40 t');
    vi.mocked(api.bringToHaulBuild).mockImplementation(async () => {
      vi.mocked(api.getHaul).mockResolvedValue(
        answerOf([mine], [{ ...theirs, bringing: [bringing[0]] }]),
      );
    });
    // Only the member's own has the button.
    await fireEvent.click(screen.getByTestId('haul-take-back'));
    expect(api.bringToHaulBuild).toHaveBeenCalledWith(
      theirs.market_id,
      good.symbol,
      0,
    );
    await waitFor(() =>
      expect(row()).not.toHaveTextContent('You are bringing'),
    );
  });

  it('can be told on a shared build, up to what it still needs', async () => {
    vi.mocked(api.bringToHaulBuild).mockResolvedValue(undefined);
    await open(answerOf([mine], [theirs]), theirs.market_id);
    const say = screen.getByTestId('haul-bring-say');
    expect(say).toBeDisabled();
    await fireEvent.change(screen.getByTestId('haul-bring-good'), {
      target: { value: good.symbol },
    });
    const tonnes = screen.getByTestId('haul-bring-tonnes');
    for (const nothing of ['', '0', '-5', '1.5', 'lots']) {
      await fireEvent.input(tonnes, { target: { value: nothing } });
      expect(say).toBeDisabled();
    }
    await fireEvent.input(tonnes, { target: { value: '99,999' } });
    await fireEvent.click(say);
    await waitFor(() =>
      expect(api.bringToHaulBuild).toHaveBeenCalledWith(
        theirs.market_id,
        good.symbol,
        good.left,
      ),
    );
  });

  it('has no place on a build nobody else sees', async () => {
    await open(answerOf([mine], []), mine.market_id);
    expect(screen.queryByTestId('haul-bring')).toBeNull();
    cleanup();
    const sharing = { everyone: false, names: [FRIEND] };
    await open(answerOf([{ ...mine, sharing }], []), mine.market_id);
    expect(screen.getByTestId('haul-bring')).toBeVisible();
  });
});

describe('the stops sent to EDMC for a shared build', () => {
  // The recorded search is for the first site: here it is the friend's.
  const answer = whereToBuy.within_150 as unknown as HaulSellersAnswer;
  const shared: HaulSharedBuild = {
    ...theirs,
    ...first,
    read_at: lately,
    owner_name: FRIEND,
  };
  const own: HaulBuild = { ...second, read_at: lately };
  const goods = broughtBy(answer.stops, shared);
  const said = goods.map((one) => ({ ...one, who: null, until }));

  async function sent(market?: number, more = answerOf([own], [shared])) {
    vi.mocked(api.getHaulSellers).mockResolvedValue(answer);
    vi.mocked(api.getHaulSellersTogether).mockResolvedValue(answer);
    await open(more, market);
    await fireEvent.click(screen.getByTestId('haul-where-open'));
    await screen.findByTestId('haul-stops');
    // Not before they are sent.
    expect(screen.queryByTestId('haul-tell-others')).toBeNull();
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Send to EDMC' }),
    );
    await waitFor(() => expect(theRoutes.routes).toHaveLength(1));
  }

  // The orange key is Where to buy, or Fill a carrier where the top says that
  // one load of a carrier finishes the build: the recorded carrier has the
  // room for it. Either gives way to the stops.
  it.each<[string, string, Partial<HaulAnswer>]>([
    ['Where to buy', 'haul-where-open', { carriers: [] }],
    ['Fill a carrier', 'haul-fit-open', {}],
  ])(
    'take the place of %s as what the page is about, until the last is done',
    async (_, key, more) => {
      const where = () => screen.getByTestId(key);
      const told = answerOf([own], [shared], more);
      vi.mocked(api.getHaul).mockResolvedValue(told);
      const first = render(HaulBoard);
      await waitFor(() => expect(where()).toHaveClass('main'));
      first.unmount();
      await sent(shared.market_id, told);
      await waitFor(() => expect(where()).not.toHaveClass('main'));
      cleanup();
      const [all] = theRoutes.routes;
      // Left for planets, as in EDMC.
      const seen = (explored_at: string) =>
        vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
          system: { id64: '10477373803', name: 'Sol' },
          seen_at: explored_at,
          explored_at,
        });
      const after = (minutes: number) =>
        new Date(Date.parse(all.sent_at) + minutes * 60_000).toISOString();
      for (const [minutes, main] of [
        [60, true],
        [5, false],
      ] as const) {
        vi.mocked(api.getExobiologyLastSeen).mockClear();
        seen(after(minutes));
        render(HaulBoard);
        // The list is there, and who explored is known.
        await screen.findByTestId('route-box');
        await waitFor(() =>
          expect(api.getExobiologyLastSeen).toHaveBeenCalled(),
        );
        await vi.mocked(api.getExobiologyLastSeen).mock.results[0].value;
        await waitFor(() =>
          expect(where().classList.contains('main')).toBe(main),
        );
        cleanup();
      }
      theRoutes.routes = [{ ...all, done: all.stops.length }];
      render(HaulBoard);
      await waitFor(() => expect(where()).toHaveClass('main'));
    },
  );

  it('are what the member is bringing, told in one press', async () => {
    await sent(shared.market_id);
    const tell = await screen.findByTestId('haul-tell-others');
    expect(tell).toHaveTextContent(
      '15,661 t of 13 goods, with your name. It goes when you have delivered it, or after two days. It ticks the build too.',
    );
    vi.mocked(api.bringAllToHaulBuild).mockImplementation(async () => {
      vi.mocked(api.getHaul).mockResolvedValue(
        answerOf([own], [{ ...shared, helping: true, bringing: said }]),
      );
    });
    await fireEvent.click(
      within(tell).getByRole('button', {
        name: "Tell the others I'm bringing these",
      }),
    );
    expect(api.bringAllToHaulBuild).toHaveBeenCalledExactlyOnceWith(
      shared.market_id,
      goods,
    );
    await waitFor(() =>
      expect(tell).toHaveTextContent(
        /^The others see that you are bringing these\.$/u,
      ),
    );
  });

  it('say what the site said when it could not be kept', async () => {
    await sent(shared.market_id);
    vi.mocked(api.bringAllToHaulBuild).mockRejectedValue(
      refused(404, 'No such build is shared with you.'),
    );
    const tell = await screen.findByTestId('haul-tell-others');
    await fireEvent.click(within(tell).getByRole('button'));
    expect(await within(tell).findByRole('alert')).toHaveTextContent(
      'No such build is shared with you.',
    );
    expect(within(tell).getByRole('button')).toBeEnabled();
  });

  it('are offered for the only build that counts, and not where nobody would see it', async () => {
    const helping = { ...shared, helping: true };
    await sent(undefined, answerOf([], [helping]));
    expect(await screen.findByTestId('haul-tell-others')).toBeVisible();
    cleanup();
    theRoutes.clear();
    localStorage.clear();
    await sent(first.market_id, answerOf([mine], []));
    expect(screen.queryByTestId('haul-tell-others')).toBeNull();
  });

  it('count each good once, and no more than is still needed', () => {
    const [steel] = shared.needs.goods.filter((one) => one.symbol === 'steel');
    const stop = (symbol: string, tonnes: number) => ({
      goods: [{ symbol, tonnes }] as HaulSellersAnswer['stops'][0]['goods'],
    });
    const brought = broughtBy(
      [stop('steel', 4000), stop('steel', 1000), stop('water', 5)],
      shared,
    );
    expect(brought).toEqual([{ symbol: 'steel', tonnes: steel.left }]);
    const by = (who: string | null, tonnes: number) => ({
      bringing: [{ symbol: 'steel', who, tonnes, until }],
    });
    expect(isTold(brought, by(null, steel.left))).toBe(true);
    expect(isTold(brought, by(null, 10))).toBe(false);
    expect(isTold(brought, by(FRIEND, steel.left))).toBe(false);
    expect(isTold(brought, {})).toBe(false);
  });
});

describe('the words', () => {
  it('say who a build is shared with', () => {
    expect(sharedWithText(null)).toBeNull();
    expect(sharedWithText({ everyone: false, names: [] })).toBeNull();
    expect(sharedWithText({ everyone: true, names: [] })).toBe(
      'Shared with all members',
    );
    expect(sharedWithText({ everyone: false, names: ['A', 'B'] })).toBe(
      'Shared with 2 members',
    );
  });

  it('name who read the list only when it was somebody else', () => {
    expect(readText({ read_at: lately, read_by: null })).not.toContain('by');
    expect(readText({ read_at: lately, read_by: FRIEND })).toMatch(
      /, by Test Commander Two$/u,
    );
  });

  it('name the site when several builds are added up', () => {
    const bringing = [{ symbol: 'steel', who: FRIEND, tonnes: 5, until }];
    const lines = onTheWay([mine, { ...theirs, bringing }], true);
    expect(lines.get('steel')).toMatchObject([
      { site: 'Judson Depot', marketId: theirs.market_id, who: FRIEND },
    ]);
    expect(
      onTheWay([{ ...theirs, bringing }], false).get('steel'),
    ).toMatchObject([{ site: null }]);
  });

  it('take whole tonnes, and pass on what the site says', () => {
    expect(['1,200', ' 7 ', '0', '', '1.5', '1e3'].map(typedTonnes)).toEqual([
      1200,
      7,
      null,
      null,
      null,
      null,
    ]);
    expect(problemText(refused(404, 'No.'))).toBe('No.');
    expect(problemText(new ApiError(502, '/x', '<html>'))).toContain(
      'could not be reached',
    );
    expect(tickedIds(undefined)).toEqual([]);
  });
});
