// "I want it to sell" on a port's card. The answers are Plan's own for a real
// 50-site plan, recorded (each fixture's own "source" says how).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import type { PlanCatalogueV1, PlanSellV1 } from '$lib/api/client';
import { GLOSSARY } from '$lib/words/glossary';
import recorded from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import goodsFile from './__fixtures__/plan-goods-real.json';
import real from './__fixtures__/plan-propose-real.json';
import beltFile from './__fixtures__/plan-sell-belt.json';
import sellFile from './__fixtures__/plan-sell-real.json';
import { goodsTable, readWords } from './goods';
import { resolvePlanLocations } from './locations';
import type { PlannerModel, PlannerSite } from './model';
import { cannotWords, MOST_TRIED, type WantToSell } from './sell-ways';
import SiteCardTestHost from './SiteCardTestHost.svelte';

const bodies = real.bodies as PlanBodiesV1;
const answers = sellFile.answers as unknown as Record<string, PlanSellV1>;

function show(
  siteId: string,
  options: {
    want?: Partial<WantToSell>;
    view?: 'now' | 'after_plan';
    withoutCopperAt?: string;
  } = {},
) {
  const sold = structuredClone(goodsFile.goods);
  for (const port of sold.after_plan)
    if (port.site_id === options.withoutCopperAt)
      port.sells = port.sells.filter((symbol) => symbol !== 'copper');
  const want: WantToSell = {
    planKey: 'plan 1',
    ask: vi.fn((site: string, good: string) =>
      Promise.resolve(answers[`${site}:${good}`]),
    ),
    add: vi.fn(() => true),
    isGuess: () => false,
    ...options.want,
  };
  const props = {
    model: {
      system_id64: bodies.system_id64,
      sites: structuredClone(real.sites) as PlannerSite[],
      slots: structuredClone(real.slots),
    } as PlannerModel,
    siteId,
    facilities: recorded.facilities as PlanFacilityV1[],
    locations: resolvePlanLocations(bodies),
    bodies,
    systemName: real.system_name,
    evaluation: {
      ...evaluated.answer,
      goods: sold,
    } as unknown as PlanEvaluationV1,
    goods: goodsTable({
      ...recorded,
      ...goodsFile.catalogue,
    } as unknown as PlanCatalogueV1),
    view: options.view,
    want,
  };
  return { ...render(SiteCardTestHost, props), want, props };
}
const box = () => screen.getByLabelText<HTMLSelectElement>('I want it to sell');
const choose = (good: string) =>
  fireEvent.change(box(), { target: { value: good } });
/** The ways themselves, not the lines folded inside one. */
const ways = async (name: RegExp) =>
  within(await screen.findByRole('list', { name }))
    .getAllByRole('listitem')
    .filter((item) => item.dataset.sellWay);

afterEach(cleanup);

describe('I want it to sell', () => {
  it('offers the goods the port does not sell, and asks for the one chosen', async () => {
    const { want } = show('site-15');
    const offered = [...box().options].map((option) => option.text);
    expect(offered[0]).toBe('Choose a good');
    expect(offered).toContain('Steel');
    // High Tech is its strongest economy: it sells Robotics.
    expect(offered).not.toContain('Robotics');
    expect(want.ask).not.toHaveBeenCalled();
    await choose('steel');
    expect(want.ask).toHaveBeenCalledWith(
      'site-15',
      'steel',
      expect.any(AbortSignal),
    );
  });

  it('gives each way with its cargo, points and what moves', async () => {
    show('site-15');
    await choose('powergenerators');
    const [large, small] = await ways(/^Ways to sell Power Generators/);
    expect(large).toHaveTextContent('On this body');
    expect(large).toHaveTextContent('1 × Large industrial settlement');
    expect(large).toHaveTextContent('About 8,535 t, costs 1 T2, earns 2 T3');
    expect(large).toHaveTextContent(
      /Industrial becomes 2nd, at \d+%\. Military becomes 3rd\./,
    );
    expect(small).toHaveTextContent('2 × Small industrial settlement');
    expect(small).toHaveTextContent('About 5,690 t, earns 2 T2');
    expect(screen.queryByText(/not enough free slots/)).toBeInTheDocument();
  });

  it('says how sure it is, and from how many real ports it is known', async () => {
    const { props } = show('site-15');
    await choose('powergenerators');
    await ways(/^Ways to sell Power Generators/);
    await fireEvent.click(
      screen.getByRole('button', { name: 'How sure is this?' }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      `${GLOSSARY['two-strongest'].says} ${readWords(props.goods!.read)}`,
    );
  });

  it('says in short what comes and goes, and folds the other ports', async () => {
    show('site-15');
    await choose('powergenerators');
    const [, small] = await ways(/^Ways to sell Power Generators/);
    // Two of them together are the strongest economy there.
    expect(small).toHaveTextContent(
      'Industrial becomes 1st, at 160%. Military becomes 3rd.',
    );
    expect(small).toHaveTextContent('10 more goods come with it.');
    expect(small).toHaveTextContent(
      'No longer sure here: Copper, Liquid oxygen and Semiconductors.',
    );
    // The ground outpost of the plan goes on selling all three.
    expect(small.querySelector('[data-sell-gone]')).toBeNull();
    const fold = within(small).getByRole<HTMLDetailsElement>('group');
    expect(fold.open).toBe(false);
    expect(fold).toHaveTextContent('8 other ports change');
    expect(fold).toHaveTextContent(
      'Coriolis (step 4): 4 more, no longer sure of Auto-Fabricators, Copper, Liquid oxygen, Robotics and Semiconductors',
    );
  });

  it('speaks up when no port of the plan would sell a good any more', async () => {
    // The same answer, in a plan where no other port sells copper.
    show('site-15', { withoutCopperAt: 'site-08' });
    await choose('powergenerators');
    const [large] = await ways(/^Ways to sell Power Generators/);
    expect(large.querySelector('[data-sell-gone]')).toHaveTextContent(
      'No port in the plan would be sure to sell Copper any more.',
    );
  });

  it('says when one weak link is enough', async () => {
    show('site-15');
    await choose('buildingfabricators');
    const [, elsewhere] = await ways(/^Ways to sell Building Fabricators/);
    expect(elsewhere).toHaveTextContent('On other bodies');
    expect(elsewhere).toHaveTextContent(
      '1 × Small industrial settlement at body 2',
    );
    expect(elsewhere).toHaveTextContent('Nothing here uses this good up');
  });

  it('adds a way in one press, says so, and starts again', async () => {
    const { want } = show('site-15');
    await choose('steel');
    const [way] = await ways(/^Ways to sell Steel/);
    await fireEvent.click(
      within(way).getByRole('button', {
        name: 'Add to plan: 1 × Refinery hub',
      }),
    );
    expect(want.add).toHaveBeenCalledExactlyOnceWith(
      answers['site-15:steel'].ways[0],
      '1 build added, to sell Steel',
    );
    expect(box().value).toBe('');
    expect(
      screen.getByText(
        '1 build added, to sell Steel. Undo takes them out again.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('list', { name: /^Ways to sell/ })).toBeNull();
  });

  it('keeps the ways where the plan would not take them', async () => {
    show('site-15', { want: { add: () => false } });
    await choose('steel');
    const [way] = await ways(/^Ways to sell Steel/);
    await fireEvent.click(within(way).getByRole('button'));
    expect(screen.getByRole('list', { name: /^Ways to sell/ })).toBeVisible();
    expect(screen.queryByText(/Undo takes them out/)).toBeNull();
  });

  it('says why there is no way, and who sells it already', async () => {
    show('site-15');
    await choose('cmmcomposite');
    expect(
      await screen.findByText('Only ports on the ground sell it.'),
    ).toBeVisible();
    expect(
      screen.getByText(/^Already sold at Industrial outpost \(step 8\)/),
    ).toBeVisible();
    // Room has nothing to do with it.
    expect(screen.queryByText(/^No way with the slots/)).toBeNull();
    cleanup();
    show('site-01');
    await choose('steel');
    expect(
      await screen.findByText('No way with the slots there are.'),
    ).toBeVisible();
    expect(
      screen.getByText(/^On this body: no free slot for a build/),
    ).toBeVisible();
    expect(
      screen.getByText('On other bodies: not enough free slots.'),
    ).toBeVisible();
  });

  it('does not blame the slots where more builds than it tries would be needed', async () => {
    // Plan's own answer for a Coriolis alone at an icy body, with 64 free
    // slots at the other bodies (tests/test_plan_sell.py).
    const answer: PlanSellV1 = {
      ...answers['site-01:steel'],
      cannot_here: 'no_room',
      cannot_elsewhere: 'too_many_builds',
    };
    show('site-01', { want: { ask: () => Promise.resolve(answer) } });
    await choose('steel');
    expect(await screen.findByText('No way with a few builds.')).toBeVisible();
    expect(
      screen.getByText('On other bodies: it would take more than 8 builds.'),
    ).toBeVisible();
    expect(screen.queryByText(/not enough free slots/)).toBeNull();
    expect(cannotWords({ ...answer, cannot_here: 'too_many_builds' })[0]).toBe(
      'On this body: it would take more than 6 builds.',
    );
  });

  describe("for a base in a star's belt", () => {
    // The real system of tests/fixtures/belt_base, and Plan's own answers for
    // its base (tests/test_plan_sell.py holds them to the route).
    const system = JSON.parse(
      readFileSync(
        resolve(
          process.cwd(),
          '../../tests/fixtures/belt_base/a-base-in-a-stars-belt.json',
        ),
        'utf8',
      ),
    ) as { bodies: PlanBodiesV1; sites: PlannerSite[] };
    const recordedFor = beltFile.answers as unknown as Record<
      string,
      PlanSellV1
    >;
    const base = system.sites.find(
      (site) => site.facility_id === 'asteroid_base',
    )!;
    const showBase = () =>
      render(SiteCardTestHost, {
        model: { system_id64: '1', sites: system.sites, slots: {} },
        siteId: base.site_id,
        facilities: recorded.facilities as PlanFacilityV1[],
        locations: resolvePlanLocations(system.bodies),
        bodies: system.bodies,
        systemName: 'Test System',
        evaluation: beltFile.evaluation as unknown as PlanEvaluationV1,
        goods: goodsTable({
          ...recorded,
          ...goodsFile.catalogue,
        } as unknown as PlanCatalogueV1),
        want: {
          planKey: 'plan 1',
          ask: (site: string, good: string) =>
            Promise.resolve(recordedFor[`${site}:${good}`]),
          add: vi.fn(() => true),
          isGuess: () => false,
        },
      });

    it('says its own builds go at the star, and names it', async () => {
      expect(base.body_ref).toMatch(/^belt:/u);
      showBase();
      await choose('basicmedicines');
      const [way, ...more] = await ways(/^Ways to sell Basic Medicines/);
      expect(more).toEqual([]);
      // Plan counts the base at its star: two builds there are strong links.
      expect(way.dataset.sellWay).toBe('here');
      expect(within(way).getByRole('heading')).toHaveTextContent(
        /^At its star$/u,
      );
      expect(way).toHaveTextContent('2 × Relay station at the star');
      expect(
        within(way).getByRole('button', {
          name: 'Add to plan: 2 × Relay station at the star',
        }),
      ).toBeVisible();
      expect(screen.queryByText(/On this body/u)).toBeNull();
      expect(
        screen.getByText('On other bodies: not enough free slots.'),
      ).toBeVisible();
    });

    it('says of the star, not of the belt, that there is no room', async () => {
      showBase();
      await choose('steel');
      expect(
        await screen.findByText(
          'At its star: no free slot for a build that would help.',
        ),
      ).toBeVisible();
      expect(screen.queryByText(/On this body/u)).toBeNull();
      const answer = recordedFor[`${base.site_id}:steel`];
      expect(
        (
          ['not_enough_room', 'too_many_builds', 'passes_its_goods_on'] as const
        ).map(
          (cannot_here) => cannotWords({ ...answer, cannot_here }, true)[0],
        ),
      ).toEqual([
        'At its star: not enough free slots.',
        'At its star: it would take more than 6 builds.',
        'Builds at its star add to the bigger port there, not to this one.',
      ]);
    });
  });

  it('tries as many builds as Plan does', () => {
    const plans = readFileSync(
      resolve(process.cwd(), '../api/src/edfinder_api/cpe/sell.py'),
      'utf8',
    );
    expect(plans).toContain(
      `MOST_HERE, MOST_ELSEWHERE, MOST_WAYS = ${MOST_TRIED.here}, ${MOST_TRIED.elsewhere}, 3`,
    );
  });

  it('never promises a good that only some governments allow', async () => {
    show('site-08');
    await choose('battleweapons');
    expect(
      await screen.findByText(
        'It has what it needs. Only a port under Anarchy, Communism, Confederacy or Dictatorship sells it.',
      ),
    ).toBeVisible();
  });

  it('marks a slot nobody has counted', async () => {
    show('site-15', { want: { isGuess: () => true } });
    await choose('steel');
    const [way] = await ways(/^Ways to sell Steel/);
    expect(
      within(way).getByRole('button', { name: 'on a guessed slot' }),
    ).toBeVisible();
  });

  it('asks again when the plan has changed, and drops the answer for the old one', async () => {
    const { rerender, props, want } = show('site-15');
    await choose('steel');
    await ways(/^Ways to sell Steel/);
    let settle: (answer: PlanSellV1) => void = () => {};
    const ask = vi.fn(
      () => new Promise<PlanSellV1>((resolve) => (settle = resolve)),
    );
    await rerender({ ...props, want: { ...want, planKey: 'plan 2', ask } });
    expect(ask).toHaveBeenCalledOnce();
    expect(screen.queryByRole('list', { name: /^Ways to sell/ })).toBeNull();
    expect(screen.getByText('Working it out…')).toBeVisible();
    settle(answers['site-15:steel']);
    await ways(/^Ways to sell Steel/);
  });

  it('says when it could not be worked out', async () => {
    show('site-15', { want: { ask: () => Promise.reject(new Error('503')) } });
    await choose('steel');
    await waitFor(() =>
      expect(
        screen.getByText(/could not be worked out just now/),
      ).toBeVisible(),
    );
  });

  it('is asked of the whole plan only', () => {
    show('site-15', { view: 'now' });
    expect(screen.queryByLabelText('I want it to sell')).toBeNull();
  });

  it('has no accessibility faults', async () => {
    const { container } = show('site-15');
    await choose('buildingfabricators');
    await ways(/^Ways to sell Building Fabricators/);
    const found = await axe.run(
      container.querySelector<HTMLElement>('[data-port-want]')!,
      { rules: { 'color-contrast': { enabled: false } } },
    );
    expect(found.violations).toEqual([]);
  });
});
