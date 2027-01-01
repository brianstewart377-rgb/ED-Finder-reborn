import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  EconomyItemV1,
  EconomyV1,
  PlanBodiesV1,
  PlanEvaluationV1,
  PlanFacilityV1,
  PortEconomyV1,
} from '$lib/api';
import EconomyBars from './EconomyBars.svelte';
import { compactPlanFixture } from './__fixtures__/compact-plan';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import type { PlannerSite } from './model';

afterEach(cleanup);

function item(
  kind: EconomyItemV1['kind'],
  value: number,
  ruleIds = ['RB-0010'],
): EconomyItemV1 {
  return {
    kind,
    value,
    base: value,
    modifiers: [],
    floored: false,
    source_site_ids: ['site-2'],
    via_site_id: null,
    rule_ids: ruleIds,
    count: null,
  };
}

function economy(
  name: string,
  strength: number,
  items = [item('own', strength)],
): EconomyV1 {
  return { name, strength, items };
}

function snapshot(siteId: string, economies: EconomyV1[]): PortEconomyV1 {
  return {
    site_id: siteId,
    body_ref: '1',
    role: 'main',
    supports: null,
    economies,
  };
}

function fixture() {
  const fixture = compactPlanFixture(2, 4);
  fixture.bodies.economy_facts_generation_id = fixture.bodies.generation_id;
  fixture.model.sites[2].facility_id = fixture.facilities[0].id;
  fixture.model.sites[3].facility_id = fixture.facilities[0].id;
  fixture.evaluation.economies = {
    now: [
      snapshot('site-1', [
        economy('Extraction', 0.4),
        economy('Industrial', 0.6),
      ]),
      snapshot('site-3', []),
    ],
    after_plan: [
      snapshot('site-1', [
        economy('Extraction', 0.7),
        economy('Industrial', 0.3),
      ]),
      snapshot('site-3', [economy('Agriculture', 1)]),
    ],
    notes: [],
  };
  return { ...fixture, onwhy: vi.fn() };
}

describe('port economy bars', () => {
  it('shows evaluate shares in Built so far and Whole plan built rows, Primary Port first and remaining ports in build order', () => {
    const data = fixture();
    // Returned snapshot ordering is deliberately different from build order.
    data.evaluation.economies.after_plan.reverse();
    const { container } = render(EconomyBars, data);
    const ports = [...container.querySelectorAll('[data-economy-port]')];
    expect(ports.map((port) => port.getAttribute('data-economy-port'))).toEqual(
      ['site-1', 'site-3', 'site-4'],
    );
    expect(
      within(ports[0] as HTMLElement).getByText('Primary Port'),
    ).toBeVisible();
    expect(
      within(ports[0] as HTMLElement).getByText('Built so far'),
    ).toBeVisible();
    expect(
      within(ports[0] as HTMLElement).getByText('Whole plan built'),
    ).toBeVisible();
    const before = screen.getByRole('button', {
      name: 'Built so far: Extraction 40%. Up 30 with the whole plan built. Open economy rules.',
    });
    const after = screen.getByRole('button', {
      name: 'Whole plan built: Extraction 70%. Up 30 from what is built so far. Open economy rules.',
    });
    expect(before).toHaveStyle('width: 40%');
    expect(after).toHaveStyle('width: 70%');
    expect(
      screen.getAllByRole('list', { name: /economy legend/ }),
    ).toHaveLength(3);
    expect(container.querySelector('[data-economy-total-note]')).toBeNull();
  });

  it('retains over-100 strengths and uses an explicit shared scale without normalizing values', () => {
    const data = fixture();
    data.evaluation.economies.now = [
      snapshot('site-1', [
        economy('Extraction', 1.5),
        economy('Industrial', 0.75),
      ]),
    ];
    data.evaluation.economies.after_plan = [
      snapshot('site-1', [economy('Extraction', 1.5)]),
    ];
    render(EconomyBars, data);
    expect(
      screen.getByRole('button', {
        name: 'Built so far: Extraction 150%. Open economy rules.',
      }),
    ).toHaveStyle('width: 66.66666666666666%');
    expect(
      screen.getByRole('button', {
        name: 'Whole plan built: Extraction 150%. Open economy rules.',
      }),
    ).toHaveStyle('width: 66.66666666666666%');
    // What they add up to, beside each bar's name.
    expect(screen.getByText('225% in all')).toBeVisible();
    expect(screen.getByText('150% in all')).toBeVisible();
  });

  it('highlights appeared, disappeared and strictly greater than 5 percentage point changes', async () => {
    const data = fixture();
    data.evaluation.economies.now = [
      snapshot('site-1', [
        economy('Extraction', 0.4),
        economy('Industrial', 0.3),
        economy('Tourism', 0.2),
        economy('Military', 0.1),
      ]),
    ];
    data.evaluation.economies.after_plan = [
      snapshot('site-1', [
        economy('Extraction', 0.46),
        economy('Industrial', 0.35),
        economy('Agriculture', 0.1),
        economy('Military', 0.09),
      ]),
    ];
    const { container } = render(EconomyBars, data);
    expect(
      screen.getByRole('button', { name: /Built so far: Extraction 40%/ }),
    ).toHaveAttribute('data-economy-change', 'Up 6 with the whole plan built');
    expect(
      screen.getByRole('button', { name: /Whole plan built: Extraction 46%/ }),
    ).toHaveAttribute('data-economy-change', 'Up 6 from what is built so far');
    expect(
      screen.getByRole('button', { name: /Built so far: Tourism 20%/ }),
    ).toHaveAttribute(
      'data-economy-change',
      'Disappears with the whole plan built',
    );
    expect(
      screen.getByRole('button', { name: /Whole plan built: Agriculture 10%/ }),
    ).toHaveAttribute(
      'data-economy-change',
      'Appears with the whole plan built',
    );
    for (const segment of container.querySelectorAll(
      '[data-economy-name="Industrial"], [data-economy-name="Military"]',
    ))
      expect(segment).not.toHaveAttribute('data-economy-change');
    await fireEvent.click(
      screen.getByRole('button', { name: 'How to read the bars' }),
    );
    expect(
      screen.getByText(
        /goes\s+up or down by more than 5 \(as from 40% to 46%\)/,
      ),
    ).toBeVisible();
    expect(screen.queryByText(/percentage points/)).toBeNull();
  });

  it('shows each "not known" note once with a count, folded away, and keeps other notes listed', () => {
    const data = fixture();
    // The engine's own wording (apps/api/src/edfinder_api/cpe/economy.py), once per body.
    const volcanism = 'Volcanism is unknown; no volcanism modifier applied.';
    const tidal = 'Tidal lock is unknown; treated as false.';
    data.evaluation.economies.notes = [
      ...['1', '2', '3'].map((body_ref) => ({
        code: 'unknown_volcanism',
        site_id: null,
        body_ref,
        message: volcanism,
      })),
      {
        code: 'unknown_tidal_lock',
        site_id: null,
        body_ref: '1',
        message: tidal,
      },
      {
        code: 'MISSING_FACTS',
        site_id: 'site-1',
        body_ref: '1',
        message: 'The reserve level is unknown.',
      },
    ];
    const { container } = render(EconomyBars, data);
    const folded = container.querySelector(
      'details[data-economy-unknowns]',
    ) as HTMLDetailsElement;
    expect(folded).not.toBeNull();
    expect(folded.open).toBe(false);
    expect(folded.querySelector('summary')).toHaveTextContent(
      "Some facts about this system's bodies are not known (4 notes)",
    );
    const lines = within(folded).getByRole('list', {
      name: 'Facts not known',
    });
    expect(within(lines).getAllByRole('listitem')).toHaveLength(2);
    expect(lines).toHaveTextContent(`${volcanism} (3 bodies)`);
    expect(lines).toHaveTextContent(tidal);
    expect(lines).not.toHaveTextContent(`${tidal} (`);
    expect(
      screen.getByRole('list', { name: 'Economy notes' }),
    ).toHaveTextContent('Colony site 1: The reserve level is unknown.');
    expect(
      screen.getByRole('list', { name: 'Economy notes' }),
    ).not.toHaveTextContent('Volcanism');
  });

  it('puts the rule notes in a folded section below the bars, one line for a repeated note', () => {
    const data = fixture();
    const said = 'Converted-port strong links use its tier; not measured.';
    data.evaluation.economies.notes = [
      { code: 'NOTE', site_id: 'site-1', body_ref: '1', message: said },
      { code: 'NOTE', site_id: 'site-3', body_ref: '1', message: said },
      { code: 'NOTE', site_id: 'site-4', body_ref: '1', message: said },
      {
        code: 'NOTE',
        site_id: 'site-1',
        body_ref: '1',
        message: 'One weak link per own economy.',
      },
    ];
    // Two of the three sites have the same name: the note is said once for
    // them. It counts "sites", not "ports": a note can belong to a site that
    // is not a port (an unplaced facility has the same words as an unplaced
    // port).
    data.model.sites[2].name = 'Hub A';
    data.model.sites[3].name = 'Hub A';
    const { container } = render(EconomyBars, data);
    const folded = container.querySelector(
      'details[data-economy-notes]',
    ) as HTMLDetailsElement;
    expect(folded.open).toBe(false);
    expect(folded.querySelector('summary')).toHaveTextContent(
      'Notes on how these figures are worked out (4)',
    );
    // Below the last port's bars, not above the first.
    const lastPort = [...container.querySelectorAll('[data-economy-port]')].at(
      -1,
    )!;
    expect(
      lastPort.compareDocumentPosition(folded) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const lines = within(folded).getAllByRole('listitem');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toHaveTextContent(`Colony site 1: ${said}`);
    expect(lines[0]).not.toHaveTextContent(/\(\d+ (sites|ports)\)/);
    expect(lines[1]).toHaveTextContent(`Hub A: ${said} (2 sites)`);
    expect(lines[1]).not.toHaveTextContent('ports');
  });

  it('writes a percentage inside a bar segment only where the segment can hold it', () => {
    const data = fixture();
    data.evaluation.economies.now = [
      snapshot('site-1', [
        economy('Industrial', 1.4),
        economy('HighTech', 0.2),
        economy('Military', 0.1),
        economy('Refinery', 0.05),
      ]),
    ];
    data.evaluation.economies.after_plan = [snapshot('site-1', [])];
    const { container } = render(EconomyBars, data);
    const now = container.querySelector('[data-economy-view="now"]')!;
    const written = (name: string) =>
      now.querySelector(`[data-economy-name="${name}"] .segment-label`);
    expect(written('Industrial')).toHaveTextContent('140%');
    expect(written('HighTech')).toHaveTextContent('20%');
    expect(written('Military')).toBeNull();
    expect(written('Refinery')).toBeNull();
    // The legend still says every one of them.
    expect(
      within(
        now.querySelector(
          '[aria-label="Built so far economy legend"]',
        ) as HTMLElement,
      ).getAllByRole('listitem'),
    ).toHaveLength(4);
  });

  it('shows no folded section when there are no "not known" notes', () => {
    const { container } = render(EconomyBars, fixture());
    expect(container.querySelector('[data-economy-unknowns]')).toBeNull();
  });

  it('shows the unavailable-generation message and evaluate notes without any bars', () => {
    const data = fixture();
    data.bodies.economy_facts_generation_id = null;
    data.evaluation.economies.notes = [
      {
        code: 'MISSING_FACTS',
        site_id: 'site-1',
        body_ref: '1',
        message: 'The reserve level is unknown.',
      },
    ];
    const { container } = render(EconomyBars, data);
    expect(
      screen.getByText("This system's economy data is not available yet."),
    ).toBeVisible();
    expect(
      screen.getByRole('list', { name: 'Economy notes' }),
    ).toHaveTextContent('Colony site 1: The reserve level is unknown.');
    expect(container.querySelector('[data-economy-port]')).toBeNull();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows No economy for empty or absent returned port snapshots, including planned and demolished ports', () => {
    const { container } = render(EconomyBars, fixture());
    const newPort = container.querySelector('[data-economy-port="site-3"]')!;
    const demolished = container.querySelector('[data-economy-port="site-4"]')!;
    expect(
      within(newPort as HTMLElement).getByText('No economy'),
    ).toBeVisible();
    expect(
      within(demolished as HTMLElement).getAllByText('No economy'),
    ).toHaveLength(2);
    expect(demolished.querySelector('.economy-track')).toBeNull();
  });

  it('announces all five contribution kinds on keyboard focus, preserves returned details, and opens returned rules', async () => {
    const data = fixture();
    const contributions = [
      item('own', 0.4),
      item('strong_link', 0.2, ['RB-0015']),
      item('passed_on_link', 0.1, ['RB-0017']),
      item('planetary_port_link', 0.2, ['RB-0029']),
      item('weak_links', 0.1, ['RB-0020']),
    ];
    contributions[1] = {
      ...contributions[1],
      base: 0.3,
      modifiers: [{ condition: 'reserve_low', delta: -0.1 }],
      floored: true,
      via_site_id: 'site-3',
      count: 2,
    };
    data.evaluation.economies.now = [
      snapshot('site-1', [economy('Extraction', 1, contributions)]),
    ];
    data.evaluation.economies.after_plan = [
      snapshot('site-1', [
        economy('Extraction', 1, [item('own', 1, ['RB-0028', 'RB-0010'])]),
      ]),
    ];
    render(EconomyBars, data);
    const segment = screen.getByRole('button', {
      name: 'Built so far: Extraction 100%. Open economy rules.',
    });
    expect(segment).not.toHaveAttribute('tabindex', '-1');
    segment.focus();
    await tick();
    expect(segment).toHaveFocus();
    const tooltip = screen.getByRole('tooltip');
    expect(segment).toHaveAttribute('aria-describedby', tooltip.id);
    expect(segment).toHaveAccessibleDescription(
      /Own.*Strong link.*Passed on.*Planetary port.*Weak link/,
    );
    for (const label of [
      'Own',
      'Strong link',
      'Passed on',
      'Planetary port',
      'Weak link',
    ])
      expect(within(tooltip).getByText(label)).toBeVisible();
    expect(tooltip).toHaveTextContent(
      '20% (base 30%) · Because of: reserve_low -10% · Raised to the least there can be · Count: 2 · From: Colony site 2 · By way of: Colony site 3 · Rules: RB-0015',
    );
    await fireEvent.click(segment);
    expect(data.onwhy).toHaveBeenCalledWith({
      siteId: 'site-1',
      economyName: 'Extraction',
      ruleIds: [
        'RB-0010',
        'RB-0015',
        'RB-0017',
        'RB-0029',
        'RB-0020',
        'RB-0028',
      ],
    });
    await fireEvent.keyDown(segment, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(segment).toHaveFocus();
  });

  it('says that the game shows no more than 999% where the parts add up to more', async () => {
    const data = fixture();
    // As the site sends a port with fourteen mining outposts round it.
    data.evaluation.economies.now = [
      snapshot('site-1', [
        economy('Extraction', 9.99, [
          item('own', 0),
          ...Array.from({ length: 14 }, () => item('strong_link', 0.8)),
        ]),
        economy('Refinery', 1.4, [item('own', 1.4)]),
      ]),
    ];
    data.evaluation.economies.after_plan = data.evaluation.economies.now;
    render(EconomyBars, data);
    const [high] = screen.getAllByRole('button', {
      name: /^Built so far: Extraction 999%/u,
    });
    await fireEvent.mouseEnter(high);
    const stops = screen
      .getByRole('tooltip')
      .querySelector('[data-economy-stops]');
    expect(stops).toHaveTextContent(
      /^The game shows no more than 999%\. The parts add up to 1,120%\.$/u,
    );
    await fireEvent.mouseLeave(high.closest('[data-economy-view]')!);
    // An economy under it says nothing of the kind.
    const [low] = screen.getAllByRole('button', {
      name: /^Built so far: Refinery 140%/u,
    });
    await fireEvent.mouseEnter(low);
    expect(
      screen.getByRole('tooltip').querySelector('[data-economy-stops]'),
    ).toBeNull();
  });

  it('offers hover breakdowns and explicitly says when a contribution is not returned', async () => {
    render(EconomyBars, fixture());
    const segment = screen.getByRole('button', {
      name: /Built so far: Extraction 40%/,
    });
    await fireEvent.mouseEnter(segment);
    const tooltip = screen.getByRole('tooltip');
    expect(within(tooltip).getAllByText('Nothing gives it')).toHaveLength(4);
    await fireEvent.mouseLeave(segment.closest('[data-economy-view]')!);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('keeps economy colours stable across row order and views, with a fallback for an unknown returned kind', () => {
    const data = fixture();
    data.evaluation.economies.after_plan[0].economies.reverse();
    data.evaluation.economies.after_plan[0].economies.push(
      economy('New returned kind', 0.1),
    );
    const { container } = render(EconomyBars, data);
    const segments = [
      ...container.querySelectorAll<HTMLElement>(
        '[data-economy-name="Extraction"]',
      ),
    ];
    expect(segments[0].style.getPropertyValue('--economy-colour')).toBe(
      segments[1].style.getPropertyValue('--economy-colour'),
    );
    const unknown = screen.getByRole('button', {
      name: /Whole plan built: New returned kind 10%/,
    });
    expect(unknown.style.getPropertyValue('--economy-colour')).toContain(
      '--text-muted',
    );
  });

  it('distinguishes pending and wrong-system results from empty economies and labels stale results', async () => {
    const data = fixture();
    const { rerender } = render(EconomyBars, { ...data, evaluation: null });
    expect(
      screen.getByText(
        'Economy bars show here once the plan has a port and is worked out.',
      ),
    ).toBeVisible();
    expect(screen.queryByText('No economy')).not.toBeInTheDocument();
    await rerender({ evaluation: { ...data.evaluation, system_id64: '99' } });
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    await rerender({ evaluation: data.evaluation, stale: true });
    expect(screen.getByRole('status')).toHaveTextContent(
      'They may not match the plan now.',
    );
    expect(
      screen.getByRole('button', { name: /Built so far: Extraction 40%/ }),
    ).toBeVisible();
    await rerender({ model: { ...data.model, sites: [] } });
    expect(screen.getByText('Add a port to see its economies.')).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('the words, on a real plan', () => {
  // A real system's 50-site plan and Plan's own check of it.
  function showReal() {
    return render(EconomyBars, {
      model: {
        system_id64: real.bodies.system_id64,
        sites: real.sites as PlannerSite[],
        slots: real.slots,
      },
      facilities: real.facilities as PlanFacilityV1[],
      bodies: real.bodies as PlanBodiesV1,
      evaluation: evaluated.answer as unknown as PlanEvaluationV1,
      onwhy: vi.fn(),
    });
  }

  it('names each economy in words, says how much it moves in a few, and says what they add up to', () => {
    const { container } = showReal();
    // The Coriolis, step 4.
    const port = container.querySelector<HTMLElement>(
      '[data-economy-port="site-04"]',
    )!;
    const after = port.querySelector<HTMLElement>(
      '[data-economy-view="after_plan"]',
    )!;
    expect(
      within(after)
        .getAllByRole('listitem')
        .map((line) => line.textContent!.replace(/\s+/g, ' ').trim()),
    ).toEqual([
      'Tourism 275% Up 135 from what is built so far',
      'Agriculture 170% Up 70 from what is built so far',
      'High Tech 40% Up 20 from what is built so far',
      'Military 25% Up 15 from what is built so far',
      'Extraction 5% Appears with the whole plan built',
      'Refinery 5%',
    ]);
    expect(port).not.toHaveTextContent('HighTech');
    expect(
      within(after).getByRole('button', {
        name: /^Whole plan built: High Tech 40%/,
      }),
    ).toBeInTheDocument();
    const note = after.querySelector('[data-economy-total-note]')!;
    expect(note).toHaveTextContent(/^520% in all$/);
  });

  it('explains the bars once, in a pop-out, however many ports there are', async () => {
    const { container } = showReal();
    expect(
      container.querySelectorAll('[data-economy-port]').length,
    ).toBeGreaterThan(10);
    expect(container).not.toHaveTextContent(/share of the port/);
    const button = screen.getByRole('button', { name: 'How to read the bars' });
    await fireEvent.click(button);
    const how = screen.getByRole('dialog', { name: 'How to read the bars' });
    expect(how).toHaveTextContent(
      'Each economy has its own strength. It is not a share of the port, so they can add up to more or less than 100%.',
    );
    expect(how).toHaveTextContent("A port's two bars use the same scale");
    // Said in one place: the pop-out.
    expect(screen.getAllByText(/share of the port/)).toHaveLength(1);
    await fireEvent.click(within(how).getByRole('button', { name: 'Close' }));
    expect(
      screen.queryByRole('dialog', { name: 'How to read the bars' }),
    ).toBeNull();
    expect(button).toHaveFocus();
  });

  it('names a port as the picker names its facility', () => {
    const { container } = showReal();
    // Step 1 is the catalogue's Industrial outpost; there is more than one
    // "Industrial".
    expect(
      container.querySelector('[data-economy-port="site-01"] h3'),
    ).toHaveTextContent(/^Industrial outpost, in orbit\s*Primary Port$/);
  });
});
