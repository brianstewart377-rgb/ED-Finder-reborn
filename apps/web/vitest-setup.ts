import '@testing-library/jest-dom/vitest';

// This browser lays nothing out and moves nothing. Svelte's animate: asks a row
// that goes away whether it is still on its way.
if (typeof Element !== 'undefined')
  Element.prototype.getAnimations ??= () => [];
