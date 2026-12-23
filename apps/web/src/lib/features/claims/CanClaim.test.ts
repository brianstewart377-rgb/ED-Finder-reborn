// The line itself: what it says, and the box behind it.
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import { claimLine } from './can-claim';
import CanClaim from './CanClaim.svelte';
import { CLAIM_STATES } from './fixtures';

const NOW = Date.parse('2026-12-23T00:00:00Z');
const [NEAR, , , SOL] = CLAIM_STATES;
const show = (state: (typeof CLAIM_STATES)[number], more = {}) =>
  render(CanClaim, {
    line: claimLine(state, NOW),
    name: 'Wregoe ZN-X c28-29',
    now: NOW,
    ...more,
  });
const box = () => document.querySelector('[data-can-claim-more]');

afterEach(cleanup);

describe('the line on a page', () => {
  it('opens where to buy the claim, with the system to copy, and shuts again', async () => {
    const { container } = show(NEAR);
    const line = screen.getByRole('button', { name: 'You can claim it now' });
    expect(line).toHaveAttribute('aria-expanded', 'false');
    expect(box()).toBeNull();
    await fireEvent.click(line);
    expect(line).toHaveAttribute('aria-expanded', 'true');
    expect(line.getAttribute('aria-controls')).toBe(box()!.id);
    expect(box()).toHaveTextContent('Buy the claim at');
    expect(box()).toHaveTextContent('Soundproof Hidden Basement Dungeon');
    expect(box()).toHaveTextContent('4.8 ly away');
    expect(box()).toHaveTextContent('Last seen selling claims on 3 September.');
    expect(
      screen.getByRole('button', { name: 'Copy Wregoe ZN-X c28-28' }),
    ).toBeInTheDocument();
    expect(
      (
        await axe.run(container, {
          rules: { 'color-contrast': { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
    // A press inside it, on Copy say, leaves it open.
    await fireEvent.pointerDown(box()!);
    expect(box()).not.toBeNull();
    await fireEvent.keyDown(line, { key: 'Escape' });
    expect(box()).toBeNull();
    expect(line).toHaveFocus();
    await fireEvent.click(line);
    await fireEvent.pointerDown(document.body);
    expect(box()).toBeNull();
    await fireEvent.click(line);
    await fireEvent.click(line);
    expect(box()).toBeNull();
  });

  it('does not press the card it is on', async () => {
    const pressed: string[] = [];
    document.body.addEventListener('click', () => pressed.push('card'));
    show(NEAR);
    await fireEvent.click(screen.getByRole('button'));
    expect(pressed).toEqual([]);
  });

  it('is only words when there is nothing behind it', () => {
    show(SOL);
    expect(screen.getByText('Somebody lives here')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says nothing while the answer is on its way', () => {
    render(CanClaim, { line: null, name: 'Wregoe ZN-X c28-29' });
    expect(screen.queryByRole('button')).toBeNull();
    expect(
      document.querySelector('[data-can-claim="waiting"]'),
    ).toHaveAttribute('aria-hidden', 'true');
  });
});
