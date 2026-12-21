// A step linked to a real construction site, set to demolished on its card:
// the card asks whether to take the site off Haul too (first made for Build
// order's Edit). EDDI's two real construction-site lists, on the two real
// orbital sites of one system, are the member's sites.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HaulSite } from '$lib/api/client';
import {
  TWO_SITE_SYSTEM,
  realSites,
} from '$lib/features/haul/__fixtures__/real-sites';
import { compactPlanFixture } from './__fixtures__/compact-plan';
import { resolvePlanLocations } from './locations';
import SiteCard from './SiteCard.svelte';

const [newer, older] = realSites().filter(
  (site) => site.system_id64 === TWO_SITE_SYSTEM,
);

/** The card of a step; the second step is the real site `linked`. */
function showCard(
  siteId: string,
  linked: HaulSite,
  // null: a page that cannot take a site off Haul (a visitor's).
  onoffhaul: ((marketId: number) => Promise<void>) | null = vi
    .fn<(marketId: number) => Promise<void>>()
    .mockResolvedValue(),
) {
  const fixture = compactPlanFixture(2, 3);
  fixture.model.sites.forEach((step) => {
    step.status = 'building';
    step.slot_kind = 'orbital';
  });
  const onupdate = vi.fn();
  const onasking = vi.fn();
  const onclose = vi.fn();
  const view = render(SiteCard, {
    site: fixture.model.sites.find((step) => step.site_id === siteId)!,
    model: fixture.model,
    facilities: fixture.facilities,
    locations: resolvePlanLocations(fixture.bodies),
    bodies: fixture.bodies,
    systemName: fixture.systemName,
    evaluation: null,
    stale: false,
    view: 'after_plan',
    onclose,
    onupdate,
    onremove: vi.fn(),
    onselectsite: vi.fn(),
    onwhy: vi.fn(),
    oneconomywhy: vi.fn(),
    realSites: [linked, linked === older ? newer : older],
    joined: { [String(linked.market_id)]: fixture.model.sites[1].site_id },
    onoffhaul: onoffhaul ?? undefined,
    onasking,
  });
  return { ...view, fixture, onupdate, onasking, onclose, onoffhaul };
}

const status = () => screen.getByRole('combobox', { name: 'Status' });
const setStatus = (value: string) =>
  fireEvent.change(status(), { target: { value } });

afterEach(cleanup);

describe('setting a linked step to demolished on its card offers to take its site off Haul', () => {
  it('asks under Status, takes the site off Haul on "Yes", and says it has', async () => {
    const { onupdate, onoffhaul, onasking } = showCard('site-2', newer);
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
    await setStatus('demolished');
    // The plan is changed at once, as before.
    expect(onupdate).toHaveBeenCalledWith('site-2', { status: 'demolished' });
    const strip = screen.getByTestId('plan-off-haul');
    // On the card, straight under the Status it was asked by.
    expect(strip.closest('[data-plan-site-card]')).toHaveAttribute(
      'data-plan-site-card',
      'site-2',
    );
    expect(status().closest('label')!.nextElementSibling).toBe(strip);
    expect(strip).toHaveTextContent(`Take ${newer.site_name} off Haul too?`);
    expect(strip).toHaveTextContent(
      'The game does not tell Haul when a site is demolished',
    );
    // The page hears which site is being asked about, so that Build order
    // does not list it as not in the plan.
    expect(onasking).toHaveBeenLastCalledWith(newer.market_id);
    await vi.waitFor(() =>
      expect(within(strip).getByTestId('plan-off-haul-yes')).toHaveFocus(),
    );
    // Nothing is taken off until the member says so.
    expect(onoffhaul).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByTestId('plan-off-haul-yes'));
    await vi.waitFor(() =>
      expect(onoffhaul).toHaveBeenCalledWith(newer.market_id),
    );
    expect(onoffhaul).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(screen.getByTestId('plan-off-haul')).toHaveTextContent(
        `${newer.site_name} is off your Haul list.`,
      ),
    );
    await fireEvent.click(screen.getByTestId('plan-off-haul-ok'));
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
    expect(onasking).toHaveBeenLastCalledWith(null);
    await vi.waitFor(() => expect(status()).toHaveFocus());
  });

  it('leaves the site in Haul when the member says so, or presses Escape, and the card stays open', async () => {
    const { onoffhaul, onclose, onasking } = showCard('site-2', newer);
    await setStatus('demolished');
    await fireEvent.click(screen.getByTestId('plan-off-haul-no'));
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
    expect(onasking).toHaveBeenLastCalledWith(null);
    await setStatus('building');
    await setStatus('demolished');
    await fireEvent.keyDown(screen.getByTestId('plan-off-haul-yes'), {
      key: 'Escape',
    });
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
    expect(onclose).not.toHaveBeenCalled();
    expect(onoffhaul).not.toHaveBeenCalled();
  });

  it('says why when the site will not, and can be tried again', async () => {
    const onoffhaul = vi
      .fn<(marketId: number) => Promise<void>>()
      .mockRejectedValue(new Error('Removing a build is not set up yet.'));
    showCard('site-2', newer, onoffhaul);
    await setStatus('demolished');
    await fireEvent.click(screen.getByTestId('plan-off-haul-yes'));
    expect(
      await screen.findByTestId('plan-off-haul-problem'),
    ).toHaveTextContent('Removing a build is not set up yet.');
    expect(screen.getByTestId('plan-off-haul-yes')).not.toBeDisabled();
    expect(screen.getByTestId('plan-off-haul')).not.toHaveTextContent(
      'is off your Haul list',
    );
  });

  it('does not ask for a step with no real site, for a finished site, for another status, or with nothing to take it off', async () => {
    // The third step is no real site.
    const plain = showCard('site-3', newer);
    await setStatus('demolished');
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
    expect(plain.onasking).not.toHaveBeenCalled();
    cleanup();
    // Another status of the linked step asks nothing, and takes a question
    // that was open away.
    const linked = showCard('site-2', newer);
    await setStatus('demolished');
    expect(screen.getByTestId('plan-off-haul')).toBeTruthy();
    await setStatus('complete');
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
    expect(linked.onasking).toHaveBeenLastCalledWith(null);
    expect(linked.onoffhaul).not.toHaveBeenCalled();
    cleanup();
    // A finished site is not in Haul's list of builds: nothing to take off.
    showCard('site-2', { ...newer, state: 'complete' });
    await setStatus('demolished');
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
    cleanup();
    // A page that cannot take it off (a visitor's) does not ask.
    showCard('site-2', newer, null);
    await setStatus('demolished');
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
  });

  it('stops asking when the card closes', async () => {
    const { onasking, unmount } = showCard('site-2', newer);
    await setStatus('demolished');
    expect(onasking).toHaveBeenLastCalledWith(newer.market_id);
    unmount();
    expect(onasking).toHaveBeenLastCalledWith(null);
  });

  it('has no accessibility problems while it asks', async () => {
    showCard('site-2', newer);
    await setStatus('demolished');
    expect(
      await axe.run(document.querySelector('[data-plan-site-card]')!, {
        rules: { region: { enabled: false } },
      }),
    ).toHaveProperty('violations', []);
  });
});
