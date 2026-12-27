// "Next stop in EDMC", the one key for it on every page. The systems are real;
// the two commanders are made up.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MyRoute, RouteStop } from '$lib/api/client';
import { commanderShown } from '$lib/persistence/stores';
import { ONE, theRoutes, TWO } from './__fixtures__/the-routes';
import NextInEdmcTestHost from './NextInEdmcTestHost.svelte';

vi.mock('$lib/api/client', async () => ({
  ...(await import('./__fixtures__/the-routes')).routesApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({ user: { account_id: 'account-a' } }) };
});

const STOP: RouteStop = {
  system_id64: '2106354862443',
  system: 'LP 634-1',
  words: 'Stratum Tectonicas on B 4',
};
const SHOP: RouteStop = {
  system_id64: '10477373803',
  system: 'Sol',
  market_id: 5,
  station: 'Test Port',
  goods: [{ symbol: 'steel', name: 'Steel', tonnes: 9 }],
};
const key = () => screen.findByRole('button', { name: /^Next stop in EDMC/u });
const words = () => document.body.textContent!.replace(/\s+/gu, ' ').trim();
const shopping = (more: Partial<MyRoute> = {}) =>
  theRoutes.has({ stops: [SHOP], commander: ONE.journal_fid, ...more });

beforeEach(() => {
  theRoutes.clear();
  theRoutes.commanders = [ONE];
  commanderShown.set('all');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('makes it the next stop with one press, and says when it is there', async () => {
  const card = vi.fn();
  document.body.addEventListener('click', card);
  render(NextInEdmcTestHost, { stop: STOP });
  expect(await key()).toHaveAccessibleName('Next stop in EDMC: LP 634-1');
  expect(await key()).toHaveClass('quiet');
  await fireEvent.click(await key());
  document.body.removeEventListener('click', card);
  // Nor does the card it is on open.
  expect(card).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(words()).toBe('Next in EDMC It is there within a minute.'),
  );
  expect(theRoutes.routes).toEqual([
    expect.objectContaining({
      kind: 'trip',
      done: 0,
      commander: ONE.journal_fid,
      stops: [{ ...STOP, put_in: true }],
    }),
  ]);
  const { violations } = await axe.run(document.body, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  expect(violations).toEqual([]);
});

it('says it as short as the key was where the row is full, and the rest in its hint', async () => {
  theRoutes.commanders = [ONE, TWO];
  render(NextInEdmcTestHost, {
    stop: STOP,
    commander: TWO.journal_fid,
    brief: true,
  });
  await fireEvent.click(await key());
  const more = 'For Test Commander Two. It is there within a minute.';
  const said = await screen.findByTitle(more);
  expect(said).toHaveRole('status');
  // What a screen reader says of it.
  expect(words()).toBe(`Next in EDMC ${more}`);
  expect(screen.getByText('Next in EDMC')).toHaveTextContent(/^Next in EDMC$/u);
  expect(screen.getByText(more)).toHaveClass('unseen');
});

it('says of one that is next already only that, and for whom where there are two', async () => {
  theRoutes.commanders = [ONE, TWO];
  theRoutes.has({ kind: 'trip', stops: [STOP], commander: TWO.journal_fid });
  render(NextInEdmcTestHost, { stop: STOP, commander: TWO.journal_fid });
  await waitFor(() =>
    expect(words()).toBe('Next in EDMC for Test Commander Two'),
  );
  cleanup();
  render(NextInEdmcTestHost, { stop: STOP });
  expect(await key()).toHaveAccessibleName(
    'Next stop in EDMC for Test Commander One: LP 634-1',
  );
});

it('is the large key on a phone where the page is for it, and there alone', async () => {
  const query = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => query),
  );
  const wide = () => document.querySelector('.large') !== null;
  render(NextInEdmcTestHost, { stop: STOP, main: true });
  await waitFor(async () => expect(await key()).toHaveClass('main'));
  expect(wide()).toBe(true);
  // The phone is turned.
  query.matches = false;
  query.dispatchEvent(new Event('change'));
  await waitFor(async () => expect(await key()).toHaveClass('quiet'));
  expect(wide()).toBe(false);
  cleanup();
  query.matches = true;
  render(NextInEdmcTestHost, { stop: STOP });
  expect(await key()).toHaveClass('quiet');
  expect(wide()).toBe(false);
});

it('asks nothing where the shopping waits, and asks first where it would go for good', async () => {
  theRoutes.canWait = [shopping().route_id];
  render(NextInEdmcTestHost, { stop: STOP });
  expect(await key()).toHaveAttribute(
    'title',
    'Your shopping waits, and is back after that.',
  );
  await fireEvent.click(await key());
  await waitFor(() => expect(words()).toMatch(/^Next in EDMC/u));
  cleanup();

  theRoutes.canWait = [];
  shopping();
  const sent = theRoutes.sent;
  render(NextInEdmcTestHost, { stop: STOP });
  await fireEvent.click(await key());
  expect(words()).toBe(
    'It takes the place of the stops you sent before. Send it Leave it',
  );
  const leave = screen.getByRole('button', { name: 'Leave it' });
  await waitFor(() => expect(leave).toHaveFocus());
  await fireEvent.click(leave);
  await waitFor(async () => expect(await key()).toHaveFocus());
  expect(theRoutes.sent).toBe(sent);
  await fireEvent.click(await key());
  await fireEvent.click(screen.getByRole('button', { name: 'Send it' }));
  await waitFor(() => expect(words()).toMatch(/^Next in EDMC/u));
  expect(theRoutes.routes[0].stops).toEqual([{ ...STOP, put_in: true }]);
});

it('is a few words in a sentence or a long table, and does the same', async () => {
  render(NextInEdmcTestHost, { stop: STOP, small: true });
  const words_ = await key();
  expect(words_).not.toHaveClass('kit-key');
  expect(words_).toHaveAccessibleName('Next stop in EDMC: LP 634-1');
  await fireEvent.click(words_);
  await waitFor(() => expect(words()).toMatch(/^Next in EDMC/u));
  expect(theRoutes.routes[0].stops).toEqual([{ ...STOP, put_in: true }]);
  cleanup();
  // For whom, where there are two of them.
  theRoutes.clear();
  theRoutes.commanders = [ONE, TWO];
  render(NextInEdmcTestHost, { stop: STOP, small: true });
  expect(await key()).toHaveAttribute(
    'title',
    'Stratum Tectonicas on B 4. For Test Commander One',
  );
});

it('says so where it could not be sent, and is not there where nothing can', async () => {
  render(NextInEdmcTestHost, { stop: STOP });
  vi.spyOn(theRoutes, 'has').mockImplementation(() => {
    throw new Error('no answer');
  });
  await fireEvent.click(await key());
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The site did not answer. Try again.',
  );
  expect(await key()).toBeEnabled();
  cleanup();
  theRoutes.ready = false;
  render(NextInEdmcTestHost, { stop: STOP });
  await new Promise((done) => setTimeout(done, 20));
  expect(screen.queryByRole('button')).toBeNull();
});
