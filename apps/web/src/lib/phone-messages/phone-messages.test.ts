// Messages on a phone: the panel on Account, what it asks of the browser, and the
// worker that shows a message. The browser's push parts are stand-ins; the site's
// answers are the shape of its own (tests/test_member_phones.py).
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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type { MemberPhone, MemberPhones, NewPhone } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import PhoneMessages from './PhoneMessages.svelte';
import { sayStillHere } from './still-here';
import {
  knownBy,
  leaveThisPhone,
  switchOffHere,
  switchOffSignedOut,
} from './this-phone';

vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({ user: null }) };
});
vi.mock('$lib/api/client', () => ({
  getMemberPhones: vi.fn(),
  addMemberPhone: vi.fn(),
  changeMemberPhone: vi.fn(),
  removeMemberPhone: vi.fn(),
  leaveMemberPhone: vi.fn(),
  openedOnMemberPhone: vi.fn(async () => {}),
  testMemberPhone: vi.fn(),
}));

const TOUCH = '(pointer: coarse)';
const APP = '(display-mode: standalone)';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const FIREFOX =
  'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0';
/** 65 bytes, as the site's public half is. */
const SITE_KEY = `BA${'A'.repeat(85)}`;
const ADDRESS = 'https://fcm.googleapis.com/fcm/send/made-up';

/** The phone's own side: what it was asked, and what it has. */
const phone = {
  permission: 'default' as NotificationPermission,
  says: 'granted' as NotificationPermission,
  has: null as { endpoint: string; key: ArrayBuffer } | null,
  registered: false,
  next: 1,
  hear: new Set<(event: MessageEvent) => void>(),
};
const subscription = () =>
  phone.has && {
    endpoint: phone.has.endpoint,
    options: { applicationServerKey: phone.has.key },
    toJSON: () => ({
      endpoint: phone.has!.endpoint,
      keys: { p256dh: 'the-key=', auth: 'the-secret==' },
    }),
    unsubscribe: async () => {
      phone.has = null;
      return true;
    },
  };
const pushManager = {
  getSubscription: async () => subscription(),
  subscribe: vi.fn(
    async (how: {
      applicationServerKey: Uint8Array;
      userVisibleOnly: true;
    }) => {
      phone.has = {
        endpoint: `${ADDRESS}-${phone.next++}`,
        key: how.applicationServerKey.slice().buffer as ArrayBuffer,
      };
      return subscription();
    },
  ),
};
const registration = {
  pushManager,
  unregister: async () => {
    phone.registered = false;
    return true;
  },
};
const comes = (mark: string) =>
  phone.hear.forEach((hear) =>
    hear(new MessageEvent('message', { data: { phoneMessage: mark } })),
  );

function browserIs(agent: string, ...queries: string[]): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: queries.includes(query),
  }));
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
}
function canHaveMessages(): void {
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', {
    get permission() {
      return phone.permission;
    },
    requestPermission: vi.fn(async () => (phone.permission = phone.says)),
  });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      ready: Promise.resolve(registration),
      register: vi.fn(async () => {
        phone.registered = true;
        return registration;
      }),
      getRegistration: async () =>
        phone.registered ? registration : undefined,
      addEventListener: (_: string, hear: () => void) => phone.hear.add(hear),
      removeEventListener: (_: string, hear: () => void) =>
        phone.hear.delete(hear),
    },
  });
}

/** What the site has. */
let there: MemberPhone[] = [];
async function kept(made: Partial<NewPhone> & { push_address: string }) {
  return {
    phone_id: `id-${made.push_address.at(-1)}`,
    name: 'My phone',
    carrier: true,
    claim: true,
    says_little: false,
    ...made,
    added_at: '2026-12-27T10:00:00Z',
    signed_in: true,
    reached_at: null,
    through: 'Google',
    known_by: await knownBy(made.push_address),
    push_address: undefined,
    phone_key: undefined,
    phone_secret: undefined,
  } as MemberPhone;
}

const panel = () => screen.getByTestId('phone-messages');
const key = (name: string | RegExp) =>
  within(panel()).getByRole('button', { name });
const tick = (name: string | RegExp) =>
  within(panel()).getByRole<HTMLInputElement>('checkbox', { name });
async function open(): Promise<void> {
  render(PhoneMessages);
  await answered();
}
/** Its frame is there before the site has answered. */
const answered = () =>
  waitFor(() => expect(panel().querySelector('.waiting')).toBeNull());
async function openAndOn(): Promise<void> {
  await open();
  await fireEvent.click(key('On'));
  await screen.findByRole('button', { name: 'Send me a test' });
}
const nothingWrong = async () =>
  expect((await axe.run(document.body)).violations).toEqual([]);

beforeEach(() => {
  Object.assign(phone, {
    permission: 'default',
    says: 'granted',
    has: null,
    registered: false,
    next: 1,
  });
  phone.hear.clear();
  pushManager.subscribe.mockClear();
  there = [];
  browserIs(ANDROID, TOUCH);
  canHaveMessages();
  vi.mocked(api.getMemberPhones)
    .mockReset()
    .mockImplementation(async () => ({
      ready: true,
      site_key: SITE_KEY,
      phones: [...there],
    }));
  vi.mocked(api.addMemberPhone)
    .mockReset()
    .mockImplementation(async (made) => {
      const one = await kept(made);
      there = [...there.filter((old) => old.known_by !== one.known_by), one];
      return one;
    });
  vi.mocked(api.changeMemberPhone)
    .mockReset()
    .mockImplementation(async (id, wanted) => {
      there = there.map((one) =>
        one.phone_id === id ? { ...one, ...wanted } : one,
      );
      return there.find((one) => one.phone_id === id)!;
    });
  vi.mocked(api.removeMemberPhone)
    .mockReset()
    .mockImplementation(async (id) => {
      there = there.filter((one) => one.phone_id !== id);
    });
  vi.mocked(api.leaveMemberPhone).mockReset().mockResolvedValue();
  vi.mocked(api.testMemberPhone)
    .mockReset()
    .mockResolvedValue({ outcome: 'taken', mark: 'test-1' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(navigator, 'standalone');
});

describe('on a phone', () => {
  it('asks for nothing until On is pressed, and then has both kinds', async () => {
    await open();
    expect(phone).toMatchObject({ permission: 'default', registered: false });
    expect(panel()).toHaveTextContent('Messages on this phone');
    await nothingWrong();
    await fireEvent.click(key('On'));
    await screen.findByRole('button', { name: 'Send me a test' });
    expect(api.addMemberPhone).toHaveBeenCalledExactlyOnceWith({
      push_address: `${ADDRESS}-1`,
      phone_key: 'the-key',
      phone_secret: 'the-secret',
      name: 'Android, Chrome',
      carrier: true,
      claim: true,
      says_little: false,
    });
    expect(pushManager.subscribe.mock.calls[0][0]).toMatchObject({
      userVisibleOnly: true,
    });
    expect(
      pushManager.subscribe.mock.calls[0][0].applicationServerKey,
    ).toHaveLength(65);
    expect(tick(/carrier/)).toBeChecked();
    expect(tick(/claim/)).toBeChecked();
    expect(tick(/ED-Finder has news/)).not.toBeChecked();
    await nothingWrong();
  });

  it('changes what comes, and Off takes the phone away on both sides', async () => {
    await openAndOn();
    // Two ticks right after each other: neither undoes the other.
    void fireEvent.click(tick(/claim/));
    void fireEvent.click(tick(/ED-Finder has news/));
    await waitFor(() =>
      expect(there[0]).toMatchObject({
        name: 'Android, Chrome',
        carrier: true,
        claim: false,
        says_little: true,
      }),
    );
    // One that the site does not take is not shown as taken.
    vi.mocked(api.changeMemberPhone).mockRejectedValueOnce(new Error('away'));
    await fireEvent.click(tick(/carrier/));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again');
    await waitFor(() => expect(tick(/carrier/)).toBeChecked());
    // Pressed while a tick is still on its way, and twice: it is not lost, and is off once.
    await fireEvent.click(tick(/claim/));
    void fireEvent.click(key('Off'));
    void fireEvent.click(key('Off'));
    await waitFor(() =>
      expect(within(panel()).queryByRole('checkbox')).toBeNull(),
    );
    await waitFor(() => expect(key('On')).toBeEnabled());
    expect(there).toEqual([]);
    expect(api.removeMemberPhone).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(phone).toMatchObject({ has: null, registered: false });
  });

  it('says when a test has come, and what to look at if it cannot be seen', async () => {
    await openAndOn();
    await fireEvent.click(key('Send me a test'));
    await waitFor(() =>
      expect(screen.getByTestId('phone-test')).toHaveTextContent(
        'Google has it. Look at your phone.',
      ),
    );
    comes('of another message');
    expect(screen.queryByTestId('phone-where-to-look')).toBeNull();
    comes('test-1');
    await waitFor(() =>
      expect(screen.getByTestId('phone-test')).toHaveTextContent(
        'It has come to this phone.',
      ),
    );
    const look = screen.getByTestId('phone-where-to-look');
    expect(look).toHaveTextContent('App notifications, Chrome, on.');
    // It came: the battery has nothing to do with it.
    expect(look).not.toHaveTextContent('Restricted');
    await nothingWrong();
  });

  it('hears of one that is quicker than the site’s own answer', async () => {
    await openAndOn();
    vi.mocked(api.testMemberPhone).mockImplementation(async () => {
      comes('test-2');
      return { outcome: 'taken', mark: 'test-2' };
    });
    await fireEvent.click(key('Send me a test'));
    await waitFor(() =>
      expect(screen.getByTestId('phone-test')).toHaveTextContent('It has come'),
    );
  });

  it('says after a while what to look at when nothing comes', async () => {
    await openAndOn();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await fireEvent.click(key('Send me a test'));
    await vi.advanceTimersByTimeAsync(14_000);
    expect(screen.queryByTestId('phone-where-to-look')).toBeNull();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(screen.getByTestId('phone-test')).toHaveTextContent('Nothing yet.');
    expect(screen.getByTestId('phone-where-to-look')).toHaveTextContent(
      'Apps, Chrome, Battery, not “Restricted”',
    );
    // It was only late.
    comes('test-1');
    await vi.advanceTimersByTimeAsync(10);
    expect(screen.getByTestId('phone-test')).toHaveTextContent('It has come');
  });

  it.each([
    ['later', /Google has trouble just now/],
    ['refused', /That is not your phone’s doing/],
    ['gone', /so it is off. Press On again/],
  ] as const)('says that a test was %s', async (outcome, words) => {
    await openAndOn();
    vi.mocked(api.testMemberPhone).mockImplementation(async () => {
      if (outcome === 'gone') there = [];
      return { outcome, mark: 'x' };
    });
    await fireEvent.click(key('Send me a test'));
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(screen.queryByTestId('phone-test')).toBeNull();
    if (outcome === 'gone') {
      // On again gives the same address where the browser still has it.
      await waitFor(() => expect(key('On')).toBeEnabled());
      await fireEvent.click(key('On'));
      await screen.findByRole('button', { name: 'Send me a test' });
    }
  });

  it('is off, and says how to let them through, where the phone blocks them', async () => {
    phone.says = 'denied';
    await open();
    await fireEvent.click(key('On'));
    const blocked = await screen.findByTestId('phone-blocked');
    expect(blocked).toHaveTextContent('This phone blocks messages');
    expect(panel()).toHaveTextContent(
      'In Chrome, on this page: the three dots, Site controls, Permissions, Notifications, Allow.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.addMemberPhone).not.toHaveBeenCalled();
    expect(phone).toMatchObject({ has: null, registered: false });
    await nothingWrong();
    // Let through in the phone's settings, and back on the page.
    phone.permission = 'default';
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(key('On')).toBeEnabled());
  });

  it('has the words for Firefox, and for the site as an app of its own', async () => {
    phone.permission = 'denied';
    browserIs(FIREFOX, TOUCH);
    await open();
    expect(panel()).toHaveTextContent(
      'Site permissions, Exceptions, ed-finder.app, Notification, Allowed.',
    );
    expect(panel()).toHaveTextContent('App notifications, Firefox, on.');
    cleanup();
    browserIs(ANDROID, TOUCH, APP);
    await open();
    expect(panel()).toHaveTextContent('App notifications, ED-Finder, on.');
    expect(panel()).not.toHaveTextContent('Site controls');
  });

  it.each([
    [
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36',
      'Android, Samsung Internet',
      'Samsung Internet',
    ],
    [`${ANDROID} EdgA/143.0.0.0`, 'Android, Edge', 'Edge'],
    [`${ANDROID} OPR/90.0.0.0`, 'Android, Opera', 'Opera'],
    [
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
      'Tablet, Chrome',
      'Chrome',
    ],
    ['Something else', 'Tablet', 'your browser'],
  ])('names the browser that it is: %s', async (agent, name, app) => {
    browserIs(agent, TOUCH);
    await openAndOn();
    expect(there[0].name).toBe(name);
    cleanup();
    phone.permission = 'denied';
    there = [];
    phone.has = null;
    await open();
    expect(panel()).toHaveTextContent(`App notifications, ${app}, on.`);
    if (app !== 'Chrome')
      expect(panel()).toHaveTextContent(
        `In ${app}: its settings for this site, Notifications, Allow.`,
      );
  });

  it('stays off where the question was left open, or the site did not take it', async () => {
    phone.says = 'default';
    await open();
    await fireEvent.click(key('On'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Press On again, then “Allow”.',
    );
    phone.says = 'granted';
    vi.mocked(api.addMemberPhone).mockRejectedValueOnce(
      new ApiError(422, 'x', { detail: 'In the site’s words.' }),
    );
    await waitFor(() => expect(key('On')).toBeEnabled());
    await fireEvent.click(key('On'));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'In the site’s words.',
      ),
    );
    expect(phone).toMatchObject({ has: null, registered: false });
  });

  it('gets a new address where the site has another key than before', async () => {
    phone.registered = true;
    phone.has = { endpoint: `${ADDRESS}-0`, key: new ArrayBuffer(65) };
    await openAndOn();
    expect(there[0].known_by).toBe(await knownBy(`${ADDRESS}-1`));
  });

  it('is first an app on an iPhone', async () => {
    Object.defineProperty(navigator, 'standalone', {
      configurable: true,
      value: false,
    });
    vi.stubGlobal('PushManager', undefined);
    Reflect.deleteProperty(window, 'PushManager');
    await open();
    expect(screen.getByTestId('phone-apple-first')).toHaveTextContent(
      'in Safari press Share, then “Add to Home Screen”',
    );
    cleanup();
    browserIs('iPhone', TOUCH, APP);
    await open();
    expect(panel()).toHaveTextContent('This needs iOS 16.4 or newer.');
    cleanup();
    canHaveMessages();
    await openAndOn();
    expect(there[0].name).toBe('iPhone');
  });
});

describe('elsewhere', () => {
  it('lists the member’s phones on a PC, tests them and takes them off', async () => {
    browserIs('Windows');
    await open();
    expect(panel()).toHaveTextContent('Open this page on your phone');
    expect(within(panel()).queryByRole('button')).toBeNull();
    cleanup();
    there = [await kept({ push_address: ADDRESS, name: 'Android, Chrome' })];
    await open();
    const row = within(panel()).getByRole('listitem');
    expect(row).toHaveTextContent('Android, Chrome, since 27 December');
    await fireEvent.click(
      within(row).getByRole('button', {
        name: 'Test: send a message to Android, Chrome',
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('phone-test')).toHaveTextContent(
        'Google has it. Look at your phone.',
      ),
    );
    await nothingWrong();
    const off = within(row).getByRole('button', {
      name: 'Off: no more messages on Android, Chrome',
    });
    // A voice says what is written on a key: each name begins with it.
    for (const key of within(row).getAllByRole('button')) {
      const written = key.textContent.trim();
      expect(['Test', 'Off']).toContain(written);
      expect(key.getAttribute('aria-label')).toMatch(
        new RegExp(`^${written}: `, 'u'),
      );
    }
    await waitFor(() => expect(off).toBeEnabled());
    await fireEvent.click(off);
    await waitFor(() => expect(there).toEqual([]));
  });

  it('says of a phone that nobody is signed in on that nothing comes there', async () => {
    browserIs('Windows');
    there = [{ ...(await kept({ push_address: ADDRESS })), signed_in: false }];
    await open();
    const row = within(panel()).getByRole('listitem');
    expect(row).toHaveTextContent('Sign in on it once and it goes on.');
    expect(within(row).getAllByRole('button')).toHaveLength(1);
    await nothingWrong();
  });

  it('has its frame from the first moment, as large as what comes into it', async () => {
    const asked = Promise.withResolvers<MemberPhones>();
    vi.mocked(api.getMemberPhones).mockReturnValue(asked.promise);
    render(PhoneMessages);
    const words = () => panel().textContent.replaceAll(/\s+/gu, ' ');
    const first = words();
    expect(first).toContain('Messages on this phone');
    expect(first).toContain('Your phone asks too: press “Allow”.');
    // Nobody can press or hear any of it before it is known to be so.
    expect(within(panel()).queryByRole('button')).toBeNull();
    asked.resolve({ ready: true, site_key: SITE_KEY, phones: [] });
    await answered();
    expect(words()).toBe(first);
    expect(key('On')).toBeEnabled();
  });

  it('has the room for the ticks where this phone has them on already', async () => {
    await openAndOn();
    cleanup();
    const asked = Promise.withResolvers<MemberPhones>();
    vi.mocked(api.getMemberPhones).mockReturnValue(asked.promise);
    render(PhoneMessages);
    await waitFor(() =>
      expect(panel().querySelectorAll('[type=checkbox]')).toHaveLength(3),
    );
    expect(within(panel()).queryByRole('checkbox')).toBeNull();
    asked.resolve({ ready: true, site_key: SITE_KEY, phones: there });
    await answered();
    expect(tick(/carrier/)).toBeChecked();
  });

  it('says that it is not there yet, and where the site is away, with a key to try again', async () => {
    vi.mocked(api.getMemberPhones).mockResolvedValue({
      ready: false,
      site_key: null,
      phones: [],
    });
    await open();
    expect(panel()).toHaveTextContent('This is not there yet.');
    expect(within(panel()).queryByRole('button')).toBeNull();
    cleanup();
    vi.mocked(api.getMemberPhones).mockRejectedValue(new Error('away'));
    render(PhoneMessages);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This could not be read just now.',
    );
    await nothingWrong();
    vi.mocked(api.getMemberPhones).mockResolvedValue({
      ready: true,
      site_key: SITE_KEY,
      phones: [],
    });
    await fireEvent.click(key('Try again'));
    await waitFor(() => expect(key('On')).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the site opened again', () => {
  const session = auth as unknown as {
    set: (state: Partial<AuthState>) => void;
  };
  const signIn = (account_id: string | null) =>
    session.set({
      user: account_id
        ? { account_id, commander_name: null, is_owner: false }
        : null,
    });

  it('tells it whose phone this is, where there are messages, and once', async () => {
    const heard = vi.mocked(api.openedOnMemberPhone);
    heard.mockClear();
    signIn(null);
    let stop = sayStillHere();
    signIn('me');
    await new Promise((done) => setTimeout(done));
    // No messages here: nothing is asked.
    expect(heard).not.toHaveBeenCalled();
    stop();
    phone.registered = true;
    phone.has = { endpoint: `${ADDRESS}-0`, key: new ArrayBuffer(65) };
    signIn(null);
    stop = sayStillHere();
    await new Promise((done) => setTimeout(done));
    expect(heard).not.toHaveBeenCalled();
    signIn('me');
    signIn('me');
    await waitFor(() =>
      expect(heard).toHaveBeenCalledExactlyOnceWith(`${ADDRESS}-0`),
    );
    // Somebody else on this phone, and a site that is away.
    heard.mockRejectedValueOnce(new Error('away'));
    signIn('other');
    await waitFor(() => expect(heard).toHaveBeenCalledTimes(2));
    stop();
    Reflect.deleteProperty(navigator, 'serviceWorker');
    sayStillHere()();
  });
});

describe('signing out', () => {
  it('tells the site and gives the address back, and is never held up', async () => {
    await openAndOn();
    await leaveThisPhone();
    expect(vi.mocked(api.leaveMemberPhone).mock.calls[0][0]).toBe(
      `${ADDRESS}-1`,
    );
    vi.mocked(api.leaveMemberPhone).mockRejectedValue(new Error('away'));
    await leaveThisPhone();
    await switchOffHere();
    expect(phone).toMatchObject({ has: null, registered: false });
    vi.mocked(api.leaveMemberPhone).mockClear();
    await leaveThisPhone();
    expect(api.leaveMemberPhone).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, 'serviceWorker');
    await expect(switchOffHere()).resolves.toBeUndefined();
  });

  it('waits three seconds at most for a browser that does not give the address back', async () => {
    await openAndOn();
    vi.spyOn(pushManager, 'getSubscription').mockResolvedValue({
      ...subscription()!,
      unsubscribe: () => new Promise(() => {}),
    });
    vi.useFakeTimers();
    let isDone = false;
    void switchOffSignedOut().then(() => (isDone = true));
    await vi.advanceTimersByTimeAsync(2_900);
    expect(isDone).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(isDone).toBe(true);
  });
});

describe('the worker', () => {
  /** Runs static/phone-messages.js as a browser does, with these pages open. */
  function worker(...urls: string[]) {
    const on: Record<string, (event: object) => void> = {};
    const pages = urls.map((url) => ({
      url,
      postMessage: vi.fn(),
      focus: vi.fn(async () => undefined),
    }));
    const self = {
      location: new URL('https://ed-finder.test/phone-messages.js'),
      addEventListener: (name: string, does: (event: object) => void) => {
        on[name] = does;
      },
      skipWaiting: vi.fn(),
      registration: {
        showNotification: vi.fn<
          (says: string, how: object) => Promise<undefined>
        >(async () => undefined),
      },
      clients: {
        matchAll: vi.fn(async () => pages),
        openWindow: vi.fn(async () => undefined),
      },
    };
    const code = readFileSync(
      resolve(process.cwd(), 'static/phone-messages.js'),
      'utf8',
    );
    new Function('self', code)(self);
    const send = async (name: string, event: object) => {
      const work: Promise<unknown>[] = [];
      on[name]({
        waitUntil: (one: Promise<unknown>) => work.push(one),
        ...event,
      });
      await Promise.all(work);
    };
    return {
      self,
      pages,
      listens: Object.keys(on),
      comes: (said: unknown) =>
        send('push', {
          data: {
            json: () => {
              if (said === undefined) throw new SyntaxError('no text');
              return said;
            },
          },
        }),
      pressed: async (opens?: string) => {
        const notification = { close: vi.fn(), data: { opens } };
        await send('notificationclick', { notification });
        expect(notification.close).toHaveBeenCalled();
      },
    };
  }

  it('shows one line with its mark, and tells the pages that it came', async () => {
    const at = worker('https://ed-finder.test/account');
    // It takes no page and no file on its way: nothing of the site is kept by it.
    expect(at.listens).toEqual(['install', 'push', 'notificationclick']);
    await at.comes({
      says: 'Your carrier can jump again',
      opens: '/build/haul',
      mark: 'carrier-1',
    });
    expect(at.self.registration.showNotification).toHaveBeenCalledWith(
      'Your carrier can jump again',
      {
        tag: 'carrier-1',
        icon: '/assets/app/icon-192.png',
        data: { opens: '/build/haul' },
      },
    );
    expect(at.pages[0].postMessage).toHaveBeenCalledWith({
      phoneMessage: 'carrier-1',
    });
  });

  it('says it rightly when it comes late', async () => {
    const carrier = {
      says: 'Your carrier can jump again',
      since: Date.parse('2026-12-27T14:05:00') / 1000,
    };
    const claim = {
      says: 'Your claim runs out in 2 days',
      ends: Date.parse('2026-12-29T14:05:00') / 1000,
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    const said = async (at: string, what: object) => {
      vi.setSystemTime(new Date(at));
      const { self, comes } = worker();
      await comes(what);
      return self.registration.showNotification.mock.lastCall!.at(0);
    };
    expect(await said('2026-12-27T14:06:00', carrier)).toBe(carrier.says);
    expect(await said('2026-12-27T22:00:00', carrier)).toBe(
      'Your carrier could jump again from 14:05',
    );
    expect(await said('2026-12-28T07:30:00', carrier)).toBe(
      'Your carrier could jump again from 14:05 yesterday',
    );
    expect(await said('2026-12-29T07:30:00', carrier)).toBe(
      'Your carrier could jump again from 14:05 on Sunday',
    );
    expect(await said('2026-12-27T14:06:00', claim)).toBe(claim.says);
    expect(await said('2026-12-27T23:59:00', claim)).toBe(claim.says);
    expect(await said('2026-12-28T00:01:00', claim)).toBe(
      'Your claim runs out tomorrow',
    );
    expect(await said('2026-12-29T09:00:00', claim)).toBe(
      'Your claim runs out today',
    );
    expect(await said('2026-12-30T00:30:00', claim)).toBe(
      'Your claim has run out',
    );
    // One that has no time in it says what it says.
    expect(await said('2026-12-30T00:30:00', { says: 'A test' })).toBe(
      'A test',
    );
  });

  it('shows something for one that cannot be read', async () => {
    const at = worker();
    await at.comes(undefined);
    expect(at.self.registration.showNotification).toHaveBeenCalledWith(
      'ED-Finder has news',
      expect.objectContaining({ data: { opens: '/' } }),
    );
  });

  it('opens the page it is about, and leaves another one alone', async () => {
    const at = worker(
      'https://ed-finder.test/build/plan?system=1',
      'https://ed-finder.test/build/haul?x=1',
    );
    await at.pressed('/build/haul');
    expect(at.pages[1].focus).toHaveBeenCalled();
    expect(at.self.clients.openWindow).not.toHaveBeenCalled();
    await at.pressed('/build');
    expect(at.pages[0].focus).not.toHaveBeenCalled();
    expect(at.self.clients.openWindow).toHaveBeenLastCalledWith(
      'https://ed-finder.test/build',
    );
    for (const elsewhere of [
      'https://example.org/x',
      '//example.org',
      undefined,
    ]) {
      await at.pressed(elsewhere);
      expect(at.self.clients.openWindow).toHaveBeenLastCalledWith(
        'https://ed-finder.test/',
      );
    }
  });
});
