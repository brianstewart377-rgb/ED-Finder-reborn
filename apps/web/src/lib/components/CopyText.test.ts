import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import CopyText from './CopyText.svelte';

const NAME = 'Col 285 Sector BW-U c3-5';
const writeText = vi.fn<(text: string) => Promise<void>>();

describe('the one-press copy button', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    writeText.mockReset();
    writeText.mockResolvedValue();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('copies exactly the name, shows a tick for a moment, then is ready again', async () => {
    render(CopyText, { text: NAME });
    const button = screen.getByTestId('copy-text');
    expect(button).toHaveAccessibleName(`Copy ${NAME}`);
    expect(button).toHaveAttribute('title', 'Copy the system name');
    expect(screen.getByRole('status')).toHaveTextContent('');
    await fireEvent.click(button);
    await vi.advanceTimersByTimeAsync(0);
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(NAME);
    expect(button).toHaveAttribute('title', 'Copied');
    expect(button).toHaveClass('copied');
    expect(screen.getByRole('status')).toHaveTextContent(`Copied ${NAME}`);
    await vi.advanceTimersByTimeAsync(1599);
    expect(button).toHaveClass('copied');
    await vi.advanceTimersByTimeAsync(1);
    expect(button).not.toHaveClass('copied');
    expect(button).toHaveAttribute('title', 'Copy the system name');
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('says so when the browser will not let it copy', async () => {
    writeText.mockRejectedValue(new Error('not allowed'));
    render(CopyText, { text: NAME });
    const button = screen.getByTestId('copy-text');
    await fireEvent.click(button);
    await vi.advanceTimersByTimeAsync(0);
    expect(button).toHaveClass('failed');
    expect(button).not.toHaveClass('copied');
    expect(button.getAttribute('title')).toContain('Copying did not work here');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Copying did not work here',
    );
  });

  it('only copies: a label around it does not have its box ticked by the press', async () => {
    render(CopyText, { text: NAME });
    const button = screen.getByTestId('copy-text');
    const press = new MouseEvent('click', { bubbles: true, cancelable: true });
    button.dispatchEvent(press);
    await vi.advanceTimersByTimeAsync(0);
    expect(writeText).toHaveBeenCalledWith(NAME);
    // A label ticks its box as the press's default action: there is none.
    expect(press.defaultPrevented).toBe(true);
  });
});
