import '@testing-library/jest-dom/vitest';
import { beforeEach } from 'vitest';
import { HELD_DAY, holdTheDay } from './src/held-day';

// This browser lays nothing out and moves nothing. Svelte's animate: asks a row
// that goes away whether it is still on its way.
if (typeof Element !== 'undefined')
  Element.prototype.getAnimations ??= () => [];

// Every test file starts on the same day (src/held-day.ts says which, and
// why), from before its first line is read: a date that a file makes for
// itself as it loads is of that day too. A test that is about a day of its own
// sets it itself. Should one give the real `Date` back by name, the next test
// has the held one again.
const real = Date;
holdTheDay(globalThis, HELD_DAY);
const held = Date;
beforeEach(() => {
  if (globalThis.Date === real) globalThis.Date = held;
});
