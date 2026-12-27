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
 */
import { navigating } from '$app/state';

const MARK = 'ed-finder:over';
/** The part of the window's width from which a panel is over the whole page. */
const WHOLE = 0.8;

interface Cover {
  readonly shut: () => void;
  /** The page's address as it opened. */
  readonly at: string;
  /** Whether the step for it is ours. Else the page has taken one itself, as
   * Find does for the system that is chosen. */
  ours: boolean;
}
/** What covers the page now, the lowest first. */
let covers: Cover[] = [];
let waiting = false;
/** The next move through the history is ours, and shuts nothing. */
let stepping = false;
/** The page that was last pressed on. */
let pressedOn: string | null = null;

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => void moved());
  window.addEventListener('click', () => (pressedOn = location.pathname), true);
}

/** How many of the history's steps up to here are for something that covers
 * the page. */
const steps = (): number => Number(history.state?.[MARK] ?? 0);
const soon = () => new Promise((done) => setTimeout(done));
function stepBack(by: number): void {
  stepping = true;
  history.go(-by);
}

/** Makes the steps as many as there are covers. One that takes the place of
 * another leaves them as they were, so it waits until both are through. */
async function settle(): Promise<void> {
  if (waiting) return;
  waiting = true;
  await soon();
  waiting = false;
  const before = steps();
  for (const [index, cover] of covers.filter(({ ours }) => ours).entries())
    if (index >= before && (navigating.to || cover.at !== location.href))
      cover.ours = false;
  // A link in the panel was pressed: the step stays behind the new page, and
  // is passed over on the way back.
  if (navigating.to) return;
  const wanted = covers.filter(({ ours }) => ours).length;
  if (wanted < before) stepBack(before - wanted);
  for (let step = before + 1; step <= wanted; step += 1)
    history.pushState({ ...history.state, [MARK]: step }, '');
}

async function moved(): Promise<void> {
  if (stepping) {
    stepping = false;
    return;
  }
  const left = steps();
  const first = covers.filter(({ ours }) => ours).at(left);
  // Back from our step, and what lies over it goes too; or from the page's own.
  const gone = first
    ? covers.slice(covers.indexOf(first))
    : covers.filter(({ ours }) => !ours);
  for (const { shut } of gone.reverse()) shut();
  if (left <= covers.length) return;
  // On a step whose panel is gone. Back from another page: go on to the page
  // itself, so that no press of Back does nothing. (Forward onto it: stay.)
  await soon();
  if (!navigating.to || (navigating.delta ?? 0) >= 0) return;
  await navigating.complete;
  await soon();
  const over = steps() - covers.length;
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
  const mine: Cover = { shut, at: location.href, ours: true };
  covers.push(mine);
  void settle();
  return () => {
    covers = covers.filter((one) => one !== mine);
    void settle();
  };
}
