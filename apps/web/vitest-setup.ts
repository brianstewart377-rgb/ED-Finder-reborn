import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach } from 'vitest';
import { HELD_DAY, holdTheDay } from './src/held-day';

// This browser lays nothing out and moves nothing. Svelte's animate: asks a row
// that goes away whether it is still on its way.
if (typeof Element !== 'undefined')
  Element.prototype.getAnimations ??= () => [];

// Every test starts on the same day (held-day.ts says which, and why). One
// that is about a day of its own sets it itself, and gets this one back when
// it gives the real clock back.
let letGo = (): void => {};
beforeEach(() => {
  letGo = holdTheDay(globalThis, HELD_DAY);
});
afterEach(() => letGo());
