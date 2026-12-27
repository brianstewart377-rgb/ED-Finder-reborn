import '@testing-library/jest-dom/vitest';

// This browser lays nothing out and moves nothing. Svelte's animate: asks a row
// that goes away whether it is still on its way.
if (typeof Element !== 'undefined')
  Element.prototype.getAnimations ??= () => [];

// SCRATCH, never merged: the real clock three weeks ahead, to see which tests go by it.
{
  const Real = Date;
  const AHEAD = 21 * 86_400_000;
  class Ahead extends Real {
    constructor(...given: unknown[]) {
      // @ts-expect-error scratch
      super(...(given.length ? given : [Real.now() + AHEAD]));
    }
    static now(): number {
      return Real.now() + AHEAD;
    }
  }
  globalThis.Date = Ahead as DateConstructor;
}
