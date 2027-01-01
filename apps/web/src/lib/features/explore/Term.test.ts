import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GLOSSARY } from '$lib/words/glossary';
import Term from './Term.svelte';

const HELP = 'How much your ship carries.';
function show(): HTMLElement {
  render(Term, { label: 'Hold', help: HELP });
  return screen.getByRole('button', { name: 'Hold' });
}
const shown = (): boolean => screen.queryByRole('tooltip') !== null;

// What a browser says, in its order, for one tap of a finger: the finger goes
// down, then the mouse events it makes up for old pages, then the click. The
// word only gets the focus on the first tap.
async function tap(word: HTMLElement): Promise<void> {
  await fireEvent.pointerDown(word);
  await fireEvent.mouseEnter(word);
  word.focus();
  await fireEvent.click(word);
}
async function clickWithMouse(word: HTMLElement): Promise<void> {
  await fireEvent.pointerDown(word);
  word.focus();
  await fireEvent.click(word);
}
describe('a word with its meaning', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('wraps as the line it stands in, and not in the middle as a button does', () => {
    const source = readFileSync(
      resolve('src/lib/features/explore/Term.svelte'),
      'utf8',
    );
    const [, word] = /\n {2}\.term-word \{([^}]+)\}/u.exec(source)!;
    expect(word).toMatch(/text-align: inherit;/u);
  });

  it('shows its meaning to a tap, and hides it at the second', async () => {
    const word = show();
    await tap(word);
    expect(shown()).toBe(true);
    await tap(word);
    expect(shown()).toBe(false);
    await tap(word);
    expect(shown()).toBe(true);
  });

  it('hides it at a tap anywhere else, even where a tap moves no focus', async () => {
    const word = show();
    await tap(word);
    await fireEvent.pointerDown(document.body);
    expect(shown()).toBe(false);
  });

  it('shows it while a mouse is on the word, and keeps it at a click', async () => {
    const word = show();
    await fireEvent.mouseEnter(word);
    expect(shown()).toBe(true);
    await clickWithMouse(word);
    expect(shown()).toBe(true);
    await fireEvent.mouseLeave(word);
    expect(shown()).toBe(true);
    await clickWithMouse(word);
    expect(shown()).toBe(false);
  });

  it('stays while the pointer is on the explanation itself', async () => {
    const word = show();
    await fireEvent.mouseEnter(word);
    const help = screen.getByRole('tooltip');
    await fireEvent.mouseLeave(word, { relatedTarget: help });
    expect(shown()).toBe(true);
    await fireEvent.mouseLeave(help, { relatedTarget: document.body });
    expect(shown()).toBe(false);
  });

  it('shows it to the keyboard, tells a screen reader, and goes at Escape alone', async () => {
    const word = show();
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    word.focus();
    await vi.waitFor(() => expect(shown()).toBe(true));
    expect(word).toHaveAttribute('aria-expanded', 'true');
    expect(word).toHaveAccessibleDescription(HELP);
    await fireEvent.keyDown(word, { key: 'Escape' });
    expect(shown()).toBe(false);
    // The panel the word may be in does not hear that Escape.
    expect(outer).not.toHaveBeenCalled();
    await fireEvent.keyDown(word, { key: 'Escape' });
    expect(outer).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', outer);
  });

  it('goes when the keyboard moves on', async () => {
    const word = show();
    word.focus();
    await vi.waitFor(() => expect(shown()).toBe(true));
    word.blur();
    await vi.waitFor(() => expect(shown()).toBe(false));
  });

  it('is put inside the window’s edges, over every box it is in', async () => {
    const word = show();
    const view = document.documentElement;
    vi.spyOn(view, 'clientWidth', 'get').mockReturnValue(390);
    vi.spyOn(view, 'clientHeight', 'get').mockReturnValue(844);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        return this.getAttribute('role') === 'tooltip'
          ? new DOMRect(0, 0, 280, 90)
          : new DOMRect(340, 800, 40, 20);
      },
    );
    // jsdom has no top layer: check that it is asked for.
    const lifted = vi.fn();
    Object.assign(HTMLElement.prototype, { showPopover: lifted });
    try {
      await fireEvent.mouseEnter(word);
      const help = document.querySelector<HTMLElement>('[role=tooltip]')!;
      expect(lifted).toHaveBeenCalledTimes(1);
      expect(help.style.left).toBe('102px');
      expect(help.style.top).toBe('710px');
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
    }
  });

  it('takes its meaning from the glossary, by the word’s name there', async () => {
    render(Term, { of: 't2' });
    const word = screen.getByRole('button', { name: GLOSSARY.t2.word });
    await tap(word);
    expect(screen.getByRole('tooltip')).toHaveTextContent(GLOSSARY.t2.says);
  });

  it('says what only this place knows after the glossary’s words', async () => {
    render(Term, { of: 'still-to-buy', label: '312 t', help: 'As of 21:40.' });
    await tap(screen.getByRole('button', { name: '312 t' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      `${GLOSSARY['still-to-buy'].says} As of 21:40.`,
    );
  });

  // It is a button, and a label without `for` belongs to the first button or
  // box inside it. The box beside it would then have no name.
  const taken = (source: string): string[] =>
    (source.match(/<label\b.*?<\/label\s*>/gsu) ?? []).filter(
      (label) =>
        !/^<label\b[^<]*\sfor=/u.test(label) &&
        /<(?:Term|input|select|textarea)\b/u.exec(label)?.[0] === '<Term',
    );
  it('is first in no label on the site, which would be its own and not the box’s', () => {
    const root = resolve(process.cwd(), 'src');
    const pages = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.svelte'))
      .map((name) => [name, readFileSync(resolve(root, name), 'utf8')]);
    expect(
      pages.filter(([, source]) => source.includes('<Term')).length,
    ).toBeGreaterThan(30);
    expect(
      pages
        .filter(([, source]) => taken(source).length > 0)
        .map(([name]) => name),
    ).toEqual([]);

    expect(
      taken('<label><Term of="t2" /><select></select></label>'),
    ).toHaveLength(1);
    expect(taken('<label>\n<Term of="t2" /></label\n>')).toHaveLength(1);
    expect(taken('<label for="hold"><Term of="t2" /></label>')).toEqual([]);
    expect(taken('<label><input /> <Term of="t2" /></label>')).toEqual([]);
    expect(
      taken('<label>Hold</label><Term of="t2" /><label>Pad</label>'),
    ).toEqual([]);
  });
});
