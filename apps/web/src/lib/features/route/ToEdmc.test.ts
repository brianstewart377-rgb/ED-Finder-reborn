// "Send to EDMC", for whom, and what it says once they are sent. The systems are
// real; the two commanders are made up.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MyRoute, RouteStop } from '$lib/api/client';
import { commanderShown } from '$lib/persistence/stores';
import { ONE, theRoutes, TWO } from './__fixtures__/the-routes';
import ToEdmcTestHost from './ToEdmcTestHost.svelte';

vi.mock('$lib/api/client', async () => ({
  ...(await import('./__fixtures__/the-routes')).routesApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({ user: { account_id: 'account-a' } }) };
});

const STOPS: RouteStop[] = [
  { system_id64: '164098653', system: 'Achenar' },
  { system_id64: '10477373803', system: 'Sol' },
];
const OTHERS: RouteStop[] = [
  { system_id64: '2106354862443', system: 'LP 634-1' },
];

const whole = () =>
  document
    .querySelector('[data-to-edmc]')!
    .textContent!.replaceAll(/\s+/gu, ' ')
    .trim();
const button = (name: string) => screen.findByRole('button', { name });
const press = async (name: string) => fireEvent.click(await button(name));
/** Whose lists there are, by the first system of each. */
const lists = () =>
  Object.fromEntries(
    theRoutes.routes.map((one) => [one.commander, one.stops[0].system]),
  );

beforeEach(() => {
  theRoutes.clear();
  commanderShown.set('all');
});
afterEach(cleanup);

describe('with one commander', () => {
  it('sends them with one press, and names nobody', async () => {
    theRoutes.commanders = [ONE];
    render(ToEdmcTestHost, { stops: STOPS });
    await button('Send to EDMC');
    expect(whole()).toBe('Send to EDMC One at a time.');
    await press('Send to EDMC');
    await waitFor(() =>
      expect(whole()).toMatch(/^In EDMC: stop 1 of 2 is next\./u),
    );
    expect(lists()).toEqual({ [ONE.journal_fid]: 'Achenar' });
  });

  it('says before stops are sent that a trip waits for them, and at which stop', async () => {
    theRoutes.commanders = [ONE];
    const trip = theRoutes.has({
      kind: 'trip',
      stops: [...OTHERS, ...STOPS],
      done: 1,
      commander: ONE.journal_fid,
    });
    theRoutes.canWait = [trip.route_id];
    render(ToEdmcTestHost, { stops: STOPS, kind: 'buying' });
    await button('Send to EDMC');
    expect(whole()).toContain(
      'Your trip waits at stop 2 of 3, and is back when these are done.',
    );
    expect(whole()).not.toContain('is not.');
    cleanup();
    // A claim that shopping waits behind: only one of them can wait.
    theRoutes.waiting = [
      {
        commander: ONE.journal_fid,
        kind: 'buying',
        done: 1,
        stops: 4,
        behind: [],
      },
    ];
    render(ToEdmcTestHost, { stops: STOPS, kind: 'buying' });
    await button('Send to EDMC');
    expect(whole()).toContain(
      'Your trip waits at stop 2 of 3, and is back when these are done. The shopping that waits behind it is not.',
    );
  });

  it('says before a trip is sent that the shopping goes, and what waits behind a stop too', async () => {
    theRoutes.commanders = [ONE];
    const { journal_fid: commander } = ONE;
    const shop = theRoutes.has({ kind: 'buying', stops: OTHERS, commander });
    theRoutes.canWait = [shop.route_id];
    render(ToEdmcTestHost, { stops: STOPS });
    await button('Send to EDMC');
    expect(whole()).toContain('In the place of the stops you sent before.');
    cleanup();
    theRoutes.has({ kind: 'trip', stops: OTHERS, commander });
    theRoutes.waiting = [
      { commander, kind: 'buying', done: 1, stops: 4, behind: [] },
    ];
    render(ToEdmcTestHost, { stops: STOPS });
    await button('Send to EDMC');
    expect(whole()).toContain(
      'In the place of the trip you sent before, and of your shopping that waits.',
    );
  });

  it('does the same on a site with one list for all of them', async () => {
    theRoutes.has({ stops: OTHERS });
    render(ToEdmcTestHost, { stops: STOPS });
    await button('Send to EDMC');
    expect(whole()).toContain('In the place of the stops you sent before.');
    await press('Send to EDMC');
    await waitFor(() => expect(whole()).toContain('In EDMC: stop 1 of 2'));
    expect(theRoutes.routes).toHaveLength(1);
  });
});

describe('with two commanders', () => {
  beforeEach(() => {
    // The second flew last.
    theRoutes.commanders = [TWO, ONE];
  });

  it('has a key for each with All, whoever flew last first, with where theirs stands', async () => {
    theRoutes.has({ stops: OTHERS, commander: ONE.journal_fid });
    render(ToEdmcTestHost, { stops: STOPS });
    const first = await button('Send to Test Commander Two');
    const second = await button('Send to Test Commander One');
    expect(screen.getAllByTestId('edmc-for')).toEqual([first, second]);
    expect(first).toHaveClass('main');
    expect(second).toHaveClass('quiet');
    expect(second.parentElement).toHaveTextContent(
      'In the place of the stops you sent before.',
    );
    expect(first.parentElement).not.toHaveTextContent('In the place of');
    expect(screen.queryByText('For whom?')).toBeNull();
    const { violations } = await axe.run(document.body, {
      rules: {
        'color-contrast': { enabled: false },
        region: { enabled: false },
      },
    });
    expect(violations).toEqual([]);
    await fireEvent.click(first);
    await waitFor(() =>
      expect(whole()).toMatch(/^Test Commander Two: stop 1 of 2 is next\./u),
    );
    // The first one's stay, and these can go to them too.
    expect(lists()).toEqual({
      [ONE.journal_fid]: 'LP 634-1',
      [TWO.journal_fid]: 'Achenar',
    });
    await press('Send to Test Commander One too');
    await waitFor(() =>
      expect(screen.getAllByTestId('edmc-sent')).toHaveLength(2),
    );
    expect(lists()[ONE.journal_fid]).toBe('Achenar');
  });

  it('says that a list of nobody’s goes too, whoever they are sent to', async () => {
    theRoutes.has({ stops: OTHERS });
    render(ToEdmcTestHost, { stops: STOPS });
    await button('Send to Test Commander One');
    expect(
      screen.getAllByText('In the place of the stops you sent before.'),
    ).toHaveLength(2);
    await press('Send to Test Commander One');
    await waitFor(() => expect(lists()).toEqual({ F1000061: 'Achenar' }));
  });

  it('closes the question with Escape, and nothing is sent', async () => {
    commanderShown.set(ONE.journal_fid);
    render(ToEdmcTestHost, { stops: STOPS });
    await press('For another commander');
    // The keyboard is on the first of them.
    await waitFor(async () =>
      expect(await button('Test Commander Two')).toHaveFocus(),
    );
    await fireEvent.keyDown(await button('Test Commander Two'), {
      key: 'Escape',
    });
    expect(screen.queryByText('For whom?')).toBeNull();
    expect(theRoutes.sent).toBe(0);
  });

  it('sends to the one who is picked for the whole site, or to the other when asked', async () => {
    commanderShown.set(ONE.journal_fid);
    render(ToEdmcTestHost, { stops: STOPS });
    await button('Send to EDMC');
    expect(whole()).toContain('For Test Commander One.');
    await press('For another commander');
    await press('Test Commander Two');
    await waitFor(() => expect(lists()).toEqual({ F1000062: 'Achenar' }));
    cleanup();
    theRoutes.routes = [];
    render(ToEdmcTestHost, { stops: STOPS });
    await press('Send to EDMC');
    await waitFor(() => expect(lists()).toEqual({ F1000061: 'Achenar' }));
  });

  it('moves and takes off the list of the one it is pressed for', async () => {
    theRoutes.has({ stops: STOPS, commander: ONE.journal_fid });
    theRoutes.has({ stops: STOPS, commander: TWO.journal_fid });
    render(ToEdmcTestHost, { stops: STOPS });
    await press('Next stop: Test Commander One');
    await waitFor(() =>
      expect(whole()).toContain('Test Commander One: stop 2 of 2 is next.'),
    );
    expect(whole()).toContain('Test Commander Two: stop 1 of 2 is next.');
    await press('Take it off: Test Commander Two');
    await waitFor(() => expect(lists()).toEqual({ F1000061: 'Achenar' }));
  });

  it('sends the changes to whom has the list they are changes of, from where they are', async () => {
    theRoutes.has({
      stops: [...STOPS, ...OTHERS],
      done: 1,
      commander: ONE.journal_fid,
    });
    render(ToEdmcTestHost, {
      stops: STOPS,
      again: ({ done }) => ({ stops: STOPS, done }),
    });
    await button('Send the changes to EDMC');
    expect(whole()).toContain(
      'For Test Commander One. You changed it since you sent it.',
    );
    await press('Send the changes to EDMC');
    await waitFor(() =>
      expect(whole()).toContain('Test Commander One: stop 2 of 2 is next.'),
    );
    expect(theRoutes.routes).toHaveLength(1);
  });

  it('names nobody for a list from before, which goes with the next that is sent', async () => {
    theRoutes.has({ stops: STOPS });
    render(ToEdmcTestHost, { stops: STOPS });
    await waitFor(() =>
      expect(whole()).toMatch(/^In EDMC: stop 1 of 2 is next\./u),
    );
    expect(screen.queryByTestId('edmc-too')).toBeNull();
  });
});

describe('with a place to sell put among them from another page', () => {
  const SELL = {
    system_id64: '3932277478106',
    system: 'Shinrarta Dezhra',
    words: 'Sell samples at Test Port',
  };
  /** As a trip's page has it: a stop of its own list is one of these. */
  const part = (route: MyRoute): MyRoute => {
    const own = (one: RouteStop) => one.words !== SELL.words;
    return {
      ...route,
      stops: route.stops.filter(own),
      done: route.stops.slice(0, route.done).filter(own).length,
    };
  };

  it('names that one while it is what EDMC shows, so that Next stop does what it says', async () => {
    theRoutes.has({ stops: [STOPS[0], SELL, STOPS[1]], done: 1 });
    render(ToEdmcTestHost, { stops: STOPS, part });
    await waitFor(() =>
      expect(whole()).toMatch(
        /^In EDMC: Shinrarta Dezhra is next, then stop 2 of 2\./u,
      ),
    );
    await press('Next stop');
    await waitFor(() =>
      expect(whole()).toMatch(/^In EDMC: stop 2 of 2 is next\./u),
    );
  });

  it('does so after the last of them too', async () => {
    theRoutes.has({ stops: [...STOPS, SELL], done: 2 });
    render(ToEdmcTestHost, { stops: STOPS, part });
    await waitFor(() =>
      expect(whole()).toMatch(/^In EDMC: Shinrarta Dezhra is next\./u),
    );
    await press('Done');
    await waitFor(() => expect(whole()).toMatch(/^In EDMC: all done\./u));
  });
});

it('offers nothing to a site that has no place for stops yet', async () => {
  theRoutes.ready = false;
  render(ToEdmcTestHost, { stops: STOPS });
  await new Promise((done) => setTimeout(done, 20));
  expect(document.querySelector('[data-to-edmc]')).toBeNull();
});
