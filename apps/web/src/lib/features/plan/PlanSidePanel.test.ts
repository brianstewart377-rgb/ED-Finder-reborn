import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import axe from 'axe-core';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PlanSidePanel from './PlanSidePanel.svelte';

afterEach(cleanup);

const panel = (props: Record<string, unknown> = {}) =>
  render(PlanSidePanel, {
    id: 'test-panel',
    label: 'Test panel',
    open: true,
    onclose: vi.fn(),
    children: createRawSnippet(() => ({
      render: () => '<p data-inside>what the panel holds</p>',
    })),
    ...props,
  });

describe('a plan side panel', () => {
  it('is hidden while closed, but still holds what is in it', () => {
    panel({ open: false });
    const aside = screen.getByTestId('test-panel');
    expect(aside).not.toBeVisible();
    expect(aside.querySelector('[data-inside]')).not.toBeNull();
  });

  it('is a named region that shows its contents and a Close button when open', async () => {
    const onclose = vi.fn();
    panel({ onclose });
    expect(
      screen.getByRole('complementary', { name: 'Test panel' }),
    ).toBeVisible();
    expect(screen.getByText('what the panel holds')).toBeVisible();
    await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onclose).toHaveBeenCalledOnce();
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
  });

  it('closes on Escape only while focus is inside it', async () => {
    const onclose = vi.fn();
    panel({ onclose });
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();
    await fireEvent.keyDown(outside, { key: 'Escape' });
    expect(onclose).not.toHaveBeenCalled();
    screen.getByRole('button', { name: 'Close' }).focus();
    await fireEvent.keyDown(screen.getByRole('button', { name: 'Close' }), {
      key: 'Escape',
    });
    expect(onclose).toHaveBeenCalledOnce();
    outside.remove();
  });

  it('closes on Escape with focus on nothing, unless a dialog is open', async () => {
    const onclose = vi.fn();
    panel({ onclose });
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    expect(document.body).toHaveFocus();
    await fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onclose).not.toHaveBeenCalled();
    dialog.remove();
    await fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onclose).toHaveBeenCalledOnce();
  });

  it('can be wide, and have buttons of its own before Close', () => {
    panel({
      wide: true,
      actions: createRawSnippet(() => ({
        render: () => '<button type="button">Undo</button>',
      })),
    });
    expect(screen.getByTestId('test-panel')).toHaveClass('wide');
    expect(
      screen.getAllByRole('button').map((button) => button.textContent),
    ).toEqual(['Undo', 'Close']);
  });

  it('does not close on Escape while it is closed', async () => {
    const onclose = vi.fn();
    panel({ open: false, onclose });
    screen.getByTestId('test-panel-close').focus();
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(onclose).not.toHaveBeenCalled();
  });
});
