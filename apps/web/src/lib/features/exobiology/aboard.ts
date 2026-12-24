import type { Goes } from '$lib/api/pulse';

/** What is on board, on Home and on Exobiology. All of the member's scans are read
 * for it, so what they fly meanwhile waits for ten minutes. What was sold, or lost
 * with the ship, goes at once: "if you die now you lose 108 M" is only true until
 * then. */
export const ABOARD: Goes = { sold: 60, flown: 600 };
