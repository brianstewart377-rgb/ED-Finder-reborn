import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NoteEditor,
  noteEditor,
  SAVE_AFTER_MS,
  TRY_AGAIN_MS,
  type Save,
} from './note-editor.svelte';
import { noteInShort, whenInWords } from './note-words';

/** A site that keeps one note, as the real one does. */
function aSite(kept = '') {
  const site = { kept, save: vi.fn<Save>() };
  site.save.mockImplementation(async (text, was) => {
    if (site.kept !== was && site.kept !== text)
      return { saved: false, kept: site.kept, at: null };
    site.kept = text;
    return { saved: true, kept: text, at: '2026-12-22T14:02:00Z' };
  });
  return site;
}
const explain = (error: unknown) => ({
  words: String(error),
  again: error !== 'signed out',
});
const later = (ms = SAVE_AFTER_MS) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('a note while it is being written', () => {
  it('saves once, a moment after the typing stops, with the text it was changed from', async () => {
    const site = aSite('One');
    const note = new NoteEditor('One', site.save, explain);
    note.type('One t');
    await later(SAVE_AFTER_MS / 2);
    note.type('One two');
    await later(SAVE_AFTER_MS - 1);
    expect(site.save).not.toHaveBeenCalled();
    await later(1);
    expect(site.save.mock.calls).toEqual([['One two', 'One']]);
    expect(note.unsaved).toBe(false);
    expect(note.savedAt).toBe('2026-12-22T14:02:00Z');
    note.type('Three');
    await later();
    expect(site.save.mock.lastCall).toEqual(['Three', 'One two']);
  });

  it('keeps what is typed while a save is on its way, and saves that next', async () => {
    const site = aSite();
    const note = new NoteEditor('', site.save, explain);
    let answer = () => {};
    site.save.mockImplementationOnce(
      (text) =>
        new Promise((resolve) => {
          site.kept = text;
          answer = () => resolve({ saved: true, kept: text, at: null });
        }),
    );
    note.type('One');
    await later();
    note.type('One two');
    // The list is read again meanwhile, with the first part already in it.
    note.heard('One');
    expect(note.other).toBeNull();
    answer();
    await later();
    expect([note.text, note.other, site.kept]).toEqual([
      'One two',
      null,
      'One two',
    ]);
  });

  it('takes over what was written elsewhere when nothing here is unsaved', () => {
    const note = new NoteEditor('One', aSite('One').save, explain);
    note.heard('Longer, from the phone');
    expect([note.text, note.other]).toEqual(['Longer, from the phone', null]);
  });

  describe('changed somewhere else in the meantime', () => {
    async function clash(theirs = 'From the phone') {
      const site = aSite(theirs);
      const note = new NoteEditor('One', site.save, explain);
      note.type('From the PC');
      await later();
      return { site, note };
    }

    it('writes nothing, keeps both texts and stops saving until one is chosen', async () => {
      const { site, note } = await clash();
      expect(site.kept).toBe('From the phone');
      expect([note.text, note.other]).toEqual([
        'From the PC',
        'From the phone',
      ]);
      expect(note.wouldBeLost).toBe(true);
      note.type('From the PC, more');
      await later(TRY_AGAIN_MS);
      await note.save();
      expect(site.save).toHaveBeenCalledTimes(1);
      expect(note.text).toBe('From the PC, more');
    });

    it('sees it as soon as the list is read again, without a save', () => {
      const site = aSite('From the phone');
      const note = new NoteEditor('One', site.save, explain);
      note.type('From the PC');
      note.heard('From the phone');
      expect(note.other).toBe('From the phone');
    });

    it.each([
      ['keepBoth', 'From the phone\n\nFrom the PC'],
      ['keepMine', 'From the PC'],
      ['keepOther', 'From the phone'],
    ] as const)('%s', async (choice, kept) => {
      const { site, note } = await clash();
      await note[choice]();
      expect([note.text, note.other, site.kept]).toEqual([kept, null, kept]);
    });

    it('asks again when it has changed once more by the time one is chosen', async () => {
      const { site, note } = await clash();
      site.kept = 'From the laptop';
      await note.keepMine();
      expect([note.text, note.other, site.kept]).toEqual([
        'From the PC',
        'From the laptop',
        'From the laptop',
      ]);
    });

    it('counts a note removed elsewhere as a change', async () => {
      const { note } = await clash('');
      expect(note.other).toBe('');
    });

    it('is no clash when both wrote the same', async () => {
      const { note } = await clash('From the PC');
      expect([note.other, note.unsaved]).toEqual([null, false]);
    });
  });

  it('keeps the text when the site does not answer, says so, and tries again by itself', async () => {
    const site = aSite();
    site.save.mockRejectedValueOnce('no answer');
    const note = new NoteEditor('', site.save, explain);
    note.type('One');
    await later();
    expect([note.text, note.trouble, note.wouldBeLost]).toEqual([
      'One',
      'no answer',
      true,
    ]);
    await later(TRY_AGAIN_MS);
    expect([site.kept, note.trouble, note.unsaved]).toEqual([
      'One',
      null,
      false,
    ]);
  });

  it('does not keep trying when that cannot help', async () => {
    const site = aSite();
    site.save.mockRejectedValue('signed out');
    const note = new NoteEditor('', site.save, explain);
    note.type('One');
    await later();
    await later(10 * TRY_AGAIN_MS);
    expect(site.save).toHaveBeenCalledTimes(1);
    expect(note.text).toBe('One');
  });

  it('sends no half of an emoji', async () => {
    const site = aSite();
    const note = new NoteEditor('', site.save, explain);
    note.type('Good \u{1F680} \uD83D');
    await later();
    expect(site.kept).toBe('Good \u{1F680} \uFFFD');
    expect(note.unsaved).toBe(false);
  });

  it('is still there on coming back, until it is saved, and only for the same member and system', async () => {
    const site = aSite();
    site.save.mockRejectedValue('signed out');
    const note = noteEditor('me:1', '', site.save, explain);
    note.type('Not saved');
    await note.save();
    expect(noteEditor('me:1', '', site.save, explain).text).toBe('Not saved');
    expect(noteEditor('them:1', '', site.save, explain).text).toBe('');
    expect(noteEditor('me:2', '', site.save, explain).text).toBe('');
    note.type('');
    expect(noteEditor('me:1', 'New', site.save, explain).text).toBe('New');
  });
});

describe('the words about a note', () => {
  it('gives the start of it on one line', () => {
    expect(noteInShort('Moons:\n\n  A 1  \nA 2')).toBe('Moons: · A 1 · A 2');
    expect(noteInShort('\u{1F680}'.repeat(300), 10)).toBe(
      `${'\u{1F680}'.repeat(10)}…`,
    );
  });

  it('gives a time today and a day before', () => {
    const now = new Date(2026, 11, 22, 20, 0);
    const at = (...when: [number, number, number, number, number]) =>
      whenInWords(new Date(...when).toISOString(), now);
    expect(at(2026, 11, 22, 14, 2)).toBe('14:02');
    expect(at(2026, 11, 3, 14, 2)).toBe('3 Dec 2026');
  });
});
