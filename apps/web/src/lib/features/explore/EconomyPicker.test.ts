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
import type { EconomyName } from '$lib/api/client';
import EconomyPicker from './EconomyPicker.svelte';
import { ECONOMY_NAMES, type EconomyOrder } from './economy-state';
import { GLOSSARY } from '$lib/words/glossary';
import { PICKER_HELP } from './economy-words';

afterEach(cleanup);

function picker(
  economies: readonly EconomyName[] = [],
  order: EconomyOrder = 'strongest',
  near = false,
) {
  const onchange = vi.fn();
  const result = render(EconomyPicker, {
    chosen: { on: true, economies, order },
    near,
    onchange,
  });
  return { ...result, onchange };
}

/**
 * The picker as the page holds it: what it asks for comes back to it as
 * what is chosen (through the address, on the page).
 */
function livePicker(
  economies: readonly EconomyName[] = [],
  order: EconomyOrder = 'strongest',
) {
  const onchange = vi.fn();
  const result = render(EconomyPicker, {
    chosen: { on: true, economies, order },
    near: false,
    onchange,
  });
  onchange.mockImplementation(
    (next: { economies: readonly EconomyName[]; order: EconomyOrder }) =>
      result.rerender({ chosen: { on: true, ...next }, near: false, onchange }),
  );
  return { ...result, onchange };
}

const economySelect = () => screen.getByRole('combobox', { name: 'Economy' });
const secondSelect = () =>
  screen.getByRole('combobox', { name: 'Together with' });
/** What a dotted word says when it is pointed at. */
async function help(word: string): Promise<string | null> {
  const term = screen.getByRole('button', { name: word });
  await fireEvent.mouseEnter(term);
  const said = screen.getByRole('tooltip').textContent;
  await fireEvent.mouseLeave(term);
  expect(screen.queryByRole('tooltip')).toBeNull();
  return said;
}
const labels = (select: HTMLElement) =>
  within(select)
    .getAllByRole('option')
    .map((option) => option.textContent);

describe('the economy picker', () => {
  it('offers no economy and the seven economies, by the names players use', () => {
    picker();
    expect(economySelect()).toHaveProperty('tagName', 'SELECT');
    expect(economySelect()).toHaveValue('');
    expect(labels(economySelect())).toEqual([
      'Any economy',
      'Agriculture',
      'Extraction',
      'High Tech',
      'Industrial',
      'Military',
      'Refinery',
      'Tourism',
    ]);
    // Nothing to pair with, and no order to choose, until an economy is named.
    expect(
      screen.queryByRole('combobox', { name: 'Together with' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: 'Which systems first' }),
    ).not.toBeInTheDocument();
  });

  it('says what no economy lists, on the word: across the band, and near a system', async () => {
    const { rerender, container } = picker();
    // Nothing is explained until it is asked for.
    expect(container.querySelector('p')).toBeNull();
    expect(await help('Economy')).toBe(PICKER_HELP.ground_slots);
    await rerender({
      chosen: { on: true, economies: [], order: 'strongest' },
      near: true,
    });
    expect(await help('Economy')).toBe(PICKER_HELP.nearest);
  });

  it.each(ECONOMY_NAMES)('asks for one economy: %s', async (economy) => {
    const { onchange } = picker();
    await fireEvent.change(economySelect(), { target: { value: economy } });
    expect(onchange).toHaveBeenCalledExactlyOnceWith({
      economies: [economy],
      order: 'strongest',
    });
  });

  it('offers Strongest and Purest for one economy, one click apart', async () => {
    const { onchange, rerender } = picker(['Refinery']);
    const group = screen.getByRole('group', { name: 'Which systems first' });
    const strongest = within(group).getByRole('button', {
      name: 'Highest number',
    });
    const purest = within(group).getByRole('button', {
      name: 'Cleaner markets',
    });
    expect(strongest).toHaveAttribute('aria-pressed', 'true');
    expect(purest).toHaveAttribute('aria-pressed', 'false');
    expect(await help('Show first')).toBe(GLOSSARY['show-first'].says);
    // The order already chosen asks for nothing again.
    await fireEvent.click(strongest);
    expect(onchange).not.toHaveBeenCalled();
    await fireEvent.click(purest);
    expect(onchange).toHaveBeenCalledExactlyOnceWith({
      economies: ['Refinery'],
      order: 'purest',
    });
    await rerender({
      chosen: { on: true, economies: ['Refinery'], order: 'purest' },
      near: false,
    });
    expect(purest).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the order when another single economy is chosen', async () => {
    const { onchange } = picker(['Refinery'], 'purest');
    await fireEvent.change(economySelect(), { target: { value: 'Tourism' } });
    expect(onchange).toHaveBeenCalledExactlyOnceWith({
      economies: ['Tourism'],
      order: 'purest',
    });
  });

  it('pairs an economy with any of the other six', async () => {
    const { onchange } = picker(['Refinery']);
    expect(secondSelect()).toHaveValue('');
    expect(labels(secondSelect())).toEqual([
      'None',
      'Agriculture',
      'Extraction',
      'High Tech',
      'Industrial',
      'Military',
      'Tourism',
    ]);
    await fireEvent.change(secondSelect(), {
      target: { value: 'Agriculture' },
    });
    // A pair is two economies in one fixed order, and has one order of its own.
    expect(onchange).toHaveBeenCalledExactlyOnceWith({
      economies: ['Agriculture', 'Refinery'],
      order: 'strongest',
    });
  });

  it('does not swap the two boxes when the second economy sorts before the first', async () => {
    const { onchange } = livePicker(['Refinery']);
    await fireEvent.change(secondSelect(), {
      target: { value: 'Industrial' },
    });
    // What is asked for is the pair in its one fixed order...
    expect(onchange).toHaveBeenLastCalledWith({
      economies: ['Industrial', 'Refinery'],
      order: 'strongest',
    });
    // ...and the boxes still read as they were chosen.
    await waitFor(() => expect(secondSelect()).toHaveValue('Industrial'));
    expect(economySelect()).toHaveValue('Refinery');
    expect(labels(secondSelect())).not.toContain('Refinery');
    // Taking the second off leaves the one in the first box.
    await fireEvent.change(secondSelect(), { target: { value: '' } });
    expect(onchange).toHaveBeenLastCalledWith({
      economies: ['Refinery'],
      order: 'strongest',
    });
    await waitFor(() => expect(secondSelect()).toHaveValue(''));
    expect(economySelect()).toHaveValue('Refinery');
  });

  it('shows a pair that came with the address in its fixed order, with no Strongest or Purest', async () => {
    picker(['HighTech', 'Tourism']);
    expect(economySelect()).toHaveValue('HighTech');
    expect(secondSelect()).toHaveValue('Tourism');
    expect(
      screen.queryByRole('group', { name: 'Which systems first' }),
    ).not.toBeInTheDocument();
    expect(await help('Together with')).toBe(PICKER_HELP.pair);
  });

  it('changes either economy of a pair, and takes the second off again', async () => {
    const { onchange } = livePicker(['HighTech', 'Tourism'], 'strongest');
    await fireEvent.change(economySelect(), { target: { value: 'Refinery' } });
    expect(onchange).toHaveBeenLastCalledWith({
      economies: ['Refinery', 'Tourism'],
      order: 'strongest',
    });
    await waitFor(() => expect(economySelect()).toHaveValue('Refinery'));
    expect(secondSelect()).toHaveValue('Tourism');
    // Choosing the same economy twice is one economy.
    await fireEvent.change(economySelect(), { target: { value: 'Tourism' } });
    expect(onchange).toHaveBeenLastCalledWith({
      economies: ['Tourism'],
      order: 'strongest',
    });
    await waitFor(() => expect(economySelect()).toHaveValue('Tourism'));
    expect(secondSelect()).toHaveValue('');
    // A second that sorts first, then off again: the first box stays.
    await fireEvent.change(secondSelect(), { target: { value: 'HighTech' } });
    expect(onchange).toHaveBeenLastCalledWith({
      economies: ['HighTech', 'Tourism'],
      order: 'strongest',
    });
    await waitFor(() => expect(secondSelect()).toHaveValue('HighTech'));
    expect(economySelect()).toHaveValue('Tourism');
    await fireEvent.change(secondSelect(), { target: { value: '' } });
    expect(onchange).toHaveBeenLastCalledWith({
      economies: ['Tourism'],
      order: 'strongest',
    });
    // "Any economy" asks for none at all.
    await fireEvent.change(economySelect(), { target: { value: '' } });
    expect(onchange).toHaveBeenLastCalledWith({
      economies: [],
      order: 'strongest',
    });
    await waitFor(() =>
      expect(
        screen.queryByRole('combobox', { name: 'Together with' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('has no accessibility violations, for none, one and a pair', async () => {
    for (const economies of [
      [],
      ['Refinery'],
      ['HighTech', 'Tourism'],
    ] as const) {
      const { container } = picker(economies);
      const results = await axe.run(container, {
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(results.violations).toEqual([]);
      cleanup();
    }
  });
});
