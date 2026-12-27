import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeSecondPress } from './second-press';

const behind = vi.fn();
let below: HTMLButtonElement;
/** A press as a pointer makes it, there; true when it was let through. */
function press(clientX: number, clientY: number, detail = 1): boolean {
  behind.mockClear();
  below.dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      clientX,
      clientY,
      detail,
    }),
  );
  return behind.mock.calls.length > 0;
}
const shut = (detail = 1) =>
  takeSecondPress(
    new MouseEvent('click', { clientX: 300, clientY: 40, detail }),
  );

describe('a second press where something has just shut', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    below = document.createElement('button');
    below.addEventListener('click', behind);
    document.body.append(below);
  });
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
    below.remove();
  });

  it('does nothing for half a second, and is a press again after that', () => {
    shut();
    expect(press(300, 40, 2)).toBe(false);
    // A finger is not on quite the same spot, and each tap counts from one.
    expect(press(310, 52)).toBe(false);
    vi.advanceTimersByTime(499);
    expect(press(300, 40)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(press(300, 40)).toBe(true);
  });

  it('is a press at once anywhere else on the page', () => {
    shut();
    expect(press(200, 40)).toBe(true);
    // What that one opened may have its own Close at the very same spot.
    expect(press(300, 40)).toBe(true);
    shut();
    expect(press(300, 120)).toBe(true);
  });

  it('is left alone when it was shut from the keyboard', () => {
    shut(0);
    expect(press(300, 40)).toBe(true);
  });
});
