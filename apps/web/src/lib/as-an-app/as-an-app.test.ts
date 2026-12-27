import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screenOn } from '$lib/persistence/stores';
import AsAnApp from './AsAnApp.svelte';
import { install } from './install.svelte';
import { keepScreenOn } from './screen-on';

const at = (path: string) => resolve(process.cwd(), path);
let stops: (() => void)[] = [];

/** A browser with these about it. */
function browserIs(...queries: string[]): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: queries.includes(query),
  }));
}
const TOUCH = '(pointer: coarse)';
const APP = '(display-mode: standalone)';

/** One that can keep the screen on, and what it holds. */
function wakeLock() {
  const locks: { released: boolean; release: () => Promise<void> }[] = [];
  const request = vi.fn(async () => {
    const lock = {
      released: false,
      release: async () => void (lock.released = true),
    };
    locks.push(lock);
    return lock;
  });
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: { request },
  });
  return { request, held: () => locks.filter((lock) => !lock.released).length };
}
const seen = async (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.waitFor(() => undefined);
  await Promise.resolve();
};

beforeEach(() => {
  localStorage.clear();
  screenOn.set('off');
  browserIs();
});
afterEach(async () => {
  stops.forEach((stop) => stop());
  stops = [];
  cleanup();
  await seen('visible');
  Reflect.deleteProperty(navigator, 'wakeLock');
  Reflect.deleteProperty(document, 'visibilityState');
  vi.unstubAllGlobals();
});

describe('the app’s own file', () => {
  const app = JSON.parse(readFileSync(at('static/app.webmanifest'), 'utf8'));
  const page = readFileSync(at('src/app.html'), 'utf8');

  it('has what Chrome asks for, and only pictures and pages that are there', () => {
    expect(page).toContain('href="%sveltekit.assets%/app.webmanifest"');
    expect(app).toMatchObject({ start_url: '/', display: 'standalone' });
    const icons = [app, ...app.shortcuts].flatMap((one) => one.icons);
    expect(icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(
      expect.arrayContaining(['192x192', '512x512']),
    );
    for (const { src, sizes } of icons) {
      const file = readFileSync(at(`static${src}`));
      // A PNG has its width and height in its first bytes.
      expect(`${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`).toBe(sizes);
    }
    for (const { url } of app.shortcuts)
      expect(existsSync(at(`src/routes${url}/+page.svelte`)), url).toBe(true);
    const apple = page.match(/%sveltekit\.assets%(\/assets\/app\/[^"]+)/u)![1];
    expect(existsSync(at(`static${apple}`))).toBe(true);
  });
});

describe('keeping the screen on', () => {
  it('is asked for only once it is switched on, and let go when it is off', async () => {
    const { request, held } = wakeLock();
    stops.push(keepScreenOn());
    await seen('visible');
    expect(request).not.toHaveBeenCalled();
    screenOn.set('on');
    await vi.waitFor(() => expect(held()).toBe(1));
    screenOn.set('off');
    await vi.waitFor(() => expect(held()).toBe(0));
  });

  it('is asked for again when the page comes back into view', async () => {
    const { request, held } = wakeLock();
    screenOn.set('on');
    stops.push(keepScreenOn());
    await vi.waitFor(() => expect(held()).toBe(1));
    // The browser lets it go by itself as the page is left.
    await (await request.mock.results[0].value).release();
    await seen('hidden');
    expect(request).toHaveBeenCalledTimes(1);
    await seen('visible');
    await vi.waitFor(() => expect(held()).toBe(1));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('goes on without it where the browser refuses, or cannot', async () => {
    stops.push(keepScreenOn());
    screenOn.set('on');
    const { request, held } = wakeLock();
    request.mockRejectedValueOnce(new Error('The battery is low'));
    stops.push(keepScreenOn());
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(held()).toBe(0);
    await seen('visible');
    await vi.waitFor(() => expect(held()).toBe(1));
  });
});

describe('on Account', () => {
  it('has a key where the browser offers to install it, and asks once', async () => {
    stops.push(install.listen());
    render(AsAnApp);
    expect(screen.getByTestId('install-how')).toHaveTextContent('Install');
    const prompt = vi.fn().mockResolvedValue({ outcome: 'dismissed' });
    const offer = Object.assign(
      new Event('beforeinstallprompt', { cancelable: true }),
      { prompt },
    );
    window.dispatchEvent(offer);
    expect(offer.defaultPrevented).toBe(true);
    await fireEvent.click(await screen.findByTestId('install'));
    expect(prompt).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('install')).toBeNull();
    // A monitor does not go dark by itself.
    expect(screen.queryByText('Keep the screen on')).toBeNull();
  });

  it('has the switch for the screen on a phone', async () => {
    browserIs(TOUCH);
    wakeLock();
    render(AsAnApp);
    const on = screen.getByRole('button', { name: 'On' });
    expect(on).toHaveAttribute('aria-pressed', 'false');
    await fireEvent.click(on);
    expect(on).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('ed-finder:screen-on:v1')).toBe('on');
  });

  it('says only what is left to say once it is an app', () => {
    browserIs(APP);
    wakeLock();
    const { container, unmount } = render(AsAnApp);
    expect(container).toHaveTextContent('');
    expect(container.querySelector('section')).toBeNull();
    unmount();
    browserIs(APP, TOUCH);
    render(AsAnApp);
    expect(screen.getByRole('heading')).toHaveTextContent('On this phone');
    expect(screen.queryByTestId('install-how')).toBeNull();
  });
});
