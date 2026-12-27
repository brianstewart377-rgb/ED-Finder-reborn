// "What it sells" on a port's card, and the whole system as one shop in the
// Port economies panel, on a real system: its real 50-site plan, Plan's own
// check of it and what Plan says each port sells. Each fixture's `source`
// says how it was made.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import type { PlanCatalogueV1, PlanPortGoodsV1 } from '$lib/api/client';
import recorded from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import goodsFile from './__fixtures__/plan-goods-real.json';
import real from './__fixtures__/plan-propose-real.json';
import EconomyBars from './EconomyBars.svelte';
import { goodsTable } from './goods';
import { resolvePlanLocations } from './locations';
import type { PlannerModel, PlannerSite } from './model';
import SiteCardTestHost from './SiteCardTestHost.svelte';

const facilities = recorded.facilities as PlanFacilityV1[];
const bodies = real.bodies as PlanBodiesV1;
const goods = goodsTable({
  ...recorded,
  ...goodsFile.catalogue,
} as unknown as PlanCatalogueV1);
const evaluation = {
  ...evaluated.answer,
  goods: goodsFile.goods,
} as unknown as PlanEvaluationV1;
const model = {
  system_id64: bodies.system_id64,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
} as PlannerModel;

function show(
  siteId: string,
  options: {
    view?: 'now' | 'after_plan';
    evaluation?: PlanEvaluationV1;
    goods?: typeof goods;
  } = {},
) {
  return render(SiteCardTestHost, {
    model: structuredClone(model),
    siteId,
    facilities,
    locations: resolvePlanLocations(bodies),
    bodies,
    systemName: real.system_name,
    evaluation,
    goods,
    ...options,
  });
}
const card = () => screen.getByRole('region', { name: /^What it sells/ });
const items = (name: string | RegExp) =>
  within(screen.getByRole('list', { name }))
    .getAllByRole('listitem', { hidden: true })
    .map((item) => item.textContent?.trim());

afterEach(cleanup);

describe('what it sells, on the card', () => {
  it('lists the goods under the economy they come with, before the economies', () => {
    show('site-08');
    expect(within(card()).getByText('27')).toBeVisible();
    expect(card()).toHaveTextContent('27 of 55 building goods');
    expect(items('Sold, from Refinery')).toEqual(
      expect.arrayContaining(['Aluminium', 'CMM Composite', 'Steel']),
    );
    expect(items('Sold, from Industrial')).toContain('Power Generators');
    const parts = [
      ...document.querySelectorAll('[data-plan-site-card] .site-card-part h3'),
    ].map((heading) => heading.textContent?.trim());
    const at = parts.indexOf('What it sells · Whole plan built');
    expect(parts[at + 1]).toBe('Economy · Whole plan built');
  });

  it('folds what it may sell and what it will not, and promises no amounts', async () => {
    show('site-08');
    const folds = within(card()).getAllByRole('group');
    expect(folds.map((fold) => (fold as HTMLDetailsElement).open)).toEqual([
      false,
      false,
    ]);
    await fireEvent.click(within(card()).getByText('Perhaps 12'));
    const [first] = within(
      screen.getByRole('list', { name: 'Perhaps sold' }),
    ).getAllByRole('listitem');
    expect(first).toHaveTextContent(/\d+ in 100/);
    expect(card()).toHaveTextContent('A new port has little of each at first.');
    await fireEvent.click(
      within(card()).getByRole('button', {
        name: 'Its two strongest economies decide this',
      }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'From 6,810 real ports, read 10 December to 22 December 2026.',
    );
  });

  it('follows Built so far', () => {
    show('site-08', { view: 'now' });
    expect(
      screen.getByRole('region', { name: 'What it sells · Built so far' }),
    ).toHaveTextContent(
      `${goodsFile.goods.now.find((port) => port.site_id === 'site-08')!.sells.length} of 55 building goods`,
    );
  });

  it('says a port may have no market, and what opens it for certain', () => {
    // A scientific outpost whose Comm station is not built yet.
    show('site-02', { view: 'now' });
    expect(card()).toHaveTextContent(
      'Perhaps no market yet. A Comm station or Relay station at this body opens it for certain, or a Space bar, Outpost hub or Tourist installation anywhere in the system.',
    );
    expect(within(card()).getByText('What it would sell')).toBeVisible();
    cleanup();
    show('site-02');
    expect(card()).not.toHaveTextContent('no market yet');
  });

  it('says which economies are level for second place', () => {
    show('site-02');
    expect(card()).toHaveTextContent(
      'Military and Tourism are level for second place.',
    );
  });

  it('names goods that are too close to call', () => {
    const level = structuredClone(evaluation) as PlanEvaluationV1;
    const port = level.goods!.after_plan.find(
      (item) => item.site_id === 'site-08',
    ) as PlanPortGoodsV1;
    port.sells = port.sells.filter((symbol) => symbol !== 'steel');
    port.too_close = ['steel'];
    show('site-08', { evaluation: level });
    expect(items('Too close to call')).toEqual(['Steel']);
  });

  it('says it does not know, where the kind of body is not known', () => {
    const unknown = structuredClone(evaluation) as PlanEvaluationV1;
    // The engine's own note for such a body: a Coriolis's, and an industrial
    // outpost's, which starts with its own economy whatever the body.
    for (const id of ['site-04', 'site-08'])
      unknown.economies.notes.push({
        code: 'unknown_body_kind',
        site_id: null,
        body_ref: model.sites.find((site) => site.site_id === id)!.body_ref,
        message: 'Body kind is unknown; no inherited own economies.',
      });
    show('site-08', { evaluation: unknown });
    expect(card()).toHaveTextContent('27 of 55');
    cleanup();
    show('site-04', { evaluation: unknown });
    expect(card()).toHaveTextContent(/^What it sells.*Not known: Plan has no/);
    expect(card()).not.toHaveTextContent('of 55');
  });

  it('is not there for a build that is no port, or an API that sends none', () => {
    show('site-06');
    expect(screen.queryByRole('region', { name: /^What it sells/ })).toBeNull();
    cleanup();
    show('site-08', { goods: null });
    expect(screen.queryByRole('region', { name: /^What it sells/ })).toBeNull();
  });

  it('has no accessibility faults', async () => {
    const { container } = show('site-08');
    for (const fold of container.querySelectorAll('details')) fold.open = true;
    const found = await axe.run(card(), {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(found.violations).toEqual([]);
  });
});

describe('the whole system as one shop, in Port economies', () => {
  const bars = (options = {}) =>
    render(EconomyBars, {
      model,
      facilities,
      bodies,
      evaluation,
      goods,
      systemName: real.system_name,
      onwhy: vi.fn(),
      ...options,
    });

  it('shows each port first, and the system at a press', async () => {
    bars();
    const ways = screen.getByRole('group', { name: 'Port economies as' });
    expect(
      within(ways).getByRole('button', { name: 'Each port' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelectorAll('[data-economy-port]')).toHaveLength(20);
    await fireEvent.click(
      within(ways).getByRole('button', { name: 'What the system sells' }),
    );
    expect(document.querySelectorAll('[data-economy-port]')).toHaveLength(0);
    const sold = items('Goods sold here');
    expect(sold.find((line) => line?.startsWith('Aluminium'))).toMatch(
      /^Aluminium\s+.+ at 14 b$/,
    );
  });

  it('names a few ports, and the rest at a press', async () => {
    bars();
    await fireEvent.click(
      screen.getByRole('button', { name: 'What the system sells' }),
    );
    const line = within(screen.getByRole('list', { name: 'Goods sold here' }))
      .getAllByRole('listitem')
      .find((item) => item.textContent?.trim().startsWith('Beer'))!;
    const more = within(line).getByRole('button', { name: /^and \d+ more$/ });
    const before = line.textContent!.split(' at ').length;
    await fireEvent.click(more);
    expect(line.textContent!.split(' at ').length).toBeGreaterThan(before);
    expect(within(line).getByRole('button', { name: 'fewer' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('counts a port that may have no market as selling nothing, and says so', async () => {
    bars({ view: 'now' });
    await fireEvent.click(
      screen.getByRole('button', { name: 'What the system sells' }),
    );
    expect(document.querySelector('[data-system-sells]')).toHaveTextContent(
      '3 ports may have no market yet.',
    );
  });

  it('offers no second view without goods', () => {
    bars({ goods: null });
    expect(
      screen.queryByRole('group', { name: 'Port economies as' }),
    ).toBeNull();
  });
});
