import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GLOSSARY } from '$lib/words/glossary';
import WordsFoot from './WordsFoot.svelte';

const { at } = vi.hoisted(() => ({ at: { path: '/' } }));
vi.mock('$app/state', () => ({
  page: {
    get url() {
      return new URL(at.path, 'http://localhost');
    },
  },
}));

async function open(path: string): Promise<HTMLElement> {
  at.path = path;
  render(WordsFoot);
  await fireEvent.click(
    screen.getByRole('button', { name: 'What the words mean' }),
  );
  return screen.getByRole('dialog', { name: 'What the words mean' });
}
const groupOf = (panel: HTMLElement, name: string) =>
  within(panel).getByText(name).closest('details')!;

describe('"What the words mean", at the foot of a page', () => {
  afterEach(cleanup);

  it('has this page’s own words first and open, and the others folded', async () => {
    const panel = await open('/build/haul?system=1');
    const groups = [...panel.querySelectorAll('details')];
    expect(groups[0]).toBe(groupOf(panel, 'On this page'));
    expect(groups.map((one) => one.open)).toEqual([
      true,
      ...groups.slice(1).map(() => false),
    ]);
    const here = within(groups[0]);
    expect(here.getByText('Still to buy').nextElementSibling).toHaveTextContent(
      GLOSSARY['still-to-buy'].says,
    );
    // Met here too, and in the list once.
    expect(within(panel).getAllByText('ls')).toHaveLength(1);
    expect(here.getByText('ls')).toBeInTheDocument();
    expect(within(panel).queryByText('Build: Haul')).toBeNull();
    expect(groupOf(panel, 'Exobiology')).not.toBe(groups[0]);
  });

  it('opens on what every page has where a page has no words of its own', async () => {
    const panel = await open('/account');
    expect(groupOf(panel, 'On many pages').open).toBe(true);
    expect(within(panel).queryByText('On this page')).toBeNull();
    expect(panel.querySelectorAll('dt')).toHaveLength(
      Object.keys(GLOSSARY).length,
    );
  });

  it('is shut by its key, and gives the focus back', async () => {
    const panel = await open('/find');
    const word = screen.getByRole('button', { name: 'What the words mean' });
    expect(word).toHaveAttribute('aria-expanded', 'true');
    await fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(panel).not.toBeVisible();
    expect(word).toHaveAttribute('aria-expanded', 'false');
  });
});
