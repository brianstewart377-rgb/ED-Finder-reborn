// The parts of the Haul page that a press opens: its three side panels, and what
// the plugin needs, at the foot of the page. They are fetched together a little
// after the page, as Plan's are (../plan/late-parts.ts).
import { LatePart } from '$lib/components/late-part.svelte';

export const lateParts = new LatePart(() =>
  import('./late-door').then(({ lateCode }) => lateCode()),
);
