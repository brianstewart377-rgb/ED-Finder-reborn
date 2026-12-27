/**
 * On a phone a side panel or a pop-out covers the page and looks like one, so
 * the phone's own Back has to shut it and not leave the page under it.
 *
 * Each one that covers the page has a step of its own in the browser's
 * history, at the same address as the page. Going back from it shuts the
 * panel; shutting the panel by its key takes the step away again.
 *
 * The step is a copy of the page's own, with a mark on it. SvelteKit knows its
 * steps by their number, so it takes the two for one and does nothing between
 * them: no loading, no scrolling. Its own `pushState` would keep the mark in
 * `page.state`, which Find hands on to the next page.
 *
 * A page that changes its address in place while a panel is open (Plan does,
 * for Build order) writes over our step and its mark. So what we put there is
 * remembered, and the new address goes back with us to the page's own step.
 */
import { navigating } from '$app/state';

const MARK = 'ed-finder:over';
/** SvelteKit's number of a step. */
const NUMBER = 'sveltekit:history';
/** The part of the window's width from which a panel is over the whole page. */
const WHOLE = 0.8;

interface Cover {
  readonly shut: () => void;
  /** The page's step as it opened. */
  readonly on: unknown;
  /** Whether the step for it is ours. Else the page has taken one itself, as
   * Find does for the system that is chosen. Not known until it is settled. */
  ours?: boolean;
}
/** What covers the page now, the lowest first. */
let covers: Cover[] = [];
let waiting = false;
/** How many steps of ours lie on the page's own, and on which. */
let put: { on: unknown; steps: number } = { on: undefined, steps: 0 };
/** The next move through the history is ours, and shuts nothing: what the step
 * we leave says, and how many of ours are left after it. */
let stepping: { state: object; at: string; left: number } | null = null;
/** The page that was last pressed on. */
let pressedOn: string | null = null;

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => void moved());
  window.addEventListener('click', () => (pressedOn = location.pathname), true);
}

const soon = () => new Promise((done) => setTimeout(done));
const here = (): unknown => history.state?.[NUMBER];
/** How many of the history's steps up to here are for something that covers
 * the page. */
const steps = (): number =>
  put.on === here() ? put.steps : Number(history.state?.[MARK] ?? 0);
/** What covers this page and has, or is to have, a step of ours. */
const ourOwn = () => covers.filter(({ ours, on }) => ours && on === here());
function marked(state: object, count: number): object {
  const { [MARK]: _, ...own } = state as Record<string, unknown>;
  return count > 0 ? { ...own, [MARK]: count } : own;
}
function stepBack(by: number): void {
  stepping = { state: history.state, at: location.href, left: steps() - by };
  history.go(-by);
}
/** The site's router is through with what it was doing. */
async function arrived(): Promise<void> {
  while (navigating.to) {
    await navigating.complete?.catch(() => {});
    await soon();
  }
}

/** Makes the steps as many as there are covers. One that takes the place of
 * another leaves them as they were, so it waits until both are through. After
 * a link in a panel the step stays behind the new page, and is passed over on
 * the way back. */
async function settle(): Promise<void> {
  if (waiting) return;
  waiting = true;
  await soon();
  await arrived();
  waiting = false;
  for (const cover of covers) cover.ours ??= cover.on === here();
  const before = steps();
  const wanted = ourOwn().length;
  if (wanted < before) return stepBack(before - wanted);
  // The page may have written over the mark.
  if (before > 0) history.replaceState(marked(history.state, before), '');
  for (let step = before + 1; step <= wanted; step += 1)
    history.pushState(marked(history.state, step), '');
  put = { on: here(), steps: wanted };
}

async function moved(): Promise<void> {
  if (stepping) {
    const { state, at, left } = stepping;
    stepping = null;
    history.replaceState(marked(state, left), '', at);
    put = { on: here(), steps: left };
    return;
  }
  const left = Number(history.state?.[MARK] ?? 0);
  put = { on: here(), steps: left };
  const first = ourOwn().at(left);
  // Back from our step, and what lies over it goes too; or from the page's own.
  const gone = first
    ? covers.slice(covers.indexOf(first))
    : covers.filter(({ ours }) => !ours);
  for (const { shut } of gone.reverse()) shut();
  if (left <= ourOwn().length) return;
  // On a step whose panel is gone. Back from another page: go on to the page
  // itself, so that no press of Back does nothing. (Forward onto it: stay.)
  await soon();
  if (!navigating.to || (navigating.delta ?? 0) >= 0) return;
  await arrived();
  const over = steps() - ourOwn().length;
  if (over > 0) stepBack(over);
}

/** While something covers the page: `shut` is what Back does to it. Nothing
 * where it leaves room beside it, or where the member did not press for it on
 * this page: the address opened it, and Back is the way to where they came
 * from. Gives what to call once it is shut. */
export function backCloses(element: HTMLElement, shut: () => void): () => void {
  if (
    element.getBoundingClientRect().width < window.innerWidth * WHOLE ||
    pressedOn !== location.pathname
  )
    return () => {};
  const mine: Cover = { shut, on: here() };
  covers.push(mine);
  void settle();
  return () => {
    covers = covers.filter((one) => one !== mine);
    void settle();
  };
}
