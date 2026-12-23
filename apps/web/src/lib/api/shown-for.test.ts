// Two members in one browser: every request says whose page it is from, and a
// refusal because somebody else is signed in has the tab ask who that is.
import { get } from 'svelte/store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseId64 } from '$lib/domain/id64';
import { auth } from '$lib/auth/auth';
import { getHaulSites, getSystemNotes, saveSystemNote } from './client';

const ONE = 'aaaaaaaa-0000-4000-8000-000000000001';
const TWO = 'bbbbbbbb-0000-4000-8000-000000000002';
const SYSTEM = parseId64('6131166483162');

/** The site: whose cookie the browser has, and what each request said. */
let cookie: string | null;
let asked: { path: string; whose: string | null }[];

const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

beforeEach(async () => {
  asked = [];
  cookie = ONE;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const request = input as Request;
    const path = new URL(request.url).pathname;
    const whose = request.headers.get('X-Signed-In-As');
    asked.push({ path, whose });
    if (path.endsWith('/auth/session'))
      return json({
        authenticated: cookie !== null,
        user: cookie && {
          account_id: cookie,
          commander_name: null,
          is_owner: false,
        },
        owner_claim_available: false,
      });
    if (whose && whose !== cookie)
      return json(
        { detail: 'Another member is signed in in this browser now.' },
        403,
        { 'X-Signed-In-As': 'somebody-else' },
      );
    return json({ sites: [], ready: true, notes: [], saved: true, now: null });
  });
  await auth.bootstrap();
  asked = [];
});
afterEach(() => vi.restoreAllMocks());

it('says whose page a request is from, once it is known', async () => {
  await getHaulSites();
  expect(asked.map(({ whose }) => whose)).toEqual([ONE]);
});

it('finds out who is there when the site says it is somebody else', async () => {
  cookie = TWO;
  await Promise.allSettled([getHaulSites(), getSystemNotes()]);
  await vi.waitFor(() => expect(get(auth).user?.account_id).toBe(TWO));
  // Two were refused, and who it is was asked once.
  expect(
    asked.filter(({ path }) => path.endsWith('/auth/session')),
  ).toHaveLength(1);
  asked = [];
  await getHaulSites();
  expect(asked.map(({ whose }) => whose)).toEqual([TWO]);
});

it('never saves a note one member wrote as the next one', async () => {
  cookie = TWO;
  await auth.bootstrap();
  asked = [];
  // Tried again later, by a page that is still the first member's.
  await expect(saveSystemNote(ONE, SYSTEM, 'Mine', '')).rejects.toMatchObject({
    status: 403,
  });
  expect(asked[0].whose).toBe(ONE);
});
