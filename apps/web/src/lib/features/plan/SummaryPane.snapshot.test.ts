// The Summary's snapshot, on a real plan before and after a real change
// (__fixtures__/snapshot-real.ts). The figures themselves are tested in
// SummaryPane.test.ts, and the sums in snapshots.test.ts.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { planStatsWeighting } from '$lib/persistence/stores';
import {
  bodies,
  checkAfter,
  checkBefore,
  facilities,
  modelAfter,
  modelBefore,
  systemName,
} from './__fixtures__/snapshot-real';
import { resolvePlanLocations } from './locations';
import SummaryPane from './SummaryPane.svelte';

// The plain sums, but for the test that chooses the weighted ones.
beforeEach(() => planStatsWeighting.set('off'));
afterEach(cleanup);

function show(
  options: Partial<{ view: 'now' | 'after_plan'; stale: boolean }> = {},
) {
  const onsite = vi.fn();
  return {
    onsite,
    ...render(SummaryPane, {
      model: modelBefore,
      bodies,
      facilities,
      locations: resolvePlanLocations(bodies),
      evaluation: checkBefore,
      view: 'after_plan',
      error: '',
      pending: false,
      stale: false,
      onsite,
      onbody: vi.fn(),
      systemName,
      ...options,
    }),
  };
}
const take = () => screen.getByRole('button', { name: 'Take a snapshot' });
const changes = () => [
  ...document.querySelectorAll<HTMLElement>('[data-snapshot-change]'),
];
/** The change beside a figure: what is seen, what is said, and its colour. */
function change(selector: string) {
  const found = document
    .querySelector(selector)!
    .querySelector<HTMLElement>('[data-snapshot-change]')!;
  return [
    found.querySelector('[aria-hidden]')!.textContent,
    found.querySelector('.plan-sr-only')!.textContent,
    found.dataset.snapshotChange,
  ];
}
const changed = { model: modelAfter, evaluation: checkAfter };

it('compares every figure it keeps after a real change, until it is cleared', async () => {
  const { rerender } = show();
  expect(changes()).toHaveLength(0);
  await fireEvent.click(take());
  const bar = document.querySelector('[data-plan-snapshot]')!;
  expect(bar).toHaveTextContent(
    /Compared with a snapshot taken at \d\d:\d\d.*\./,
  );
  expect(bar.querySelector('p')).toHaveAttribute('aria-live', 'polite');
  // Nothing has changed yet, and it says so.
  expect(change('[data-plan-stat="security"]')).toEqual([
    '(0)',
    ', no change since the snapshot',
    'same',
  ]);
  expect(
    screen.getByText("No change in any main port's strongest economies."),
  ).toBeVisible();

  await rerender(changed);
  const points = document.querySelector('[data-summary-points]')!;
  expect(
    [...points.querySelectorAll('[data-snapshot-change]')].map((item) =>
      item.textContent?.trim(),
    ),
  ).toEqual([
    '(−1), down 1 since the snapshot',
    '(−3), down 3 since the snapshot',
  ]);
  const stat = (key: string) => change(`[data-plan-stat="${key}"]`)[0];
  expect(change('[data-plan-stat="security"]')).toEqual([
    '(+4)',
    ', up 4 since the snapshot',
    'good',
  ]);
  expect(stat('tech_level')).toBe('(+5)');
  expect(stat('wealth')).toBe('(−4)');
  expect(stat('standard_of_living')).toBe('(−14)');
  expect(stat('development_level')).toBe('(−1)');
  // Less to haul is for the better; more needing attention is not.
  expect(change('[data-summary-haul="left"]')).toEqual([
    `(−${(18476).toLocaleString()} t)`,
    `, down ${(18476).toLocaleString()} t since the snapshot`,
    'good',
  ]);
  expect(change('#plan-attention-title')).toEqual([
    '(+1)',
    ', up 1 since the snapshot',
    'bad',
  ]);

  await fireEvent.click(screen.getByRole('button', { name: 'Clear snapshot' }));
  expect(changes()).toHaveLength(0);
  expect(document.querySelector('[data-snapshot-ports]')).toBeNull();
  expect(bar).not.toHaveTextContent('Compared');
  // The same button: the keyboard's place is kept.
  expect(take()).toBeEnabled();
});

it('compares weighted stats with weighted and plain with plain, whichever was on when it was taken', async () => {
  const { rerender } = show();
  const all = () =>
    [...document.querySelectorAll('[data-plan-stat]')].map((row) => [
      row.querySelector('figure strong')!.textContent,
      row.querySelector('[data-snapshot-change] [aria-hidden]')?.textContent,
    ]);
  // Taken of the plain sums.
  await fireEvent.click(take());
  await fireEvent.click(screen.getByRole('checkbox'));
  // Only the weighting has changed, and that is no change to the plan.
  expect(all().map(([, moved]) => moved)).toEqual(Array(5).fill('(0)'));
  await rerender(changed);
  expect(all()).toEqual([
    ['−1.8', '(+3.6)'],
    ['+104.85', '(+3.75)'],
    ['+84.75', '(−3)'],
    ['+64.8', '(−11.2)'],
    ['+73.5', '(−0.9)'],
  ]);
  await fireEvent.click(screen.getByRole('checkbox'));
  expect(all()[0]).toEqual(['−2', '(+4)']);
  // Taken of an older check with no weighted sums: they are not compared.
  await fireEvent.click(screen.getByRole('button', { name: 'Clear snapshot' }));
  await rerender({
    evaluation: { ...checkBefore, stats_weighted: null },
  });
  await fireEvent.click(take());
  await rerender(changed);
  await fireEvent.click(screen.getByRole('checkbox'));
  expect(all()[0]).toEqual(['−1.8', undefined]);
});

it('lists the main ports whose strongest economies changed, largest first, and opens a port’s card', async () => {
  const { rerender, onsite } = show();
  await fireEvent.click(take());
  await rerender(changed);
  const list = screen.getByRole('list', {
    name: 'Main ports since the snapshot',
  });
  let ports = within(list).getAllByRole('listitem');
  expect(ports).toHaveLength(4);
  // A port taken out of the plan keeps the name it had, and opens nothing.
  expect(ports[0]).toHaveTextContent(
    'Commercial outpost (step 45) removed from the plan',
  );
  expect(within(ports[0]).queryByRole('button')).toBeNull();
  expect(ports[1]).toHaveTextContent(
    /Extraction 345% \(\+160\).*Tourism 165% \(−125\)/,
  );
  await fireEvent.click(
    within(ports[1]).getByRole('button', { name: /^Step 31\s*: / }),
  );
  expect(onsite).toHaveBeenCalledWith('site-31');

  const more = screen.getByRole('button', { name: /^Show all \d+ that/ });
  expect(more).toHaveAttribute('aria-expanded', 'false');
  await fireEvent.click(more);
  ports = within(list).getAllByRole('listitem');
  expect(ports).toHaveLength(14);
  expect(screen.getByText('1 main port has not changed.')).toBeVisible();
});

it('does not compare Built so far with Whole plan built, and says which to choose', async () => {
  const { rerender } = show();
  await fireEvent.click(take());
  await rerender({ ...changed, view: 'now' });
  expect(changes()).toHaveLength(0);
  expect(document.querySelector('[data-snapshot-ports]')).toBeNull();
  const bar = document.querySelector('[data-plan-snapshot]')!;
  expect(bar).toHaveTextContent(
    /The snapshot taken at .* is of “Whole plan built”, so nothing is compared here\. Choose “Whole plan built” to compare\./,
  );
  expect(bar).not.toHaveTextContent('Compared with');
  await rerender({ view: 'after_plan' });
  expect(change('[data-plan-stat="security"]')[0]).toBe('(+4)');
});

it('takes one only of figures that match the plan', async () => {
  const { rerender } = show({ stale: true });
  expect(take()).toBeDisabled();
  await rerender({ stale: false });
  expect(take()).toBeEnabled();
});

it('has no accessibility faults while it compares', async () => {
  const { rerender } = show();
  await fireEvent.click(take());
  await rerender(changed);
  expect(await axe.run(document.body)).toHaveProperty('violations', []);
}, 30_000);
