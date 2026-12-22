// One note while it is being written: it saves by itself a moment after the
// typing stops, and never over something that was written elsewhere.
//
// Each save says what text it was changed from. When the site has another by
// then (a second tab, the phone), nothing is written: both texts are kept here
// and the member is asked which to keep. A note that is not saved yet outlives
// the page it was typed on, so that it is still there on coming back to it.

export interface Saved {
  saved: boolean;
  /** The text the site has now. */
  kept: string;
  at: string | null;
}
export type Save = (text: string, was: string) => Promise<Saved>;
export type Trouble = (error: unknown) => { words: string; again: boolean };

/** How long after the last key it saves, and tries again after a failure. */
export const SAVE_AFTER_MS = 1_200;
export const TRY_AGAIN_MS = 15_000;

/** Half an emoji, where the length ran out in the middle of one, cannot be
 *  sent. */
const whole = (text: string): string =>
  text.replace(/\p{Surrogate}/gu, '\uFFFD');

export class NoteEditor {
  text = $state('');
  /** What the site has, as far as this page knows: `text` was changed from it. */
  kept = $state('');
  saving = $state(false);
  /** When the kept text was saved, if it was from here. */
  savedAt = $state<string | null>(null);
  trouble = $state<string | null>(null);
  /** The text kept somewhere else while this one was being changed. */
  other = $state<string | null>(null);

  #save: Save;
  #explain: Trouble;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(kept: string, save: Save, explain: Trouble) {
    this.text = this.kept = kept;
    this.#save = save;
    this.#explain = explain;
  }

  get unsaved(): boolean {
    return this.text !== this.kept;
  }

  /** Closing the page now would lose something. */
  get wouldBeLost(): boolean {
    return this.unsaved && (this.other !== null || this.trouble !== null);
  }

  type(text: string): void {
    this.text = text;
    this.#later(SAVE_AFTER_MS);
  }

  /** What the site has was read again. */
  heard(kept: string): void {
    // Its own save is on the way: that answer settles it.
    if (this.saving) return;
    if (kept === this.kept) {
      if (this.other === null) return;
      // The other text is gone again.
      this.other = null;
      this.#later(SAVE_AFTER_MS);
    } else if (!this.unsaved || kept === this.text) {
      this.#agree(kept);
    } else {
      this.other = kept;
      clearTimeout(this.#timer);
    }
  }

  /** Save now what is not saved yet. */
  async save(): Promise<void> {
    clearTimeout(this.#timer);
    if (this.saving || this.other !== null || !this.unsaved) return;
    const typed = this.text;
    this.saving = true;
    this.trouble = null;
    let again: number | null = null;
    try {
      const { saved, kept, at } = await this.#save(whole(typed), this.kept);
      if (!saved) {
        // It may be the same text after all, or have been emptied.
        if (this.text === kept) this.#agree(kept);
        else this.other = kept;
      } else {
        this.kept = kept;
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- only read
        this.savedAt = at ?? new Date().toISOString();
        if (this.text === typed) this.text = kept;
        else again = SAVE_AFTER_MS;
      }
    } catch (error) {
      const { words, again: worthIt } = this.#explain(error);
      this.trouble = words;
      if (worthIt) again = TRY_AGAIN_MS;
    } finally {
      this.saving = false;
      if (again !== null) this.#later(again);
    }
  }

  /** The answers to "this note was changed somewhere else". */
  keepMine(): Promise<void> {
    return this.#over(this.text);
  }
  keepBoth(): Promise<void> {
    return this.#over(this.both);
  }
  keepOther(): void {
    if (this.other !== null) this.#agree(this.other);
  }
  /** Both texts, the other one first. */
  get both(): string {
    return [this.other, this.text].filter(Boolean).join('\n\n');
  }

  #over(text: string): Promise<void> {
    if (this.other === null) return Promise.resolve();
    // Seen by the member now, so this is what it is changed from.
    this.kept = this.other;
    this.other = null;
    this.text = text;
    return this.save();
  }

  #agree(kept: string): void {
    clearTimeout(this.#timer);
    this.text = this.kept = kept;
    this.other = this.trouble = this.savedAt = null;
  }

  #later(ms: number): void {
    clearTimeout(this.#timer);
    if (this.other !== null) return;
    this.#timer = setTimeout(() => void this.save(), ms);
  }
}

/** Notes that are not saved yet, by whose they are and the system. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- looked up as a page opens, never drawn from
const unsaved = new Map<string, NoteEditor>();

/** The editor for a note: the one with text that is not saved yet, if its page
 *  was left with one. It is still to be told what the site has now. */
export function noteEditor(
  key: string,
  kept: string,
  save: Save,
  explain: Trouble,
): NoteEditor {
  const before = unsaved.get(key);
  if (before && (before.unsaved || before.saving)) return before;
  const editor = new NoteEditor(kept, save, explain);
  unsaved.set(key, editor);
  return editor;
}
