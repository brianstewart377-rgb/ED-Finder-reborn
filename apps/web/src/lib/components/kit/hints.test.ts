import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HintsTestHost from './HintsTestHost.svelte';

const hint = () => document.querySelector('.kit-hint')?.textContent ?? null;
const named = (name: string) => screen.getByRole('button', { name });

/** An event as a mouse, or a finger, sends it: jsdom's have no pointerType. */
function pointer(
  name: string,
  on: Element,
  more: Record<string, unknown> = {},
): Promise<boolean> {
  const event = new MouseEvent(name, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({ pointerType: 'mouse', ...more }))
    Object.defineProperty(event, key, { value });
  return Promise.resolve(fireEvent(on, event));
}
const touch = { pointerType: 'touch', clientX: 10, clientY: 10 };
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('for a mouse', () => {
  it('shows it once the mouse rests there, in place of the browser’s own', async () => {
    render(HintsTestHost);
    const copy = named('Copy');
    await pointer('pointerover', copy);
    // The browser would show what stands there.
    expect(copy).toHaveAttribute('title', '');
    await wait(349);
    expect(hint()).toBeNull();
    await wait(1);
    expect(hint()).toBe('Copy the name');
    await pointer('pointerover', named('Plain'));
    await wait(0);
    expect(hint()).toBeNull();
    expect(copy).toHaveAttribute('title', 'Copy the name');
  });

  it('shows the next one at once, and the inner of two', async () => {
    render(HintsTestHost);
    await pointer('pointerover', named('Copy'));
    await wait(350);
    const inner = screen.getByText('T');
    await pointer('pointerover', inner);
    await wait(0);
    expect(hint()).toBe('Tourism economy');
    await pointer('pointerover', inner.parentElement!);
    await wait(0);
    expect(hint()).toBe('The whole row');
    await pointer('pointerover', inner);
    await wait(0);
    expect(hint()).toBe('Tourism economy');
  });

  it('goes along with words that change, and with those that are taken away', async () => {
    const { rerender } = render(HintsTestHost);
    await pointer('pointerover', named('Copy'));
    await wait(350);
    await rerender({ copied: true });
    await wait(0);
    expect(hint()).toBe('Copied');
    await pointer('pointerover', named('Plain'));
    expect(named('Copy')).toHaveAttribute('title', 'Copied');

    await pointer('pointerover', named('Add'));
    await wait(350);
    expect(hint()).toBe('No more fit here');
    await rerender({ full: false });
    await wait(0);
    expect(hint()).toBeNull();
    await pointer('pointerover', named('Plain'));
    expect(named('Add')).not.toHaveAttribute('title');
  });

  it('goes at a press, and shows at once what the page answers to it', async () => {
    const { rerender } = render(HintsTestHost);
    const copy = named('Copy');
    await pointer('pointerover', copy);
    await wait(350);
    await pointer('pointerdown', copy);
    await wait(0);
    expect(hint()).toBeNull();
    await rerender({ copied: true });
    await wait(0);
    expect(hint()).toBe('Copied');
  });

  it('goes at Escape, which is for the panel around it too', async () => {
    render(HintsTestHost);
    await pointer('pointerover', named('Copy'));
    await wait(350);
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    await fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(hint()).toBeNull();
    expect(outer).toHaveBeenCalledOnce();
    window.removeEventListener('keydown', outer);
  });
});

describe('for the keyboard', () => {
  it('shows it as the focus gets there, and leaves the title to the screen reader', async () => {
    render(HintsTestHost);
    const copy = named('Copy');
    vi.spyOn(copy, 'matches').mockReturnValue(true);
    copy.focus();
    await wait(0);
    expect(hint()).toBe('Copy the name');
    expect(copy).toHaveAccessibleDescription('Copy the name');
    named('Plain').focus();
    await wait(0);
    expect(hint()).toBeNull();
  });

  it('comes when the page moves the focus itself, and has no part in how it does', async () => {
    const ontake = vi.fn();
    const { rerender } = render(HintsTestHost, { ontake });
    const both = [named('Copy'), named('Add')];
    for (const one of both) vi.spyOn(one, 'matches').mockReturnValue(true);
    both[0].focus();
    await wait(0);
    expect(hint()).toBe('Copy the name');
    await rerender({ taking: true });
    await wait(0);
    expect(hint()).toBe('No more fit here');
    expect(ontake).toHaveBeenCalledOnce();
  });
});

describe('for a finger', () => {
  it('shows it when the finger stays on a key, which is then not pressed', async () => {
    const onpress = vi.fn();
    render(HintsTestHost, { onpress });
    const copy = named('Copy');
    await pointer('pointerdown', copy, touch);
    await wait(449);
    expect(hint()).toBeNull();
    await wait(1);
    expect(hint()).toBe('Copy the name');
    // The phone's own menu does not come over it.
    expect(await pointer('contextmenu', copy)).toBe(false);
    await pointer('pointerup', copy, touch);
    await fireEvent.click(copy);
    expect(onpress).not.toHaveBeenCalled();
    expect(hint()).toBe('Copy the name');
    // A tap is a press, as ever, and takes the words away.
    await pointer('pointerdown', copy, touch);
    await wait(100);
    expect(hint()).toBeNull();
    await pointer('pointerup', copy, touch);
    await fireEvent.click(copy);
    await wait(500);
    expect(onpress).toHaveBeenCalledOnce();
    expect(hint()).toBeNull();
  });

  it('shows nothing when the finger was moving the page', async () => {
    const onpress = vi.fn();
    render(HintsTestHost, { onpress });
    const copy = named('Copy');
    await pointer('pointerdown', copy, touch);
    await pointer('pointermove', copy, { ...touch, clientY: 40 });
    await wait(1000);
    expect(hint()).toBeNull();
    const mark = screen.getByText('T');
    await pointer('pointerdown', mark, touch);
    await pointer('pointercancel', mark, touch);
    await pointer('pointerup', mark, touch);
    await wait(0);
    expect(hint()).toBeNull();
  });

  it('is out of the way of what is dragged, which hears its own press', async () => {
    const onpress = vi.fn();
    render(HintsTestHost, { onpress });
    const copy = named('Copy');
    await pointer('pointerdown', copy, touch);
    await wait(450);
    expect(hint()).toBe('Copy the name');
    await pointer('pointermove', copy, { ...touch, clientY: 60 });
    await wait(0);
    expect(hint()).toBeNull();
    await pointer('pointerup', copy, touch);
    await fireEvent.click(copy);
    expect(onpress).toHaveBeenCalledOnce();
  });

  it('shows it at a tap on what is no key', async () => {
    render(HintsTestHost);
    const mark = screen.getByText('T');
    await pointer('pointerdown', mark, touch);
    await pointer('pointerup', mark, touch);
    await wait(0);
    expect(hint()).toBe('Tourism economy');
    await pointer('pointerdown', named('Plain'), touch);
    await wait(0);
    expect(hint()).toBeNull();
  });
});
