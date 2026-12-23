import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LatePart, inAdvance, late } from './late-part.svelte';
import { loadPageAgain } from './load-page-again';

const newBuild = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
vi.mock('$app/state', () => ({ updated: { check: newBuild } }));
vi.mock('./load-page-again', () => ({ loadPageAgain: vi.fn() }));

/** A part that is there, and one whose file is not. */
const there = () => vi.fn(async () => 'the part');
const gone = () =>
  vi.fn(async (): Promise<string> => {
    throw new TypeError('Failed to fetch dynamically imported module');
  });

beforeEach(() => {
  late.missing = false;
  newBuild.mockReset().mockResolvedValue(false);
  vi.mocked(loadPageAgain).mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a part that is wanted', () => {
  it('is fetched once, however often it is asked for', async () => {
    const get = there();
    const part = new LatePart(get);
    expect(part.here).toBeUndefined();
    const both = await Promise.all([part.wanted(), part.wanted()]);
    expect(both).toEqual([true, true]);
    expect(part.here).toBe('the part');
    await part.wanted();
    expect(get).toHaveBeenCalledOnce();
    expect(late.missing).toBe(false);
  });

  it('loads the page again when a new build has taken its file away', async () => {
    newBuild.mockResolvedValue(true);
    expect(await new LatePart(gone()).wanted()).toBe(false);
    expect(loadPageAgain).toHaveBeenCalledOnce();
    expect(late.missing).toBe(false);
  });

  it.each([
    ['the site is the same build', () => newBuild.mockResolvedValue(false)],
    [
      'the site does not answer',
      () => newBuild.mockRejectedValue(new TypeError('Offline')),
    ],
  ])(
    'is said to be missing when %s, and is asked for again at the next press',
    async (_, site) => {
      site();
      const get = gone();
      const part = new LatePart(get);
      expect(await part.wanted()).toBe(false);
      expect(late.missing).toBe(true);
      expect(loadPageAgain).not.toHaveBeenCalled();
      get.mockResolvedValue('the part');
      expect(await part.wanted()).toBe(true);
      expect(late.missing).toBe(false);
      expect(get).toHaveBeenCalledTimes(2);
    },
  );
});

describe('in advance', () => {
  it.each([
    ['when the browser is idle', true],
    ['after a moment, in a browser that does not say when it is idle', false],
  ])('fetches %s', async (_, says) => {
    vi.useFakeTimers();
    let idle = () => {};
    vi.stubGlobal(
      'requestIdleCallback',
      says ? (call: () => void) => ((idle = call), 1) : undefined,
    );
    const get = there();
    inAdvance(new LatePart(get));
    expect(get).not.toHaveBeenCalled();
    idle();
    await vi.advanceTimersByTimeAsync(1000);
    expect(get).toHaveBeenCalledOnce();
  });

  it('is stopped with the page, and says nothing when the part does not come', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestIdleCallback', undefined);
    const never = there();
    inAdvance(new LatePart(never))();
    inAdvance(new LatePart(gone()));
    await vi.advanceTimersByTimeAsync(5000);
    expect(never).not.toHaveBeenCalled();
    expect(late.missing).toBe(false);
    expect(newBuild).not.toHaveBeenCalled();
    expect(loadPageAgain).not.toHaveBeenCalled();
  });
});
