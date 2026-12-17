import { afterEach, describe, expect, it, vi } from 'vitest';
import { PANE_GAP, PANE_MIN, fitToWindow, paneHeight } from './pane-height';

describe('how tall the list of builds may be', () => {
  it('reaches from where the two columns start to the foot of the window', () => {
    // Columns starting 350 px down a window 900 px high.
    expect(paneHeight(900, 350)).toBe(900 - 350 - PANE_GAP);
  });

  it('fills the window, less a gap top and bottom, once the page has scrolled past the columns', () => {
    expect(paneHeight(900, -400)).toBe(900 - 2 * PANE_GAP);
    expect(paneHeight(900, 0)).toBe(900 - 2 * PANE_GAP);
  });

  it('is never less than a list one can still use, however short the window', () => {
    expect(paneHeight(300, 250)).toBe(PANE_MIN);
    expect(paneHeight(0, 0)).toBe(PANE_MIN);
  });

  it('is a whole number of pixels', () => {
    expect(paneHeight(900.5, 350.25)).toBe(538);
  });
});

describe('keeping the list that tall', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  /** A box whose distance from the window's top is whatever `top` gives. */
  const columns = (top: () => number): HTMLElement => {
    const node = document.createElement('div');
    document.body.append(node);
    vi.spyOn(node, 'getBoundingClientRect').mockImplementation(
      () => ({ top: top() }) as DOMRect,
    );
    return node;
  };
  const height = (node: HTMLElement): string =>
    node.style.getPropertyValue('--haul-pane-h');

  it('sets the height at once, and again when the page scrolls or the window changes size', async () => {
    let top = 350;
    const node = columns(() => top);
    const stop = fitToWindow(node);
    expect(height(node)).toBe(`${paneHeight(window.innerHeight, 350)}px`);

    top = -200;
    window.dispatchEvent(new Event('scroll'));
    await vi.waitFor(() =>
      expect(height(node)).toBe(`${paneHeight(window.innerHeight, -200)}px`),
    );

    top = 100;
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() =>
      expect(height(node)).toBe(`${paneHeight(window.innerHeight, 100)}px`),
    );
    stop();
  });

  it('stops when the page is left', async () => {
    let top = 350;
    const node = columns(() => top);
    const stop = fitToWindow(node);
    const before = height(node);
    stop();
    top = -200;
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('resize'));
    await new Promise((done) => setTimeout(done, 60));
    expect(height(node)).toBe(before);
  });
});
