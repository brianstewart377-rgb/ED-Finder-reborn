// "In the game" on a finished port's card, with the site's own answer for a
// real colony (its ports' names replaced) and figures of a plan beside it.
import { cleanup, render, screen, within } from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, expect, it } from 'vitest';
import type { EconomyV1, SystemPorts } from '$lib/api/client';
import told from '../../../../cypress/fixtures/journeys/ports/system-ports.json';
import InStock from '$lib/features/ports/InStock.svelte';
import PortBecame from './PortBecame.svelte';

const system = told as SystemPorts;
const planned = (...economies: [string, number][]): EconomyV1[] =>
  economies.map(([name, strength]) => ({ name, strength, items: [] }));
const AS_BUILT = planned(
  ['Extraction', 6.95],
  ['Refinery', 3.65],
  ['Industrial', 3.15],
  ['Military', 1],
  ['HighTech', 0.2],
  ['Agriculture', 0.1],
);

function shown(
  name: string,
  plan: EconomyV1[] | null,
  more: Partial<Parameters<typeof render<typeof PortBecame>>[1]> = {},
): HTMLElement {
  render(PortBecame, { step: { name }, system, plan, ...more });
  return screen.getByRole('region', { name: 'In the game' });
}
const cells = (row: HTMLElement) =>
  [...row.children].map((cell) =>
    cell.textContent!.replace(/\s+/gu, ' ').trim(),
  );

afterEach(cleanup);

it('says a port came out as planned, with each figure beside the plan’s', () => {
  const card = shown('Test Port 3', AS_BUILT);
  expect(within(card).getByText('As planned')).toBeVisible();
  const rows = within(card).getAllByRole('row');
  expect(cells(rows[0])).toEqual(['Economy', 'In the game', 'The plan']);
  expect(cells(rows[1])).toEqual(['Extraction', '695%', '695%']);
  expect(rows).toHaveLength(7);
  expect(card.querySelector('.differs')).toBeNull();
});

it('marks each figure that is not the plan’s, in words, and counts them', () => {
  const card = shown(
    'Test Port 3',
    planned(['Extraction', 6.95], ['Refinery', 3.7], ['Tourism', 0.05]),
  );
  expect(within(card).getByText('6 differ')).toBeVisible();
  const row = (name: string) =>
    card.querySelector<HTMLElement>(`[data-economy="${name}"]`)!;
  expect(cells(row('Refinery'))).toEqual(['Refinery', '365% 5 less', '370%']);
  expect(cells(row('Industrial'))).toEqual([
    'Industrial',
    '315% 315 more',
    'none',
  ]);
  expect(cells(row('Tourism'))).toEqual(['Tourism', 'none 5 less', '5%']);
  expect(row('Extraction')).not.toHaveClass('differs');
});

it('has the stock and its day one press away, and the services', async () => {
  const card = shown('Test Port 3', AS_BUILT);
  const stock = within(card)
    .getByText(/^Sells/)
    .closest('details')!;
  expect(stock).not.toHaveAttribute('open');
  expect(stock.querySelector('summary')).toHaveTextContent(
    'Sells 23 of 55 building goods',
  );
  const goods = within(stock).getAllByRole('listitem', { hidden: true });
  expect(goods).toHaveLength(23);
  const first = system.ports.find(({ name }) => name === 'Test Port 3')!
    .goods[0];
  expect(goods[0]).toHaveTextContent(first.name);
  expect(goods[0]).toHaveTextContent(`${first.stock_t.toLocaleString()} t`);
  expect(card).toHaveTextContent(
    'Shipyard, Outfitting, Vista Genomics, Universal Cartographics, System Colonisation',
  );
});

it('says to the minute when the stock was seen, where a player looked since the night', () => {
  const port = system.ports.find(({ name }) => name === 'Test Port 3')!;
  const said = (more: object) => {
    cleanup();
    const { container } = render(InStock, {
      port: { ...port, ...more },
      of: 55,
    });
    return container.querySelector('p')!.textContent!.trim();
  };
  const seen = new Date(Date.now() - 20.5 * 60_000).toISOString();
  expect(said({ market_live: true, market_at: seen })).toBe(
    'Seen in stock 20 minutes ago',
  );
  expect(said({})).toMatch(/^In stock on \d+ \w+/u);
});

it('makes up no percentages for a port only the nightly file has', () => {
  const card = shown('Test Port 7', planned(['Industrial', 1.6]));
  expect(within(card).queryByRole('table')).toBeNull();
  expect(card).toHaveTextContent('Mainly Industrial. Also Agriculture');
  expect(card).toHaveTextContent('The plan says Industrial 160%');
  expect(card).toHaveTextContent('Its percentages have not been read yet.');
  expect(within(card).getByText('Same main economy')).toBeVisible();
  cleanup();
  expect(
    within(shown('Test Port 7', planned(['Refinery', 1.6]))).getByText(
      'Another main economy',
    ),
  ).toBeVisible();
});

it('asks for one docking where nobody has been since it was finished', () => {
  // Its building site is still what the game last showed.
  const card = shown('Test Port 1', AS_BUILT, {
    real: { market_id: 3954301442, site_name: 'Test Port 1' },
  });
  expect(card).toHaveTextContent(
    'Nobody has docked at Test Port 1 since it was finished. Dock there once with EDMC running.',
  );
  expect(card).toHaveTextContent('Give this build that name.');
  expect(within(card).queryByText(/differ|planned/)).toBeNull();
});

it('asks for the name where the build has none, and says when it cannot look', () => {
  expect(shown('', AS_BUILT)).toHaveTextContent(
    "Give this build the port's name in the game to see what it became.",
  );
  cleanup();
  expect(shown('Test Port 3', AS_BUILT, { system: null })).toHaveTextContent(
    'What it became could not be read just now.',
  );
});

it('shows the game’s side alone while the plan has no figures', () => {
  const card = shown('Test Port 3', null);
  expect(card).toHaveTextContent('Extraction 695%, Refinery 365%');
  expect(card).not.toHaveTextContent('The plan says');
});

it.each(['Test Port 3', 'Test Port 7', 'Test Port 1', ''])(
  'has nothing wrong for a screen reader (%s)',
  async (name) => {
    const found = await axe.run(shown(name, AS_BUILT), {
      rules: {
        'color-contrast': { enabled: false },
        region: { enabled: false },
      },
    });
    expect(found.violations).toEqual([]);
  },
);
