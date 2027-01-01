// The next target on a phone beside the game: it goes to EDMC on the PC, one
// after another. The answer is the site's own for real systems
// (tests/test_exobiology.py holds the file to the code); the commander is made up.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type { ExobiologyTargets, MyRoute, RouteStop } from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { commanderShown } from '$lib/persistence/stores';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import ExobiologyBoard from './ExobiologyBoardTestHost.svelte';
import { forgetSearch } from './last-search';

vi.mock('$lib/api/client', async () => ({
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  autocompleteSystems: vi.fn(),
  getSystemNotes: vi.fn(),
  getMyRoute: vi.fn(),
  sendMyRoute: vi.fn(),
  ...(await import('$lib/features/trips-ahead/__fixtures__/the-trips'))
    .tripsApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const real = recorded as ExobiologyTargets;
const [FIRST, SECOND] = real.stops;
const ONE = { journal_fid: 'F1', commander_name: 'Test Commander One' };
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
let list: MyRoute | null;
let phone = true;
const routes = () => ({ routes: list ? [list] : [], commanders: [ONE] });

beforeEach(() => {
  localStorage.clear();
  commanderShown.hydrate();
  theAccount.clear();
  fakeChanges.begin('me');
  forgetSearch();
  list = null;
  phone = true;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone && query === '(max-width: 40rem)',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id: 'me', commander_name: null, is_owner: false },
  });
  vi.mocked(api.getExobiologyTargets).mockReset().mockResolvedValue(real);
  vi.mocked(api.getExobiologyLastSeen)
    .mockReset()
    .mockResolvedValue({
      system: real.start,
      place: real.places[real.start.id64],
      seen_at: new Date().toISOString(),
      source: 'plugin',
      longest_jump: { ly: 30, at: new Date().toISOString() },
    });
  vi.mocked(api.getMyRoute)
    .mockReset()
    .mockImplementation(async () => routes());
  vi.mocked(api.sendMyRoute)
    .mockReset()
    .mockImplementation(async (_, { stops, done = 0 }) => {
      list = {
        route_id: `${stops.length} ${stops[0].system}`,
        kind: 'trip',
        commander: ONE.journal_fid,
        stops: stops as RouteStop[],
        done,
        sent_at: new Date().toISOString(),
      };
      return routes();
    });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = () => screen.getByTestId('exo-next');
const key = (name: string | RegExp) =>
  within(card()).queryByRole('button', { name });
/** The key names the system once it is known that it can be sent. */
const TO_EDMC = /^Next stop in EDMC: /u;
const sent = () =>
  vi
    .mocked(api.sendMyRoute)
    .mock.lastCall![1].stops.map(({ system }) => system);
async function open(): Promise<void> {
  render(ExobiologyBoard);
  await screen.findByTestId('exo-table');
}

it('goes to EDMC in one press, and the one after it with Done', async () => {
  await open();
  await waitFor(() => expect(key(TO_EDMC)).not.toBeNull());
  // Nothing to copy: the game is not on the phone. Done is there without EDMC too.
  expect(screen.queryByTestId('exo-go')).toBeNull();
  expect(key('Done')).not.toBeNull();
  await fireEvent.click(key(TO_EDMC)!);
  expect(sent()).toEqual([FIRST.system.name]);
  await waitFor(() => expect(card()).toHaveTextContent('Next in EDMC'));
  await fireEvent.click(key('Done, send the next')!);
  // What is done is not still to come.
  expect(sent()).toEqual([SECOND.system.name]);
  await waitFor(() => expect(card()).toHaveTextContent('Next in EDMC'));
  expect(card()).toHaveTextContent(`Done with ${FIRST.system.name}.`);
  expect(Object.values(theAccount.has.me.planet!)).toEqual(
    FIRST.targets.map(() => 'done'),
  );
  await waitFor(() => expect(key('Done, send the next')).not.toBeNull());
});

// By itself: on a slow machine the check of a page takes seconds.
it('can be used by everybody', async () => {
  // A few of them: each has the same things on it.
  vi.mocked(api.getExobiologyTargets).mockResolvedValue({
    ...real,
    stops: real.stops.slice(0, 3),
  });
  await open();
  await waitFor(() => expect(key(TO_EDMC)).not.toBeNull());
  expect((await axe.run(document.body)).violations).toEqual([]);
});

it('goes before what is left of a trip, and so does the one after it', async () => {
  list = {
    route_id: '1',
    kind: 'trip',
    commander: ONE.journal_fid,
    stops: [{ system_id64: '10477373803', system: 'Sol' }],
    done: 0,
    sent_at: new Date().toISOString(),
  };
  await open();
  await waitFor(() => expect(key(TO_EDMC)).not.toBeNull());
  await fireEvent.click(key(TO_EDMC)!);
  await waitFor(() => expect(card()).toHaveTextContent('Next in EDMC'));
  expect(sent()).toEqual([FIRST.system.name, 'Sol']);
  await fireEvent.click(key('Done, send the next')!);
  expect(sent()).toEqual([FIRST.system.name, SECOND.system.name, 'Sol']);
  expect(vi.mocked(api.sendMyRoute).mock.lastCall![1].done).toBe(1);
});

it('goes on from one that EDMC has gone past, as they are there', async () => {
  await open();
  await waitFor(() => expect(key(TO_EDMC)).not.toBeNull());
  await fireEvent.click(key(TO_EDMC)!);
  await waitFor(() => expect(card()).toHaveTextContent('Next in EDMC'));
  list = { ...list!, done: 1 };
  fakeChanges.say('stops');
  await waitFor(() => expect(card()).not.toHaveTextContent('Next in EDMC'));
  expect(key(/^Next stop in EDMC/u)).toBeNull();
  await fireEvent.click(key('Done, send the next')!);
  expect(sent()[0]).toBe(SECOND.system.name);
});

it('does not send them to the system they are in: done there sends the one after', async () => {
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
    system: FIRST.system,
    place: real.places[FIRST.system.id64],
    seen_at: new Date().toISOString(),
    source: 'plugin',
    longest_jump: { ly: 30, at: new Date().toISOString() },
  });
  await open();
  await waitFor(() => expect(key('Done here, send the next')).not.toBeNull());
  expect(card()).toHaveTextContent('You are here');
  expect(card()).not.toHaveTextContent('Next target');
  expect(key(/^Next stop in EDMC/u)).toBeNull();
  expect(
    within(card()).getByRole('link', {
      name: `Life in this system: ${FIRST.system.name}`,
    }),
  ).toHaveAttribute('href', `/system?system=${FIRST.system.id64}#life`);
  await fireEvent.click(key('Done here, send the next')!);
  expect(sent()).toEqual([SECOND.system.name]);
  expect(card()).toHaveTextContent(`Done with ${FIRST.system.name}.`);
});

it('says where they are once: what else is said of it stands after the card', async () => {
  const after = () =>
    card().compareDocumentPosition(screen.getByTestId('exo-last-place')) ===
    Node.DOCUMENT_POSITION_FOLLOWING;
  await open();
  expect(card()).toHaveTextContent('Next target');
  expect(after()).toBe(false);
  cleanup();
  forgetSearch();
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
    system: FIRST.system,
    place: real.places[FIRST.system.id64],
    seen_at: new Date().toISOString(),
    source: 'plugin',
    longest_jump: { ly: 30, at: new Date().toISOString() },
  });
  await open();
  expect(card()).toHaveTextContent('You are here');
  expect(after()).toBe(true);
  expect(
    screen.getAllByTestId('exo-last-place').map((one) => one.textContent),
  ).toEqual([expect.stringContaining('Look from there')]);
  cleanup();
  // At a desk there is room, and nothing moves as they arrive.
  phone = false;
  forgetSearch();
  await open();
  expect(card()).toHaveTextContent('You are here');
  expect(after()).toBe(false);
});

it('is still to be sent where it only comes later in a trip', async () => {
  await open();
  await waitFor(() => expect(key(TO_EDMC)).not.toBeNull());
  await fireEvent.click(key(TO_EDMC)!);
  await waitFor(() => expect(card()).toHaveTextContent('Next in EDMC'));
  const [itself] = list!.stops;
  list = {
    ...list!,
    stops: [{ system_id64: '10477373803', system: 'Sol' }, itself],
  };
  fakeChanges.say('stops');
  await waitFor(() => expect(card()).not.toHaveTextContent('Next in EDMC'));
  // Nobody has been there: it is not done, and it can come first.
  expect(key('Done, send the next')).toBeNull();
  await fireEvent.click(key(TO_EDMC)!);
  expect(sent()).toEqual([FIRST.system.name, 'Sol']);
});

it('says nothing of the one after it where the site did not answer', async () => {
  await open();
  await waitFor(() => expect(key(TO_EDMC)).not.toBeNull());
  await fireEvent.click(key(TO_EDMC)!);
  await waitFor(() => expect(card()).toHaveTextContent('Next in EDMC'));
  vi.mocked(api.sendMyRoute).mockRejectedValue(new Error('no answer'));
  await fireEvent.click(key('Done, send the next')!);
  await waitFor(() =>
    expect(card()).toHaveTextContent('The site did not answer. Try again.'),
  );
  expect(card()).not.toHaveTextContent('Next in EDMC');
  expect(key(/^Next stop in EDMC/u)).toBeEnabled();
});

it('does not change its key while the stops are asked for', async () => {
  const answers: ((now: ReturnType<typeof routes>) => void)[] = [];
  vi.mocked(api.getMyRoute).mockReturnValue(
    new Promise((done) => void answers.push(done)),
  );
  await open();
  expect(screen.queryByTestId('exo-go')).toBeNull();
  expect(key('Next stop in EDMC')).toBeDisabled();
  answers[0](routes());
  await waitFor(() => expect(key(TO_EDMC)).toBeEnabled());
});

it('copies as before at a desk, and where stops cannot be sent', async () => {
  phone = false;
  await open();
  // The page knows that stops can be sent: "Fly these tonight" is there.
  await screen.findByRole('button', { name: /^Fly these \d+ tonight/u });
  expect(screen.getByTestId('exo-go')).toHaveTextContent('Copy next target');
  expect(key(/^Next stop in EDMC/u)).toBeNull();
  cleanup();
  phone = true;
  vi.mocked(api.getMyRoute).mockResolvedValue(undefined);
  forgetSearch();
  await open();
  expect(await screen.findByTestId('exo-go')).toHaveTextContent(
    'Copy next target',
  );
  expect(key(/^Next stop in EDMC/u)).toBeNull();
});
