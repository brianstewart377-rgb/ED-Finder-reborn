import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import type { FinderPageEnvelope } from '$lib/api/client';
import ResultsSummary from './ResultsSummary.svelte';

// Taken from FinderResultRanking.test.ts when the colony types' Find was
// retired (ratings rebuild, step 8): the summary's tests, without the
// colony-type ranking's own.

afterEach(cleanup);

const page = (
  total: number,
  truncation: FinderPageEnvelope['truncation'],
): FinderPageEnvelope => ({
  page_size: 50,
  count: 3,
  total,
  navigable_total: total,
  offset: 50,
  navigation_limit: 1_000,
  truncation,
});

describe('how many results are shown, and of how many', () => {
  it('says 1,000+ only where the API found a 1,001st match', async () => {
    const { rerender, container } = render(ResultsSummary, {
      page: page(153, { source: 'local-search', total_is_capped: false }),
    });
    expect(screen.getByText('Showing 51 to 53 of 153')).toBeInTheDocument();
    // Said once.
    expect(container.textContent?.match(/153/gu)).toHaveLength(1);
    await rerender({
      page: page(1_000, { source: 'local-search', total_is_capped: false }),
    });
    expect(container.textContent).not.toContain('1,000+');
    await rerender({
      page: page(1_000, { source: 'local-search', total_is_capped: true }),
    });
    expect(
      screen.getByText('Showing 51 to 53 of 1,000+, the first 1,000 listed'),
    ).toBeInTheDocument();
    expect(container.textContent?.toLowerCase()).not.toContain('fit');
    expect(container.textContent).not.toContain('matches for');
  });

  it('gives no total for a page whose matches were not counted, and says whether the count is on its way', async () => {
    const uncounted = page(53, {
      source: 'local-search',
      total_is_capped: false,
      total_is_counted: false,
    });
    const { rerender, container } = render(ResultsSummary, {
      page: uncounted,
      counting: true,
    });
    // 53 is how far the page reaches, not how many matches there are.
    expect(screen.getByText('Showing 51 to 53')).toBeInTheDocument();
    expect(screen.getByText('Counting the matches…')).toBeInTheDocument();
    expect(container.textContent).not.toContain('of 53');
    expect(container.textContent).not.toContain('53 matches');
    // The count did not come.
    await rerender({ page: uncounted, counting: false });
    expect(
      screen.getByText(
        /^At least 53\s+matches; they could not be counted in\s+time\.$/u,
      ),
    ).toBeInTheDocument();
    expect(container.textContent).not.toContain('Counting');
    // The count came: the usual words.
    await rerender({
      page: page(153, { source: 'local-search', total_is_capped: false }),
      counting: false,
    });
    expect(screen.getByText('Showing 51 to 53 of 153')).toBeInTheDocument();
  });

  it.each([0, 950])(
    'says nothing where nothing is found, at offset %s: the list has that',
    (offset) => {
      const { container } = render(ResultsSummary, {
        page: {
          ...page(0, { source: 'local-search', total_is_capped: true }),
          count: 0,
          offset,
        },
      });
      expect(container).toHaveTextContent('');
      expect(container).not.toHaveTextContent('Showing');
    },
  );

  it('says it in a few words for a phone, and nothing where none was found', async () => {
    const counted = { source: 'local-search', total_is_capped: false } as const;
    const { rerender, container } = render(ResultsSummary, {
      page: { ...page(153, counted), offset: 0 },
      short: true,
    });
    const said = () => container.textContent?.replace(/\s+/gu, ' ').trim();
    expect(said()).toBe('3 of 153');
    // Further on, which of them these are.
    await rerender({ page: page(153, counted) });
    expect(said()).toBe('51 to 53 of 153');
    await rerender({
      page: page(1_000, { ...counted, total_is_capped: true }),
    });
    expect(said()).toBe('51 to 53 of 1,000+');
    const uncounted = { ...counted, total_is_counted: false };
    await rerender({
      page: { ...page(3, uncounted), offset: 0 },
      counting: true,
    });
    expect(said()).toBe('The first 3 Counting the matches…');
    await rerender({ page: { ...page(0, counted), count: 0, offset: 0 } });
    expect(said()).toBe('');
  });
});
