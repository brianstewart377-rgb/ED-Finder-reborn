// "Docked? Build it" at the top of a build's card:
// saying which real construction site a build of the plan is (first made for
// Build order's rows). EDDI's two real construction-site lists, on the two
// real orbital sites of one system, are the member's sites.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlanEvaluationV1 } from '$lib/api';
import type { HaulSite } from '$lib/api/client';
import {
  TWO_SITE_SYSTEM,
  realSites,
} from '$lib/features/haul/__fixtures__/real-sites';
import { compactPlanFixture } from './__fixtures__/compact-plan';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import { resolvePlanLocations } from './locations';
import SiteCard from './SiteCard.svelte';

const [newer, older] = realSites().filter(
  (site) => site.system_id64 === TWO_SITE_SYSTEM,
);

/** The card of the step `at` (counted from 0) of three builds in orbit. */
function showCard(
  at: number,
  realSitesHere: readonly HaulSite[] | null,
  {
    joined = {},
    change = () => {},
    onlook,
    evaluation = null,
  }: {
    joined?: Record<string, string>;
    change?: (fixture: ReturnType<typeof compactPlanFixture>) => void;
    onlook?: () => void;
    evaluation?: PlanEvaluationV1 | null;
  } = {},
) {
  const fixture = compactPlanFixture(2, 3);
  fixture.model.sites.forEach((site) => {
    site.status = 'planned';
    site.slot_kind = 'orbital';
  });
  change(fixture);
  const step = fixture.model.sites[at];
  const onupdate = vi.fn();
  const onlink = vi.fn();
  const onclose = vi.fn();
  const props = {
    site: step,
    model: fixture.model,
    facilities: fixture.facilities,
    locations: resolvePlanLocations(fixture.bodies),
    bodies: fixture.bodies,
    systemName: fixture.systemName,
    evaluation,
    stale: false,
    view: 'after_plan' as const,
    onclose,
    onupdate,
    onremove: vi.fn(),
    onselectsite: vi.fn(),
    onwhy: vi.fn(),
    oneconomywhy: vi.fn(),
    realSites: realSitesHere,
    joined,
    onlink,
    onlook,
  };
  const view = render(SiteCard, props);
  return { ...view, props, step, onupdate, onlink, onclose };
}
const opener = () => screen.getByRole('button', { name: 'Docked? Build it' });
const noOpener = () =>
  expect(screen.queryByRole('button', { name: 'Docked? Build it' })).toBeNull();
const card = () =>
  document.querySelector<HTMLElement>('[data-plan-site-card]')!;

afterEach(cleanup);

describe('"Docked? Build it" on a build’s card', () => {
  it('stands on a planned build’s card for a member, before all there is to fill in, and of one being built only when Haul has a site it could be', () => {
    // The Primary Port too, whose card has no Remove build.
    for (const at of [0, 1]) {
      const { step } = showCard(at, [newer, older]);
      const button = opener();
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(button).toHaveAttribute(
        'data-testid',
        `plan-docked-${step.site_id}`,
      );
      expect(
        button.compareDocumentPosition(screen.getByLabelText('Facility')),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(screen.queryByTestId('plan-docked-box')).toBeNull();
      cleanup();
    }
    // A planned build has it before Haul has read any site here.
    showCard(1, []);
    opener();
    cleanup();
    const building = (made: ReturnType<typeof compactPlanFixture>) => {
      made.model.sites[1].status = 'building';
    };
    showCard(1, [newer], { change: building });
    opener();
    cleanup();
    showCard(1, [], { change: building });
    noOpener();
  });

  it('is not on a finished or demolished build, nor shown to a visitor', () => {
    for (const status of ['complete', 'demolished'] as const) {
      showCard(1, [newer, older], {
        change: (made) => {
          made.model.sites[1].status = status;
        },
      });
      noOpener();
      cleanup();
    }
    showCard(1, null);
    noOpener();
    expect(screen.queryByTestId('plan-card-real-site')).toBeNull();
  });

  it('offers the site docked at last first, and links it on "Yes, this is it"', async () => {
    const { step, onupdate, onlink } = showCard(1, [older, newer]);
    await fireEvent.click(opener());
    const box = screen.getByTestId('plan-docked-box');
    expect(card()).toContainElement(box);
    expect(opener()).toHaveAttribute('aria-expanded', 'true');
    expect(box).toHaveTextContent('Have you placed step 2');
    const choices = within(box).getAllByRole('radio') as HTMLInputElement[];
    expect(choices.map((choice) => Number(choice.value))).toEqual([
      newer.market_id,
      older.market_id,
    ]);
    // The newest is chosen already, and the hand is on it.
    expect(choices[0].checked).toBe(true);
    await vi.waitFor(() => expect(choices[0]).toHaveFocus());
    // Nothing is linked by opening it.
    expect(onlink).not.toHaveBeenCalled();
    expect(onupdate).not.toHaveBeenCalled();
    await fireEvent.click(within(box).getByTestId('plan-docked-yes'));
    expect(onlink).toHaveBeenCalledTimes(1);
    expect(onlink).toHaveBeenCalledWith(step.site_id, newer.market_id);
    // The step is now being built, and has the game's name for it.
    expect(onupdate).toHaveBeenCalledWith(step.site_id, {
      status: 'building',
      name: newer.site_name,
    });
    expect(screen.queryByTestId('plan-docked-box')).toBeNull();
  });

  it("links the other site when the member picks it, and keeps the step's own name when asked", async () => {
    const { step, onupdate, onlink } = showCard(2, [older, newer]);
    await fireEvent.click(opener());
    await fireEvent.click(
      screen.getByTestId(`plan-docked-site-${older.market_id}`),
    );
    await fireEvent.click(screen.getByTestId('plan-docked-rename'));
    await fireEvent.click(screen.getByTestId('plan-docked-yes'));
    expect(onlink).toHaveBeenCalledWith(step.site_id, older.market_id);
    expect(onupdate).toHaveBeenCalledWith(step.site_id, {
      status: 'building',
    });
  });

  it('is left alone by Cancel and by Escape, and the hand goes back to the button', async () => {
    const { onupdate, onlink, onclose } = showCard(0, [newer]);
    await fireEvent.click(opener());
    await fireEvent.click(screen.getByTestId('plan-docked-no'));
    expect(screen.queryByTestId('plan-docked-box')).toBeNull();
    await vi.waitFor(() => expect(opener()).toHaveFocus());
    await fireEvent.click(opener());
    await fireEvent.keyDown(screen.getByTestId('plan-docked-yes'), {
      key: 'Escape',
    });
    expect(screen.queryByTestId('plan-docked-box')).toBeNull();
    await vi.waitFor(() => expect(opener()).toHaveFocus());
    // Only the box closed: the card is still open.
    expect(onclose).not.toHaveBeenCalled();
    expect(onlink).not.toHaveBeenCalled();
    expect(onupdate).not.toHaveBeenCalled();
  });

  it('says what to do when Haul has no site for the step, and can look again', async () => {
    const onlook = vi.fn();
    // The only site here is in orbit, and the step is on the surface.
    const { onlink } = showCard(1, [newer], {
      onlook,
      change: (made) => {
        made.model.sites[1].slot_kind = 'surface';
      },
    });
    await fireEvent.click(opener());
    const box = screen.getByTestId('plan-docked-box');
    expect(box).toHaveTextContent(
      'Haul has no construction site of yours in this system that is not already a step of the plan.',
    );
    expect(box).toHaveTextContent(
      '1 other site here is in orbit, and this step is on the surface, so it cannot be this step.',
    );
    expect(box).toHaveTextContent('Dock at the site with EDMC running');
    expect(within(box).queryByTestId('plan-docked-yes')).toBeNull();
    await fireEvent.click(within(box).getByTestId('plan-docked-look'));
    expect(onlook).toHaveBeenCalledTimes(1);
    expect(onlink).not.toHaveBeenCalled();
  });

  it('shows on a linked build’s card how far along the real site is, in place of the button', async () => {
    const change = (made: ReturnType<typeof compactPlanFixture>) => {
      made.model.sites[1].status = 'building';
    };
    const { step } = showCard(1, [newer, older], {
      change,
      joined: { [String(newer.market_id)]: 'site-2' },
    });
    expect(step.site_id).toBe('site-2');
    const line = screen.getByTestId('plan-card-real-site');
    expect(line).toHaveTextContent(newer.site_name ?? '');
    expect(line).toHaveTextContent(
      `${Math.floor(newer.progress * 100 + 1e-9)}% done`,
    );
    expect(line).toHaveTextContent('still to deliver');
    noOpener();
    // Its goods are one press away, and nothing is to shop for as if planned.
    const goods = screen.getByRole('link', { name: /^Its goods in Haul: /u });
    expect(goods).toHaveAttribute(
      'href',
      `/build/haul?system=42&build=${newer.market_id}`,
    );
    expect(
      goods.compareDocumentPosition(screen.getByLabelText('Facility')),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByRole('link', { name: /^Shop for this/u })).toBeNull();
    cleanup();
    // Another build's card is not that site.
    showCard(2, [newer, older], {
      change,
      joined: { [String(newer.market_id)]: 'site-2' },
    });
    expect(screen.queryByTestId('plan-card-real-site')).toBeNull();
    expect(
      screen.queryByRole('link', { name: /^Its goods in Haul/u }),
    ).toBeNull();
    opener();
  });

  it('has no estimate of the tonnes where the real site says them', () => {
    // A real check's own tonnes, on this step: it is linked, and still only
    // planned here, as with "follow the game" switched off.
    const real = evaluated.answer as unknown as PlanEvaluationV1;
    const evaluation = {
      ...real,
      cargo: {
        ...real.cargo!,
        first_port: null,
        sites: [{ ...real.cargo!.sites[0], site_id: 'site-2' }],
      },
    };
    showCard(1, [newer, older], { evaluation });
    expect(screen.getByText(/ to haul \(estimate\)\.$/u)).toBeVisible();
    cleanup();
    showCard(1, [newer, older], {
      evaluation,
      joined: { [String(newer.market_id)]: 'site-2' },
    });
    expect(screen.getByTestId('plan-card-real-site')).toHaveTextContent(
      'still to deliver',
    );
    expect(screen.queryByText(/ to haul \(estimate\)/u)).toBeNull();
  });

  it('puts the hand on the card’s name once the build is linked, as the button has gone', async () => {
    const { rerender, props, step } = showCard(1, [newer]);
    await fireEvent.click(opener());
    await fireEvent.click(screen.getByTestId('plan-docked-yes'));
    await rerender({
      ...props,
      joined: { [String(newer.market_id)]: step.site_id },
    });
    noOpener();
    await vi.waitFor(() =>
      expect(screen.getByRole('heading', { level: 2 })).toHaveFocus(),
    );
  });

  it('has no accessibility problems with the box open, or once linked', async () => {
    const check = async () =>
      expect(
        await axe.run(card(), { rules: { region: { enabled: false } } }),
      ).toHaveProperty('violations', []);
    showCard(1, [newer, older]);
    await fireEvent.click(opener());
    await check();
    cleanup();
    showCard(1, [newer], { joined: { [String(newer.market_id)]: 'site-2' } });
    screen.getByTestId('plan-card-real-site');
    await check();
  });
});
