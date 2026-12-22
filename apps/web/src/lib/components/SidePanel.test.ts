import axe from 'axe-core';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { registerPopout } from './popout-stack';
import Host from './SidePanelTestHost.svelte';

// A real click puts focus on the button first; the test's click does not.
async function press(name: string): Promise<HTMLElement> {
  const button = screen.getByRole('button', { name });
  button.focus();
  await fireEvent.click(button);
  return button;
}
const first = () => screen.getByTestId('first');
const second = () => screen.getByTestId('second');

describe('the side panel', () => {
  afterEach(() => cleanup());

  it('is shut until it is opened, and says what it is and how to close it', async () => {
    render(Host);
    expect(first()).not.toBeVisible();
    await press('Open first');
    expect(first()).toBeVisible();
    expect(screen.getByRole('dialog', { name: 'First panel' })).toBe(first());
    expect(first()).toHaveTextContent('About it');
    // Always the word, never a sign.
    expect(screen.getByTestId('first-close')).toHaveTextContent(/^Close$/);
    // The page beside it stays usable: it is not a locked box.
    expect(first()).not.toHaveAttribute('aria-modal', 'true');
  });

  it('can be called something longer than its heading', async () => {
    render(Host);
    await press('Open second');
    expect(second()).toHaveAccessibleName('Second panel, in full');
  });

  it('takes the focus, and gives it back to the button that opened it', async () => {
    render(Host);
    const button = await press('Open first');
    expect(screen.getByTestId('first-close')).toHaveFocus();
    await fireEvent.click(screen.getByTestId('first-close'));
    expect(first()).not.toBeVisible();
    expect(button).toHaveFocus();

    await press('Open first');
    await fireEvent.keyDown(screen.getByTestId('first-close'), {
      key: 'Escape',
    });
    expect(first()).not.toBeVisible();
    expect(button).toHaveFocus();
  });

  it('gives the focus to its own button when nothing had it', async () => {
    render(Host);
    const button = screen.getByRole('button', { name: 'Open first' });
    await fireEvent.click(button);
    await fireEvent.click(screen.getByTestId('first-close'));
    expect(button).toHaveFocus();
  });

  it('gives the focus to the button the page names, when what opened it went with its menu', async () => {
    render(Host);
    const menu = screen.getByText('Menu');
    await fireEvent.click(menu);
    await press('Open third');
    expect(screen.getByTestId('third-close')).toHaveFocus();
    await fireEvent.click(screen.getByTestId('third-close'));
    expect(menu).toHaveFocus();
  });

  it('leaves the focus alone when the page says nobody pressed for it', async () => {
    render(Host, { openFirst: true });
    expect(first()).toBeVisible();
    expect(document.body).toHaveFocus();
    await fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(first()).not.toBeVisible();
  });

  it('can have buttons of its own beside Close, and a heading to move the focus to', async () => {
    render(Host);
    await fireEvent.click(screen.getByText('Menu'));
    await press('Open third');
    expect(
      within(screen.getByTestId('third'))
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Undo', 'Close']);
    document.getElementById('third-title')!.focus();
    expect(screen.getByRole('heading', { name: 'Third panel' })).toHaveFocus();
  });

  it('leaves the focus where the member has moved it', async () => {
    render(Host);
    await press('Open first');
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    elsewhere.focus();
    await fireEvent.keyDown(elsewhere, { key: 'Escape' });
    expect(first()).not.toBeVisible();
    expect(elsewhere).toHaveFocus();
  });

  it('keeps what is in it when it is shut', async () => {
    render(Host);
    // Nothing is made before it is first wanted.
    expect(screen.queryByLabelText('Tonnes')).toBeNull();
    await press('Open first');
    await fireEvent.input(screen.getByLabelText('Tonnes'), {
      target: { value: '120' },
    });
    await fireEvent.click(screen.getByTestId('first-close'));
    await press('Open first');
    expect(screen.getByLabelText('Tonnes')).toHaveValue('120');
  });

  it('can make what is in it early, for a panel with something to tell the page', () => {
    render(Host, { early: true });
    expect(first()).not.toBeVisible();
    expect(screen.getByLabelText('Tonnes')).toBeInTheDocument();
  });

  it('is the only one open', async () => {
    render(Host);
    await press('Open first');
    await press('Open second');
    expect(first()).not.toBeVisible();
    expect(second()).toBeVisible();
    expect(screen.getByTestId('second-close')).toHaveFocus();
    // And the other way round, whichever comes first on the page.
    await press('Open first');
    expect(second()).not.toBeVisible();
    expect(first()).toBeVisible();
    expect(screen.getByTestId('first-close')).toHaveFocus();
  });

  it('goes back to the page’s button when it was opened from the panel it replaced', async () => {
    render(Host);
    const button = await press('Open first');
    await press('Second from first');
    expect(second()).toBeVisible();
    expect(first()).not.toBeVisible();
    await fireEvent.click(screen.getByTestId('second-close'));
    expect(button).toHaveFocus();
  });

  it('leaves Escape to a box that is being typed in, but not to a tick box', async () => {
    render(Host);
    await press('Open first');
    await fireEvent.keyDown(screen.getByLabelText('Tonnes'), { key: 'Escape' });
    expect(first()).toBeVisible();
    await fireEvent.keyDown(screen.getByLabelText('Tick'), { key: 'Escape' });
    expect(first()).not.toBeVisible();
  });

  it('leaves Escape to a pop-out that is open on top of it', async () => {
    render(Host);
    await press('Open first');
    await press('Open pop-out');
    const popout = screen.getByRole('dialog', { name: 'Pop-out' });
    // The pop-out is drawn over the panel.
    expect(Number(popout.style.zIndex)).toBeGreaterThan(
      Number(first().style.zIndex),
    );
    await fireEvent.keyDown(popout, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Pop-out' })).toBeNull();
    expect(first()).toBeVisible();
    await fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(first()).not.toBeVisible();
  });

  it('leaves Escape alone while any other tool is open on top of it', async () => {
    // One that hears the key later than the panel does.
    render(Host);
    await press('Open first');
    const shut = registerPopout(document.createElement('div'));
    await fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(first()).toBeVisible();
    shut();
    await fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(first()).not.toBeVisible();
  });

  it('has no axe violations', async () => {
    const { container } = render(Host);
    await press('Open first');
    const result = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });
});
