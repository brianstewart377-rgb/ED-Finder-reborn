import { cleanup, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HaulAnswer } from '$lib/api/client';
import haul from '../../../../cypress/fixtures/journeys/haul/haul.json';
import GoodsTable from './GoodsTable.svelte';

const answer = haul as unknown as HaulAnswer;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the goods table, when its room changes', () => {
  const frame = () => new Promise((done) => window.requestAnimationFrame(done));

  /** The table in `width` px, and what tells it of another width. */
  function shown(width: number) {
    const room = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(width);
    let tell = (): void => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(told: () => void) {
          tell = told;
        }
        observe() {}
        disconnect() {}
      },
    );
    render(GoodsTable, {
      table: answer.together,
      carriers: answer.carriers ?? [],
      coming: new Map(),
      underForm: false,
      ontaken: () => {},
    });
    const headings = () =>
      within(screen.getByTestId('haul-table')).getAllByRole('columnheader')
        .length;
    return {
      headings,
      tell: () => tell(),
      give: (next: number) => room.mockReturnValue(next),
    };
  }

  // Another shape is another height. Taken while the browser tells the sizes,
  // it is a "ResizeObserver loop", at every width where a column gives way.
  it('takes another shape at the next frame, never while the sizes are being told', async () => {
    const table = shown(900);
    expect(table.headings()).toBe(5);
    table.give(560);
    table.tell();
    // Svelte draws what was changed before the browser goes on.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(table.headings()).toBe(5);
    await frame();
    await vi.waitFor(() => expect(table.headings()).toBe(4));
  });

  it('has its new shape in the first frame of a window that changed size', async () => {
    const table = shown(900);
    table.give(560);
    window.dispatchEvent(new Event('resize'));
    await frame();
    await Promise.resolve();
    expect(table.headings()).toBe(4);
  });
});
