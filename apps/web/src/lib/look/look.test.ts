import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LookSwitch from '$lib/components/LookSwitch.svelte';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import { look } from '$lib/persistence/stores';
import { wearLook } from './look';

const html = readFileSync(resolve(process.cwd(), 'src/app.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/u)![1];
const root = document.documentElement;
const icon = () =>
  document.querySelector<HTMLLinkElement>('#site-icon')!.getAttribute('href');

/** The page as app.html sends it, before its script has run. */
function arrive(): void {
  root.dataset.look = html.match(/<html[^>]*data-look="(\w+)"/u)![1];
  document.head.innerHTML =
    '<link id="site-icon" rel="icon" href="/favicon-steel.svg">';
}
const runScript = () => new Function(script)();

let stop: (() => void) | null = null;
beforeEach(() => {
  localStorage.clear();
  arrive();
});
afterEach(() => {
  stop?.();
  stop = null;
  cleanup();
  vi.restoreAllMocks();
  document.head.innerHTML = '';
});

describe('before the page is drawn', () => {
  it('is Steel until something else was chosen', () => {
    runScript();
    expect(root.dataset.look).toBe('steel');
    expect(icon()).toContain('favicon-steel.svg');
  });

  it('is HUD, its icon too, where HUD was chosen', () => {
    look.set('hud');
    runScript();
    expect(root.dataset.look).toBe('hud');
    expect(icon()).toContain('favicon-hud.svg');
  });

  it.each(['neon', '', '{"version":9}'])(
    'is Steel for a kept value that is no look: %j',
    (kept) => {
      localStorage.setItem(PERSISTENCE_KEYS.look, kept);
      runScript();
      expect(root.dataset.look).toBe('steel');
      stop = wearLook();
      expect(root.dataset.look).toBe('steel');
    },
  );

  it('is Steel, and goes on, where the browser keeps nothing', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(runScript).not.toThrow();
    expect(root.dataset.look).toBe('steel');
  });

  it('comes ahead of the site’s own scripts and styles, and reads the kept look’s key', () => {
    expect(html.indexOf('<script>')).toBeGreaterThan(0);
    expect(html.indexOf('<script>')).toBeLessThan(
      html.indexOf('%sveltekit.head%'),
    );
    expect(script).toContain(`'${PERSISTENCE_KEYS.look}'`);
    expect(script).not.toMatch(/\bawait\b|setTimeout|addEventListener/u);
  });
});

describe('until the styles are here', () => {
  it('is as dark as the look that is coming', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
    const dark = [...html.matchAll(/background: (#[0-9a-f]{6});/gu)];
    const voids = [...css.matchAll(/--bg-void: (#[0-9a-f]{6});/gu)];
    expect(voids).toHaveLength(2);
    expect(dark.map(([, colour]) => colour)).toEqual(
      voids.map(([, colour]) => colour),
    );
  });
});

describe('the switch', () => {
  it('changes the look at once, keeps it, and says which is on', async () => {
    stop = wearLook();
    render(LookSwitch);
    const steel = screen.getByRole('button', { name: 'Steel' });
    const hud = screen.getByRole('button', { name: 'HUD' });
    expect(screen.getByRole('group', { name: 'Look' })).toContainElement(hud);
    expect(steel).toHaveAttribute('aria-pressed', 'true');
    expect(hud).toHaveAttribute('aria-pressed', 'false');

    await fireEvent.click(hud);
    expect(root.dataset.look).toBe('hud');
    expect(icon()).toContain('favicon-hud.svg');
    expect(localStorage.getItem('ed-finder:look:v1')).toBe('hud');
    expect(hud).toHaveAttribute('aria-pressed', 'true');

    await fireEvent.click(steel);
    expect(root.dataset.look).toBe('steel');
    expect(icon()).toContain('favicon-steel.svg');
    expect(localStorage.getItem('ed-finder:look:v1')).toBe('steel');
  });

  it('follows a change made in another tab', () => {
    stop = wearLook();
    localStorage.setItem(PERSISTENCE_KEYS.look, 'hud');
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: PERSISTENCE_KEYS.look,
        newValue: 'hud',
        storageArea: localStorage,
      }),
    );
    expect(root.dataset.look).toBe('hud');
  });
});
