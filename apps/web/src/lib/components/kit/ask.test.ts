import { fireEvent, screen } from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ask } from './ask';

const question = {
  title: 'Delete the trip “Round Carina”?',
  words: 'Its stops and notes go with it.',
  yes: 'Delete it',
  danger: true,
};
const key = (name: string) => screen.getByRole('button', { name });

// jsdom has no dialogs that stand over the page: these do what the box needs.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});
beforeEach(() => {
  document.body.innerHTML =
    '<main id="main-content"><h1>Page</h1><button>Delete</button></main>';
  key('Delete').focus();
});
afterEach(() => void (document.body.innerHTML = ''));

describe('a question of our own', () => {
  it('is answered by a key that says what it does, and is then gone', async () => {
    const answer = ask(question);
    const box = await screen.findByRole('dialog', { name: question.title });
    expect(box).toHaveAccessibleDescription(question.words);
    expect((await axe.run(box)).violations).toEqual([]);
    await fireEvent.click(key('Delete it'));
    expect(await answer).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(key('Delete')).toHaveFocus();
  });

  it('starts on the way back, which Escape and a press beside it are too', async () => {
    let answer = ask(question);
    const box = await screen.findByRole('dialog');
    expect(key('Keep it')).toHaveFocus();
    await fireEvent.click(key('Keep it'));
    expect(await answer).toBe(false);
    expect(box).not.toBeInTheDocument();

    answer = ask({ ...question, no: 'Not now' });
    await fireEvent.keyDown(await screen.findByText('Not now'), {
      key: 'Escape',
    });
    expect(await answer).toBe(false);

    answer = ask(question);
    await fireEvent.click(await screen.findByRole('dialog'));
    expect(await answer).toBe(false);
    // A press on its words is no answer.
    answer = ask(question);
    await fireEvent.click(await screen.findByText(question.title));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await fireEvent.click(key('Delete it'));
    expect(await answer).toBe(true);
  });

  it('lets no key of the page be heard while it asks', async () => {
    const heard: string[] = [];
    const listen = (event: KeyboardEvent) => void heard.push(event.key);
    window.addEventListener('keydown', listen);
    const answer = ask(question);
    const back = await screen.findByText('Keep it');
    await fireEvent.keyDown(back, { key: 'z', ctrlKey: true });
    await fireEvent.keyDown(back, { key: 'Escape' });
    expect(await answer).toBe(false);
    expect(heard).toEqual([]);
    window.removeEventListener('keydown', listen);
  });
});
