// "Shop for this" on a planned build's card and on the cargo panel: the way to
// Haul before the build is started. The plan is a real one of 50 steps, with
// Plan's own check of it.
import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HaulSite, PlanEvaluationV1 } from '$lib/api/client';
import {
  BODIES,
  FACILITIES,
  PLAN_SYSTEM,
  PLAN_SYSTEM_NAME,
  STEPS,
} from '$lib/features/haul/__fixtures__/plans';
import checked from './__fixtures__/plan-evaluate-real.json';
import { resolvePlanLocations } from './locations';
import type { PlannerModel } from './model';
import SiteCard from './SiteCard.svelte';

const model: PlannerModel = {
  system_id64: PLAN_SYSTEM,
  sites: STEPS,
  slots: {},
};
const bodies = BODIES as unknown as Parameters<typeof resolvePlanLocations>[0];
const [planned] = STEPS.filter((step) => step.status === 'planned');

function showCard(
  site: (typeof STEPS)[number],
  realSites: HaulSite[] | null,
  joined: Record<string, string> = {},
) {
  render(SiteCard, {
    site,
    model,
    facilities: FACILITIES,
    locations: resolvePlanLocations(bodies),
    bodies,
    systemName: PLAN_SYSTEM_NAME,
    evaluation: checked.answer as unknown as PlanEvaluationV1,
    stale: false,
    view: 'after_plan',
    onclose: vi.fn(),
    onupdate: vi.fn(),
    onremove: vi.fn(),
    onselectsite: vi.fn(),
    onwhy: vi.fn(),
    oneconomywhy: vi.fn(),
    realSites,
    joined,
  });
  return screen.queryByRole('link', { name: /^Shop for this/u });
}

afterEach(cleanup);

describe('"Shop for this" on a build\'s card', () => {
  it('opens Haul on that step, with where to buy its goods', () => {
    expect(showCard(planned, [])).toHaveAttribute(
      'href',
      `/build/haul?system=${PLAN_SYSTEM}&buy=plan%3A${planned.site_id}`,
    );
  });

  it('is not there for a visitor, nor for a build that is a real site already or is started', () => {
    expect(showCard(planned, null)).toBeNull();
    cleanup();
    const site: HaulSite = {
      market_id: 5,
      read_at: '2026-12-10T10:00:00Z',
      system_id64: PLAN_SYSTEM,
      site_name: 'Womack Landing',
      progress: 0.1,
      state: 'building',
      left_t: 100,
    };
    expect(showCard(planned, [site], { '5': planned.site_id })).toBeNull();
    cleanup();
    const started = STEPS.find((step) => step.status === 'building')!;
    expect(showCard(started, [])).toBeNull();
  });
});
