// The parts of the Plan page that are not there when it opens: what a press
// opens, and what stands in a member's own colony. They are fetched together,
// in one file, a little after the page (late-code.ts here,
// late-part.svelte.ts in components). One file and not one for each part: the
// first press on any of them finds it there, and the code that every page of
// the site shares stays as small as it was.
import { LatePart } from '$lib/components/late-part.svelte';

export const lateParts = new LatePart(() =>
  import('./late-door').then(({ lateCode }) => lateCode()),
);
