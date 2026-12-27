import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { createRawSnippet, tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GLOSSARY } from '$lib/words/glossary';
import BigNumber from './BigNumber.svelte';
import Gauge from './Gauge.svelte';
import KitTestHost from './KitTestHost.svelte';
import Nothing from './Nothing.svelte';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the kit', () => {
  it('heads a page with its name, facts, switches and actions, in that order', () => {
    const { container } = render(KitTestHost);
    const head = container.querySelector('header')!;
    const heading = within(head).getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('LP 634-1');
    const order = [
      heading,
      within(head).getByRole('button', { name: 'Copy LP 634-1' }),
      within(head).getByText('5 bodies'),
      within(head).getByRole('button', { name: 'Built so far' }),
      within(head).getByRole('button', { name: 'Build order' }),
      within(head).getByRole('button', { name: 'Review' }),
    ];
    order
      .slice(1)
      .forEach((after, at) =>
        expect(
          order[at].compareDocumentPosition(after) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy(),
      );
  });

  it('has a switch that says what is on, and only tells of a change', async () => {
    const onpress = vi.fn();
    render(KitTestHost, { onpress });
    const group = screen.getByRole('group', { name: 'Show' });
    const [now, after] = within(group).getAllByRole('button');
    await fireEvent.click(now);
    expect(onpress).not.toHaveBeenCalled();
    await fireEvent.click(after);
    expect(onpress).toHaveBeenCalledExactlyOnceWith('after');
    expect(now).toHaveAttribute('aria-pressed', 'false');
    expect(after).toHaveAttribute('aria-pressed', 'true');
  });

  it('has a switch of links where each choice is a page', () => {
    render(KitTestHost);
    const links = within(
      screen.getByRole('navigation', { name: 'Plan or Haul' }),
    ).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/build/plan',
      '/build/haul',
    ]);
    expect(links.map((link) => link.getAttribute('aria-current'))).toEqual([
      null,
      'page',
    ]);
  });

  it('has keys that press, send, lead somewhere, or are off', async () => {
    const onpress = vi.fn();
    render(KitTestHost, { onpress });
    await fireEvent.click(screen.getByRole('button', { name: 'Build order' }));
    expect(onpress).toHaveBeenLastCalledWith('quiet');
    expect(screen.getByRole('button', { name: 'Review' })).toHaveAttribute(
      'type',
      'submit',
    );
    expect(screen.getByRole('link', { name: 'Find' })).toHaveAttribute(
      'href',
      '/find',
    );
    const off = screen.getByRole('button', { name: 'Abandon' });
    expect(off).toBeDisabled();
    expect(off).toHaveClass('kit-key', 'danger');
  });

  it('names a panel by its heading', () => {
    render(KitTestHost);
    expect(screen.getByRole('region', { name: 'Summary' })).toHaveClass(
      'kit-panel',
    );
    expect(screen.getByRole('region', { name: 'Compared' })).toHaveClass(
      'kit-screen',
    );
  });

  it('sweeps a gauge to a new value, and stops at its ends', async () => {
    const { container, rerender } = render(KitTestHost);
    const [level, balance] = container.querySelectorAll<HTMLElement>('figure');
    const at = (gauge: HTMLElement) =>
      Number(gauge.style.getPropertyValue('--v'));
    expect(at(level)).toBeCloseTo(0.24);
    expect(level).toHaveTextContent('24% done');
    // Below nothing, and further than its scale goes.
    expect(at(balance)).toBe(-1);
    // Below nothing is red in both looks (the bar and the needle's side).
    expect(balance).toHaveClass('balance', 'below');
    expect(level).not.toHaveClass('below');
    await rerender({ share: 0.9 });
    // The same drawing with a new value, so that it moves there.
    expect(container.querySelector('figure')).toBe(level);
    expect(at(level)).toBeCloseTo(0.9);
    expect(level).toHaveTextContent('90%');
    await rerender({ share: 4 });
    expect(at(level)).toBe(1);
    // Both drawings are there; the look's tokens show one.
    expect(level.querySelectorAll('svg[aria-hidden=true]')).toHaveLength(2);
  });

  it('counts a large number to its new value, and says only where it ends', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (step: FrameRequestCallback) =>
      frames.push(step),
    );
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    const { container, rerender } = render(KitTestHost);
    const seen = container.querySelector('.kit-big-number strong')!;
    const said = container.querySelector('.kit-big-number .said')!;
    expect(seen).toHaveTextContent('+5');
    await rerender({ points: -12 });
    expect(said).toHaveTextContent('-12');
    expect(seen).toHaveTextContent('+5');
    frames.pop()!(1200);
    await tick();
    const halfway = Number(seen.textContent);
    expect(halfway).toBeLessThan(5);
    expect(halfway).toBeGreaterThan(-12);
    frames.pop()!(1500);
    await tick();
    expect(seen).toHaveTextContent('-12');
    // It has arrived: nothing goes on running.
    expect(frames).toEqual([]);
  });

  it('fills a bar by its share', () => {
    const { container } = render(KitTestHost);
    const bar = container.querySelector<HTMLElement>('.kit-stat-bar')!;
    expect(bar.style.getPropertyValue('--v')).toBe('0.5');
    expect(bar).toHaveTextContent('Bodies 46');
  });

  it('names its fields, and hands on what is chosen', async () => {
    const { container } = render(KitTestHost);
    expect(screen.getByRole('textbox', { name: /System name/ })).toBeVisible();
    await fireEvent.change(screen.getByRole('combobox', { name: 'Economy' }), {
      target: { value: 'Refinery' },
    });
    expect(container.querySelector('output')).toHaveTextContent('Refinery');
  });

  it('says what is not there in one frame, and sounds it only when something went wrong', () => {
    const words = (text: string) =>
      createRawSnippet(() => ({ render: () => `<span>${text}</span>` }));
    const said = {
      title: 'No builds yet',
      children: words('Dock at a site.'),
    };
    render(Nothing, said);
    const quiet = screen.getByRole('region', { name: 'No builds yet' });
    expect(quiet).toHaveTextContent('Dock at a site.');
    expect(screen.queryByRole('alert')).toBeNull();
    cleanup();
    render(Nothing, {
      ...said,
      trouble: true,
      keys: createRawSnippet(() => ({
        render: () => '<button type="button">Try again</button>',
      })),
    });
    const loud = screen.getByRole('alert', { name: 'No builds yet' });
    expect(within(loud).getByRole('heading', { level: 2 })).toBeVisible();
    expect(
      within(loud).getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  });

  it('has no accessibility fault that can be found without a screen', async () => {
    const { container } = render(KitTestHost);
    const result = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });

  it('says what a figure’s name means, where the glossary has it', async () => {
    render(BigNumber, { label: 'T2', means: 't2', value: 5 });
    render(Gauge, {
      label: 'Wealth',
      means: 'wealth',
      value: 5,
      max: 9,
      text: '+5',
    });
    for (const [name, id] of [
      ['T2', 't2'],
      ['Wealth', 'wealth'],
    ] as const) {
      screen.getByRole('button', { name }).focus();
      await vi.waitFor(() =>
        expect(screen.getByRole('tooltip')).toHaveTextContent(
          GLOSSARY[id].says,
        ),
      );
    }
  });
});
