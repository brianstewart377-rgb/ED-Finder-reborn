// Every body's slot counts in one list. The bodies are a real system's.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlanBodiesV1 } from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import { emptyPlan, setSlotCount, surfaceSlotPrediction } from './model';
import SlotList from './SlotList.svelte';

const bodies = real.bodies as unknown as PlanBodiesV1;
const system = bodies.system_id64;
const [star, first] = bodies.bodies;
/** Its bodies and its belts. Nothing is built at the middle of a pair, so that
 * has no line. */
const places =
  bodies.bodies.filter(({ body_type }) => body_type !== 'barycentre').length +
  bodies.belts.length;

afterEach(cleanup);

function show(model = emptyPlan(system)) {
  const onslot = vi.fn();
  const view = render(SlotList, {
    model,
    bodies,
    systemName: real.system_name,
    onslot,
  });
  const box = (name: string) =>
    screen.getByRole<HTMLInputElement>('textbox', { name });
  return { ...view, onslot, box };
}

describe('the list of slot counts', () => {
  it('has a line for every body, with no ground count where nothing can land', () => {
    show();
    const list = screen.getByTestId('plan-slot-list');
    expect(list.querySelectorAll('[data-kind=orbital]')).toHaveLength(places);
    expect(
      screen.queryByRole('textbox', { name: 'Star, on the ground' }),
    ).toBeNull();
    expect(screen.getByTestId('plan-slots-missing')).toHaveTextContent(
      `${places} bodies have no orbital count yet.`,
    );
  });

  it('shows what was entered, and our guess only as a guess', () => {
    const model = setSlotCount(emptyPlan(system), first.body_id, 'orbital', 3);
    const { box } = show(model);
    expect(box('1, in orbit').value).toBe('3');
    const ground = box('1, on the ground');
    expect(ground.value).toBe('');
    expect(ground.placeholder).toBe(`~${surfaceSlotPrediction(first)}`);
    expect(screen.getByTestId('plan-slots-missing')).toHaveTextContent(
      `${places - 1} bodies have`,
    );
  });

  it('keeps each number as it is left, and takes one back when it is emptied', async () => {
    const { box, onslot } = show();
    await fireEvent.change(box('Star, in orbit'), { target: { value: '2' } });
    expect(onslot).toHaveBeenLastCalledWith(star.body_id, 'orbital', 2);
    await fireEvent.change(box('1, on the ground'), { target: { value: '0' } });
    expect(onslot).toHaveBeenLastCalledWith(first.body_id, 'surface', 0);
    await fireEvent.change(box('Star, in orbit'), { target: { value: ' ' } });
    expect(onslot).toHaveBeenLastCalledWith(star.body_id, 'orbital', null);
  });

  it('says so of what is no number the site takes, and keeps nothing of it', async () => {
    const { box, onslot } = show();
    const at = box('Star, in orbit');
    for (const value of ['65', '-1', '1.5', 'two']) {
      await fireEvent.change(at, { target: { value } });
      expect(at).toHaveAttribute('aria-invalid', 'true');
      expect(at).toHaveAccessibleDescription(
        'A number from 0 to 64, or nothing.',
      );
    }
    expect(onslot).not.toHaveBeenCalled();
    await fireEvent.change(at, { target: { value: '64' } });
    expect(at).toHaveAttribute('aria-invalid', 'false');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onslot).toHaveBeenCalledTimes(1);
    // Two at once: each says it of its own.
    const other = box('1, in orbit');
    await fireEvent.change(at, { target: { value: '99' } });
    await fireEvent.change(other, { target: { value: '88' } });
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    expect(at).toHaveAttribute('aria-invalid', 'true');
    await fireEvent.change(other, { target: { value: '8' } });
    expect(at).toHaveAttribute('aria-invalid', 'true');
    expect(other).toHaveAttribute('aria-invalid', 'false');
  });

  it('goes to the next number with Enter, and up and down its own column', async () => {
    const { box } = show();
    box('Star, in orbit').focus();
    const press = (key: string) =>
      fireEvent.keyDown(document.activeElement!, { key });
    await press('Enter');
    expect(box('1, in orbit')).toHaveFocus();
    await press('Enter');
    expect(box('1, on the ground')).toHaveFocus();
    await press('ArrowDown');
    expect(document.activeElement).toHaveAttribute('data-kind', 'surface');
    expect(document.activeElement).not.toBe(box('1, on the ground'));
    await press('ArrowUp');
    expect(box('1, on the ground')).toHaveFocus();
    box('Star, in orbit').focus();
    await press('ArrowUp');
    expect(box('Star, in orbit')).toHaveFocus();
    // There is no next one after the last: Enter leaves it, which keeps it.
    const last = screen.getAllByRole('textbox').at(-1)!;
    last.focus();
    await press('Enter');
    expect(last).not.toHaveFocus();
  });

  it('has no axe violations', async () => {
    const { container } = show();
    const result = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
    expect(within(container).getAllByRole('textbox').length).toBeGreaterThan(
      places,
    );
  });
});
