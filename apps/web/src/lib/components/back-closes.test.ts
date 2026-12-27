import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SidePanelTestHost from './SidePanelTestHost.svelte';

type Way = { to: object | null; delta?: number; complete?: Promise<void> };
const { way } = vi.hoisted(() => ({ way: { to: null } as Way }));
vi.mock('$app/state', () => ({ navigating: way }));

const PHONE = 390;
/** How much of the window a panel takes. */
let share = 1;
const steps = () => Number(history.state?.['ed-finder:over'] ?? 0);
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
/** By its id: a panel that is shut has no role to be found by. */
const panel = (id: string) => screen.getByTestId(id);
const settled = () => new Promise((done) => setTimeout(done, 60));

describe('Back on a phone, with something over the page', () => {
  let before = 0;
  beforeEach(async () => {
    share = 1;
    Object.assign(way, { to: null, delta: undefined, complete: undefined });
    vi.stubGlobal('innerWidth', PHONE);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, 0, PHONE * share, 844),
    );
    // A page of its own for each test, with one before it.
    history.pushState({ page: 'before' }, '', '/before');
    history.pushState({ page: 'here' }, '', '/here?tab=2');
    before = history.length;
  });
  afterEach(async () => {
    cleanup();
    await settled();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shuts the side panel, and stays on the page', async () => {
    render(SidePanelTestHost);
    await press('Open first');
    await waitFor(() => expect(steps()).toBe(1));
    // The step is the page's own, so the site's router sees no other page.
    expect(history.state.page).toBe('here');
    expect(location.pathname + location.search).toBe('/here?tab=2');
    history.back();
    await waitFor(() => expect(panel('first')).not.toBeVisible());
    await settled();
    expect(history.state).toEqual({ page: 'here' });
    history.back();
    await waitFor(() => expect(location.pathname).toBe('/before'));
  });

  it('leaves nothing behind when the panel is shut by its key', async () => {
    render(SidePanelTestHost);
    await press('Open first');
    await waitFor(() => expect(steps()).toBe(1));
    await fireEvent.click(screen.getByTestId('first-close'));
    await waitFor(() => expect(steps()).toBe(0));
    expect(location.pathname).toBe('/here');
    history.back();
    await waitFor(() => expect(location.pathname).toBe('/before'));
  });

  it('goes back one at a time: the pop-out, then the panel under it', async () => {
    render(SidePanelTestHost);
    await press('Open first');
    await waitFor(() => expect(steps()).toBe(1));
    await press('Open pop-out');
    await waitFor(() => expect(steps()).toBe(2));
    history.back();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Pop-out' })).toBeNull(),
    );
    expect(panel('first')).toBeVisible();
    await settled();
    expect(steps()).toBe(1);
    history.back();
    await waitFor(() => expect(panel('first')).not.toBeVisible());
  });

  it('takes one step for a panel and the one that takes its place', async () => {
    render(SidePanelTestHost);
    await press('Open first');
    await waitFor(() => expect(steps()).toBe(1));
    await press('Second from first');
    await settled();
    expect(steps()).toBe(1);
    expect(history.length).toBe(before + 1);
    history.back();
    await waitFor(() => expect(panel('second')).not.toBeVisible());
    await settled();
    expect(steps()).toBe(0);
  });

  it('leaves Back alone beside the page', async () => {
    share = 0.35;
    render(SidePanelTestHost);
    await press('Open first');
    await settled();
    expect(steps()).toBe(0);
  });

  it('leaves Back alone for a panel that the address opened', async () => {
    // Pressed for on another page, by a link to this one.
    await fireEvent.click(document.body);
    history.pushState({ page: 'next' }, '', '/next?buy=1');
    render(SidePanelTestHost, { openFirst: true });
    await settled();
    expect(panel('first')).toBeVisible();
    expect(steps()).toBe(0);
    // Opened again by hand, it is like any other.
    await fireEvent.click(screen.getByTestId('first-close'));
    await press('Open first');
    await waitFor(() => expect(steps()).toBe(1));
  });

  it('takes no second step where the page has taken one for it', async () => {
    render(SidePanelTestHost);
    await press('Open first');
    history.pushState({ page: 'here' }, '', '/here?tab=2&selected=1');
    await settled();
    expect(steps()).toBe(0);
    expect(history.length).toBe(before + 1);
    // Something over it, shut by its own key, leaves it open.
    await press('Open pop-out');
    await waitFor(() => expect(steps()).toBe(1));
    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(steps()).toBe(0));
    await settled();
    expect(panel('first')).toBeVisible();
    // Back from the page's own step shuts it all the same.
    history.back();
    await waitFor(() => expect(panel('first')).not.toBeVisible());
    expect(location.search).toBe('?tab=2');
  });

  it('goes on to the page itself, back from one that a link in the panel led to', async () => {
    const { unmount } = render(SidePanelTestHost);
    await press('Open first');
    await waitFor(() => expect(steps()).toBe(1));
    // As the router leaves for another page, and then comes back.
    way.to = {};
    unmount();
    await settled();
    expect(steps()).toBe(1);
    history.pushState({ page: 'after' }, '', '/after');
    way.to = null;

    let arrived = () => {};
    Object.assign(way, {
      to: {},
      delta: -1,
      complete: new Promise<void>((done) => (arrived = done)),
    });
    history.back();
    await waitFor(() => expect(location.pathname).toBe('/here'));
    render(SidePanelTestHost);
    await settled();
    expect(steps(), 'not before the page is there').toBe(1);
    way.to = null;
    arrived();
    await waitFor(() => expect(steps()).toBe(0));
    expect(history.state).toEqual({ page: 'here' });
  });
});
