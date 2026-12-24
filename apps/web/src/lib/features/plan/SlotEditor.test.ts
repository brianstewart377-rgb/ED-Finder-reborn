import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SlotEditor from './SlotEditor.svelte';

afterEach(cleanup);

describe('commander slot editor', () => {
  it('retains the open editor when a Plan task tab receives a pointer press', async () => {
    render(SlotEditor, {
      label: 'A 1',
      kind: 'orbital',
      used: 0,
      value: 4,
      onchange: vi.fn(),
    });
    await fireEvent.click(
      screen.getByRole('button', {
        name: '0/4 orbital slots used on A 1',
      }),
    );
    const tablist = document.createElement('div');
    tablist.setAttribute('role', 'tablist');
    tablist.setAttribute('aria-label', 'Plan tasks');
    const tab = document.createElement('button');
    tablist.append(tab);
    document.body.append(tablist);
    await fireEvent.pointerDown(tab);
    expect(
      screen.getByRole('dialog', { name: 'Orbital slots on A 1' }),
    ).toBeVisible();
    tablist.remove();
  });

  it('shows unknown counts and commits commander changes bounded to 0–64', async () => {
    const onchange = vi.fn();
    const { rerender } = render(SlotEditor, {
      label: 'A 1',
      kind: 'orbital',
      used: 2,
      value: null,
      onchange,
    });
    const trigger = screen.getByRole('button', {
      name: '2 orbital slots used on A 1',
    });
    expect(trigger).toHaveTextContent('2/?');
    await fireEvent.click(trigger);
    expect(
      screen.getByText('Set the number Architect Mode shows.'),
    ).toBeVisible();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Increase orbital slots' }),
    );
    expect(onchange).toHaveBeenLastCalledWith(1);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Decrease orbital slots' }),
    );
    expect(onchange).toHaveBeenLastCalledWith(0);
    expect(
      screen.getByRole('button', { name: 'Decrease orbital slots' }),
    ).toBeDisabled();
    await fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    await rerender({ value: 63 });
    await fireEvent.click(trigger);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Increase orbital slots' }),
    );
    expect(onchange).toHaveBeenLastCalledWith(64);
    expect(
      screen.getByRole('button', { name: 'Increase orbital slots' }),
    ).toBeDisabled();
    await fireEvent.click(screen.getByRole('button', { name: 'Unknown' }));
    expect(onchange).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole('status')).toHaveTextContent('Unknown');
  });

  it('marks where a surface total comes from with a small sign, and in words where asked', async () => {
    const { container, rerender } = render(SlotEditor, {
      label: 'A 1',
      kind: 'surface',
      used: 1,
      value: 3,
      source: 'entered by you',
      onchange: vi.fn(),
    });
    const button = screen.getByRole('button');
    // Entered by the member: a pencil. No words take a line of their own,
    // but a pointer and a screen reader still get them.
    expect(button).toHaveTextContent(/1\/3$/);
    expect(button.querySelector('.slot-pencil')).not.toBeNull();
    expect(container.querySelector('.slot-source')).not.toBeVisible();
    expect(button).toHaveAccessibleDescription('entered by you');
    expect(button.title).toMatch(/\(entered by you\)$/);
    // Our guess: ~ before the total, and no pencil.
    await rerender({ source: 'predicted' });
    expect(button).toHaveTextContent(/1\/~3$/);
    expect(button.querySelector('.slot-pencil')).toBeNull();
    expect(button).toHaveAccessibleDescription('our guess');
    expect(button.title).toMatch(/\(our guess\)$/);
    // On a body's card, in words.
    await rerender({ sourceWords: true });
    expect(container.querySelector('.slot-source')).toBeVisible();
    // An orbital total only ever comes from the member: it has no mark.
    await rerender({ kind: 'orbital', source: 'entered by you' });
    expect(button).toHaveTextContent(/1\/3$/);
    expect(button.querySelector('.slot-pencil')).toBeNull();
  });

  it('focuses the editor, traps Tab, and returns focus on Escape and Done', async () => {
    render(SlotEditor, {
      label: 'B 2',
      kind: 'surface',
      used: 0,
      value: 4,
      onchange: vi.fn(),
    });
    const trigger = screen.getByRole('button', {
      name: '0/4 surface slots used on B 2',
    });
    trigger.focus();
    await fireEvent.click(trigger);
    const editor = screen.getByRole('dialog', {
      name: 'Surface slots on B 2',
    });
    await waitFor(() => expect(editor).toHaveFocus());
    await fireEvent.keyDown(window, { key: 'Tab' });
    expect(
      screen.getByRole('button', { name: 'Decrease surface slots' }),
    ).toHaveFocus();
    await fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(screen.getByRole('button', { name: 'Done' })).toHaveFocus();
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    await fireEvent.click(trigger);
    await fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('begins its spoken name with the figures in the box, and the pop-up text says them in words', async () => {
    const { rerender } = render(SlotEditor, {
      label: 'A 1',
      kind: 'orbital',
      used: 1,
      value: 3,
      onchange: vi.fn(),
    });
    const box = screen.getByRole('button');
    expect(box).toHaveTextContent('1/3');
    expect(box).toHaveAccessibleName('1/3 orbital slots used on A 1');
    // Not the pop-up text, which would be the whole of it a second time.
    expect(box).toHaveAccessibleDescription('2 free');
    expect(box.title).toBe('Orbital slots on A 1: 1 used, 3 total');
    await rerender({ keep: 1 });
    expect(box).toHaveAccessibleName(
      '1/3 orbital slots used on A 1, 1 left empty',
    );
    await rerender({ keep: 0, value: null });
    expect(box).toHaveTextContent('1/?');
    expect(box).toHaveAccessibleName('1 orbital slots used on A 1');
    expect(box).toHaveAccessibleDescription('total unknown');
    // A guess is told by its own words, not by the sign for one.
    await rerender({ kind: 'surface', value: 3, source: 'predicted' });
    expect(box).toHaveTextContent('1/~3');
    expect(box).toHaveAccessibleName('1/3 surface slots used on A 1');
    expect(box).toHaveAccessibleDescription('our guess');
    await rerender({ used: 0, value: null, disabled: true });
    expect(box).toHaveAccessibleName('0 surface slots on A 1');
    expect(box).toHaveAccessibleDescription('not available');
  });

  it('marks over-capacity counts with words as well as styling', () => {
    render(SlotEditor, {
      label: 'A Belt',
      kind: 'orbital',
      used: 3,
      value: 1,
      onchange: vi.fn(),
    });
    expect(
      screen.getByRole('button', {
        name: '3/1 orbital slots used on A Belt, over capacity',
      }),
    ).toHaveClass('over-capacity');
    expect(screen.getByText('Over capacity')).toBeInTheDocument();
  });

  it('keeps unavailable surface slots non-editable', async () => {
    render(SlotEditor, {
      label: 'A',
      kind: 'surface',
      used: 0,
      value: null,
      disabled: true,
      onchange: vi.fn(),
    });
    const trigger = screen.getByRole('button', {
      name: '0 surface slots on A',
    });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveTextContent(/^0$/);
    await fireEvent.click(trigger);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes when clicking elsewhere without taking focus from that control', async () => {
    render(SlotEditor, {
      label: 'A',
      kind: 'orbital',
      used: 0,
      value: 2,
      onchange: vi.fn(),
    });
    await fireEvent.click(screen.getByRole('button'));
    const outside = document.createElement('button');
    outside.textContent = 'Another body';
    document.body.append(outside);
    outside.focus();
    await fireEvent.pointerDown(outside);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(outside).toHaveFocus();
    outside.remove();
  });

  it('has no automated accessibility violations while editing', async () => {
    const { container } = render(SlotEditor, {
      label: 'A',
      kind: 'orbital',
      used: 0,
      value: null,
      onchange: vi.fn(),
    });
    await fireEvent.click(screen.getByRole('button'));
    const result = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });
});
