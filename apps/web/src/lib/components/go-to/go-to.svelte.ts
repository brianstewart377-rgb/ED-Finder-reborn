// "Go to": type a system or a page from anywhere on the site. The key in the
// header, "/" and Ctrl+K open the one box there is, which stands in the shell
// (GoTo.svelte) and so outlives the page it was opened on.
import type { Component } from 'svelte';
import { updated } from '$app/state';
import { inAdvance, LatePart } from '$lib/components/late-part.svelte';
import { loadPageAgain } from '$lib/components/load-page-again';

type Box = Component<{ onclose: () => void }>;
let boxPart: LatePart<Box> | undefined;

let open = $state(false);
let missing = $state(false);
export const goTo = {
  /**
   * Where the box's code is: told by the shell (GoTo.svelte), and not written
   * here. This file is in every page, by the key in its header, and SvelteKit
   * leaves out of a page's list what a part of the page fetches later, also
   * where the page needs the same files at once. A phone then went for some
   * twenty of them in a second round, on every page
   * (scripts/announced.mjs keeps watch).
   */
  comesFrom(get: () => Promise<Box>): void {
    boxPart ??= new LatePart(get);
  },
  get open() {
    return open;
  },
  /** It was asked for, and its code could not be had. */
  get missing() {
    return missing;
  },
  /** The box itself, once its code is here. */
  get box() {
    return boxPart?.here;
  },
  /** Fetches the box's code while nothing else is to be done. */
  inAdvance: () => boxPart && inAdvance(boxPart),
  async show(): Promise<void> {
    if (open || !boxPart || somethingAsks()) return;
    missing = false;
    try {
      await boxPart.fetch();
      open = true;
    } catch {
      // A page left open over a new build asks for a file that is gone.
      if (await updated.check().catch(() => false)) loadPageAgain();
      else missing = true;
    }
  },
  shut(): void {
    open = false;
  },
};

/** Something has the whole page until it is answered. */
const somethingAsks = (): boolean =>
  document.querySelector('dialog[open], [aria-modal="true"]') !== null;

/** What is typed there is text, and a "/" is one letter of it. */
const typedIn = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest(
    'textarea, select, [contenteditable]:not([contenteditable="false"]), ' +
      'input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="range"])',
  ) !== null;

/** Whether this key asks for the box: "/" outside a field, Ctrl+K or ⌘K
 * anywhere. */
export function asksToGo(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.altKey) return false;
  const ctrl = event.ctrlKey || event.metaKey;
  if (event.key === '/') return !ctrl && !typedIn(event.target);
  return ctrl && !event.shiftKey && event.key.toLowerCase() === 'k';
}
