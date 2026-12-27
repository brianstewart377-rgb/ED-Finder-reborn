// A key that takes itself away when it is pressed ("Fly these tonight", "Done",
// the commander on Your 2026), or that cannot be pressed while its answer is on
// the way, takes the keyboard's focus with it: the next Enter does nothing, and
// a screen reader is back at the top of the page. This gives the focus on, for
// every key of the site. It stands once, in the shell; nothing has to be done
// where a key is written, and what a part of the page does with the focus itself
// comes first.
//
// Where it goes, once the page has come to rest:
//
// 1. to the same key, where that is there again, or can be pressed again;
// 2. to the next one of its kind in the list it stood in: the next "Done";
// 3. to the key that stands in its place now, or after it, or else before it, in
//    the smallest part of the page that is left of where it stood;
// 4. to the name of the page, where all of the page is another.
//
// Not while the key of the keyboard is still down: the browser repeats the press,
// and one long Enter on "Done" would do the next ones as well.
//
// Only after a press with the keyboard: a mouse needs no focus, and on a phone a
// box that gets it opens the keys to type with. Never on another page: there the
// focus begins at the top, as the browser has it.

/** So long an answer may take before the focus is left where it fell. */
const WAITS_MS = 10_000;
/** The page is at rest when nothing of it has changed for so long. */
const REST_MS = 120;

const KEYS =
  'a[href], button, summary, select, input:not([type="hidden"]), textarea, [tabindex]:not([tabindex="-1"])';

interface Pressed {
  readonly key: HTMLElement;
  readonly words: string;
  /** What it stood in, from the inside out, as far as the page or the panel. */
  readonly within: readonly HTMLElement[];
  /** All that could be pressed before it. */
  readonly before: readonly HTMLElement[];
  readonly path: string;
}

const shown = (one: HTMLElement): boolean =>
  one.isConnected &&
  (one.checkVisibility?.({ visibilityProperty: true }) ?? true);
const usable = (one: HTMLElement): boolean =>
  shown(one) && !one.matches(':disabled');
/** Tab gets there: not each of a row of tabs. */
const onTheWay = (one: HTMLElement): boolean =>
  usable(one) && one.tabIndex >= 0;
const wordsOf = (one: HTMLElement): string =>
  (one.textContent || one.getAttribute('aria-label') || '')
    .trim()
    .replace(/\s+/gu, ' ');
const isRoot = (one: Element): boolean =>
  one.matches('main, dialog, [role="dialog"], body');
/** Nothing has it: the browser gives it to the page itself then. */
const isLost = (): boolean =>
  !document.activeElement || document.activeElement === document.body;
const comesAfter = (one: Node, other: Node): boolean =>
  Boolean(
    other.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING,
  );

function remember(key: HTMLElement): Pressed {
  const within: HTMLElement[] = [];
  let up = key.parentElement;
  while (up && !isRoot(up)) {
    within.push(up);
    up = up.parentElement;
  }
  const root = up ?? document.body;
  within.push(root);
  return {
    key,
    words: wordsOf(key),
    within,
    before: [...root.querySelectorAll<HTMLElement>(KEYS)].filter(
      (one) => one !== key && comesAfter(key, one),
    ),
    path: location.pathname,
  };
}

interface Place {
  readonly to: HTMLElement;
  /** Which of the boxes it stood in that is found in: 0 is the nearest. */
  readonly box: number;
}

/** Where the focus goes; null where there is nothing for it yet. */
function goesTo({ key, words, within, before }: Pressed): Place | null {
  if (usable(key)) return { to: key, box: 0 };
  // It is there, and waits for its answer.
  if (shown(key)) return null;
  const last = before.findLast((one) => one.isConnected);
  for (const [at, box] of within.entries()) {
    if (!shown(box)) continue;
    const keys = [...box.querySelectorAll<HTMLElement>(KEYS)].filter(onTheWay);
    const after = last ? keys.filter((one) => comesAfter(one, last)) : keys;
    const alike = (one: HTMLElement) =>
      one.tagName === key.tagName && wordsOf(one) === words;
    const same = words && (after.find(alike) ?? keys.findLast(alike));
    if (same) return { to: same, box: at };
    // Of the whole page only its name is left to go to.
    if (at === within.length - 1) break;
    if (keys.length) return { to: after[0] ?? keys.at(-1)!, box: at };
  }
  const root = within.at(-1)!;
  const name = (root.isConnected ? root : document).querySelector<HTMLElement>(
    'h1, h2',
  );
  if (name && !name.hasAttribute('tabindex')) name.tabIndex = -1;
  return name && { to: name, box: within.length - 1 };
}

/** Listens until what it gives back is called. */
export function keepFocus(): () => void {
  let forget: (() => void) | null = null;
  /** Enter or Space is down; and what waits until it is up again. */
  let down = false;
  let whenUp: (() => void) | null = null;

  function pressed(event: MouseEvent): void {
    forget?.();
    const key = document.activeElement;
    // A press with the keyboard is a click that no mouse has made.
    if (
      event.detail !== 0 ||
      !(key instanceof HTMLElement) ||
      key === document.body ||
      !(event.target instanceof Node) ||
      !key.contains(event.target)
    )
      return;
    const one = remember(key);
    /** What has it meanwhile, until the key itself is there again. */
    let meanwhile: Place | null = null;
    let rest: ReturnType<typeof setTimeout> | undefined;
    const look = (): void => {
      if (location.pathname !== one.path) return forget?.();
      if (down) return;
      const has = document.activeElement;
      // Somebody has it: the page has seen to it, or the member has gone on.
      if (!isLost() && has !== meanwhile?.to) {
        if (has !== key) forget?.();
        return;
      }
      const next = goesTo(one);
      if (!next || next.to === has) return;
      // It has been given on: only the same key takes it from there, or one that
      // has come nearer to where that stood.
      if (
        meanwhile &&
        has === meanwhile.to &&
        next.to !== key &&
        wordsOf(next.to) !== one.words &&
        next.box >= meanwhile.box
      )
        return;
      meanwhile = next;
      next.to.focus({ preventScroll: true });
    };
    const soon = (): void => {
      clearTimeout(rest);
      rest = setTimeout(look, REST_MS);
    };
    const watch = new MutationObserver(soon);
    watch.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['disabled', 'hidden', 'open'],
    });
    const over = setTimeout(() => forget?.(), WAITS_MS);
    whenUp = soon;
    forget = () => {
      whenUp = null;
      watch.disconnect();
      clearTimeout(rest);
      clearTimeout(over);
      forget = null;
    };
    soon();
  }
  const presses = ({ key }: KeyboardEvent): boolean =>
    key === 'Enter' || key === ' ';
  function keyDown(event: KeyboardEvent): void {
    if (presses(event)) down = true;
    // The member goes on by themselves.
    if (!event.repeat) forget?.();
  }
  function keyUp(event: KeyboardEvent): void {
    if (presses(event)) up();
  }
  function up(): void {
    down = false;
    whenUp?.();
  }
  const goesOn = (): void => forget?.();

  const heard = [
    ['click', pressed as (event: Event) => void],
    ['pointerdown', goesOn],
    ['keydown', keyDown as (event: Event) => void],
    ['keyup', keyUp as (event: Event) => void],
    // The whole window's, and not a key's that has lost the focus: it goes up in
    // another window, and nobody hears of it.
    ['blur', (event: Event) => event.target === event.currentTarget && up()],
  ] as const;
  for (const [name, on] of heard) window.addEventListener(name, on, true);
  return () => {
    for (const [name, on] of heard) window.removeEventListener(name, on, true);
    forget?.();
  };
}
