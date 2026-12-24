import {
  QueryClient,
  QueryObserver,
  focusManager,
} from '@tanstack/svelte-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import {
  noticeTheWindow,
  onComingBack,
  signInEnded,
  whileOpen,
} from './while-open';

const MINUTE = 60_000;
let visible: DocumentVisibilityState = 'visible';
const tabIs = (now: DocumentVisibilityState) => {
  visible = now;
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
};
/** The member clicks in the browser's window, which was in view all along. */
const theWindow = () => window.dispatchEvent(new Event('focus'));

beforeEach(() => {
  vi.useFakeTimers();
  visible = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visible,
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a question of a page that is left open', () => {
  const asked = vi.fn(async () => 'the answer');
  const client = new QueryClient();
  let stop = () => {};
  beforeEach(async () => {
    asked.mockClear();
    client.clear();
    client.mount();
    stop = new QueryObserver(client, {
      queryKey: ['mine'],
      queryFn: asked,
      ...whileOpen(4),
    }).subscribe(() => {});
    await vi.advanceTimersByTimeAsync(0);
  });
  afterEach(() => {
    stop();
    client.unmount();
  });

  it('is asked again every so many minutes, and not by a hidden tab', async () => {
    expect(asked).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(asked).toHaveBeenCalledTimes(6);
    tabIs('hidden');
    await vi.advanceTimersByTimeAsync(3 * 60 * MINUTE);
    expect(asked).toHaveBeenCalledTimes(6);
    tabIs('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveBeenCalledTimes(7);
  });

  it('is asked when they come back from the game, unless it has just been', async () => {
    noticeTheWindow();
    await vi.advanceTimersByTimeAsync(MINUTE);
    theWindow();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    theWindow();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveBeenCalledTimes(2);
    expect(focusManager.isFocused()).toBe(true);
  });
});

describe('coming back', () => {
  it('is to the tab, or to the window beside the game, and ends when it is told to', () => {
    const back = vi.fn();
    const stop = onComingBack(back);
    tabIs('hidden');
    theWindow();
    expect(back).not.toHaveBeenCalled();
    tabIs('visible');
    expect(back).toHaveBeenCalledTimes(1);
    theWindow();
    expect(back).toHaveBeenCalledTimes(2);
    stop();
    theWindow();
    tabIs('visible');
    expect(back).toHaveBeenCalledTimes(2);
  });
});

it('tells a sign-in that has ended from other trouble', () => {
  expect(signInEnded(new ApiError(401, 'Unauthorized', {}))).toBe(true);
  expect(signInEnded(new ApiError(503, 'Service Unavailable', {}))).toBe(false);
  expect(signInEnded(new Error('away'))).toBe(false);
  expect(signInEnded(null)).toBe(false);
});
