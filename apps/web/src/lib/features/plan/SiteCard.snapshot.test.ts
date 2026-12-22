// A site's own snapshot on its card, on a real plan before and after a real
// change (__fixtures__/snapshot-real.ts).
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, expect, it, vi } from 'vitest';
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
import type { PlannerModel } from './model';
import SiteCard from './SiteCard.svelte';
import { createSnapshots } from './snapshots';

afterEach(cleanup);

const siteOf = (model: PlannerModel, id: string) =>
  model.sites.find((site) => site.site_id === id)!;
function show(id: string, snapshots = createSnapshots()) {
  const result = render(SiteCard, {
    site: siteOf(modelBefore, id),
    model: modelBefore,
    bodies,
    facilities,
    locations: resolvePlanLocations(bodies),
    systemName,
    evaluation: checkBefore,
    stale: false,
    view: 'after_plan',
    onclose: vi.fn(),
    onupdate: vi.fn(),
    onremove: vi.fn(),
    onselectsite: vi.fn(),
    onwhy: vi.fn(),
    oneconomywhy: vi.fn(),
    snapshots,
  });
  return {
    ...result,
    snapshots,
    change: () =>
      result.rerender({
        site: siteOf(modelAfter, id),
        model: modelAfter,
        evaluation: checkAfter,
      }),
  };
}
const take = () => screen.getByRole('button', { name: 'Take a snapshot' });
const changes = () =>
  document.querySelectorAll('[data-snapshot-change]').length;
const bar = () => document.querySelector('[data-plan-snapshot]')!;
const after = () => document.querySelector('[data-plan-site-after]')!;

it('shows how the points after its step and its result have changed', async () => {
  const card = show('site-26');
  await fireEvent.click(take());
  expect(document.querySelector('[data-plan-site-was]')).toBeNull();
  await card.change();
  expect(after()).toHaveTextContent(
    /0 T2 \(0\), no change since the snapshot \/ -7 T3 \(−3\), down 3 since the snapshot/,
  );
  // What was short of points can now be built.
  expect(document.querySelector('.site-card-result')).toHaveTextContent(
    'OK (was Blocked)',
  );
  await fireEvent.click(screen.getByRole('button', { name: 'Clear snapshot' }));
  expect(changes()).toBe(0);
  expect(document.querySelector('[data-plan-site-was]')).toBeNull();
});

it('compares a port’s economies and its strong and weak links', async () => {
  const card = show('site-31');
  await fireEvent.click(take());
  await card.change();
  const legend = screen.getByRole('list', {
    name: 'Whole plan built economy legend',
  });
  expect(legend).toHaveTextContent(/Extraction 345% \(\+160\), up 160 since/);
  expect(legend).toHaveTextContent(/Tourism 165% \(−125\), down 125 since/);
  const row = screen.getByRole('row', { name: /^Tourism/ });
  expect(row).toHaveTextContent(
    /^Tourism\s*1 \(−1\), down 1 since the snapshot/,
  );
});

it('still names an economy the port has lost', async () => {
  const card = show('site-33');
  await fireEvent.click(take());
  await card.change();
  expect(
    document.querySelector('[data-economy-lost="Agriculture"]'),
  ).toHaveTextContent('Agriculture 0% (−140)');
});

it('compares a port’s economies only in the view the snapshot was taken in, and its step’s figures in both', async () => {
  const card = show('site-31');
  await fireEvent.click(take());
  await card.change();
  await card.rerender({ view: 'now' });
  expect(bar()).toHaveTextContent('Compared with a snapshot taken at');
  expect(bar()).toHaveTextContent(
    'Its economies and links are of “Whole plan built”, so they are not compared here. Choose “Whole plan built” to compare.',
  );
  // Only the two tiers after its step.
  expect(changes()).toBe(2);
  expect(after()).toHaveTextContent('0 T2 (−1)');
});

it('says nothing of the view for a build that is no port', async () => {
  const card = show('site-26');
  await fireEvent.click(take());
  await card.rerender({ view: 'now' });
  expect(bar()).not.toHaveTextContent('Choose');
  expect(changes()).toBe(2);
});

it('belongs to its site: another site has none, and it is there when the card opens again', async () => {
  const first = show('site-31');
  await fireEvent.click(take());
  cleanup();
  show('site-26', first.snapshots);
  expect(take()).toBeEnabled();
  expect(changes()).toBe(0);
  cleanup();
  show('site-31', first.snapshots);
  expect(screen.getByRole('button', { name: 'Clear snapshot' })).toBeVisible();
  expect(changes()).toBeGreaterThan(2);
});

it('has no accessibility faults while it compares', async () => {
  const card = show('site-31');
  await fireEvent.click(take());
  await card.change();
  expect(await axe.run(document.body)).toHaveProperty('violations', []);
}, 30_000);
