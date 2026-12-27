import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import InspectPopout from './InspectPopout.svelte';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

it('stays open when the key that was pressed in it is gone by its own press, and shuts for a press outside', async () => {
  const trigger = document.createElement('button');
  const outside = document.createElement('button');
  document.body.append(trigger, outside);
  const onclose = vi.fn();
  render(InspectPopout, {
    id: 'box',
    title: 'Compare systems',
    open: true,
    trigger,
    kind: 'compare',
    onclose,
    // As a browser does it: what the press changes is on the page before the
    // window hears of the press.
    children: createRawSnippet(() => ({
      render: () => '<button type="button">Clear</button>',
      setup: (key) => {
        key.addEventListener('click', () => key.remove());
      },
    })),
  });
  await fireEvent.click(await screen.findByRole('button', { name: 'Clear' }));
  expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  expect(onclose).not.toHaveBeenCalled();
  await fireEvent.click(outside);
  expect(onclose).toHaveBeenCalledOnce();
});
