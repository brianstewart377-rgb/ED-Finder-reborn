// Undo and redo for Plan: the plan as it was before each change, kept in
// memory while the page is open (never in the browser's storage), and the
// plain words that say what a change was ("Kilo Echo removed").
import { isKeepMark, markedBody } from './kept-free';
import { layoutWords } from './layouts';
import type { PlannerModel, PlannerSite } from './model';
import { STATUS_LABELS } from './site-card';

/** How many changes can be undone. */
export const HISTORY_LIMIT = 50;

export interface HistoryEntry {
  /** The plan to go back to. */
  model: PlannerModel;
  /** What the change was, when it is known: "Kilo Echo removed". */
  label: string | null;
  /** The build whose name this change typed, so the next letter typed joins
   * this step instead of making one of its own. */
  renamed?: string;
  /** Which step each real site (by its market number) goes back to being,
   * when the change linked a site to a step or took a link off. */
  links?: { marketId: number; stepId: string | null }[];
  /** Which named copy the plan goes back to having been opened from (null for
   * none), when the change was opening a copy. */
  openedCopy?: string | null;
}

/** Adds a step, keeping only the newest `limit`. */
export function pushHistory(
  stack: readonly HistoryEntry[],
  entry: HistoryEntry,
  limit = HISTORY_LIMIT,
): HistoryEntry[] {
  return [...stack, entry].slice(-limit);
}

/** The plan's builds and slot counts as one string, to tell two plans apart. */
export function planKey(model: PlannerModel): string {
  return JSON.stringify({ sites: model.sites, slots: model.slots });
}

const SITE_FIELDS = [
  'facility_id',
  'body_ref',
  'slot_kind',
  'status',
  'name',
  'layout',
] as const satisfies readonly (keyof PlannerSite)[];

/** The one build whose name is all that changed, if that is the change. */
export function renamedSite(
  before: PlannerModel,
  after: PlannerModel,
): string | null {
  if (
    before.sites.length !== after.sites.length ||
    JSON.stringify(before.slots) !== JSON.stringify(after.slots)
  )
    return null;
  let renamed: string | null = null;
  for (const [at, site] of after.sites.entries()) {
    const old = before.sites[at];
    if (old.site_id !== site.site_id) return null;
    const fields = SITE_FIELDS.filter((field) => old[field] !== site[field]);
    if (!fields.length) continue;
    if (renamed !== null || fields.some((field) => field !== 'name'))
      return null;
    renamed = site.site_id;
  }
  return renamed;
}

/** The names a change is said in. */
export interface ChangeWords {
  /** A build's name, or its facility's when it has none. */
  site: (site: PlannerSite) => string;
  /** A facility's name. */
  facility: (id: string) => string;
  /** Where a build is: the body's short name, or "Unplaced". */
  body: (ref: string | null) => string;
}

function builds(count: number): string {
  return `${count} ${count === 1 ? 'build' : 'builds'}`;
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, at) => id === b[at]);
}

/**
 * What changed from one plan to the next, in a few plain words, or null
 * when it is too much to say in a few words (a whole plan replaced, say).
 */
export function describeChange(
  before: PlannerModel,
  after: PlannerModel,
  words: ChangeWords,
): string | null {
  const was = new Map(before.sites.map((site) => [site.site_id, site]));
  const now = new Map(after.sites.map((site) => [site.site_id, site]));
  const added = after.sites.filter((site) => !was.has(site.site_id));
  const removed = before.sites.filter((site) => !now.has(site.site_id));
  const slots = [
    ...new Set([...Object.keys(before.slots), ...Object.keys(after.slots)]),
  ].flatMap((ref) =>
    (['orbital', 'surface'] as const).flatMap((kind) => {
      const old = before.slots[ref]?.[`${kind}_slots`] ?? null;
      const value = after.slots[ref]?.[`${kind}_slots`] ?? null;
      return old === value ? [] : [{ ref, kind, value }];
    }),
  );
  const edited = after.sites.flatMap((site) => {
    const old = was.get(site.site_id);
    if (!old) return [];
    const fields = SITE_FIELDS.filter((field) => old[field] !== site[field]);
    return fields.length ? [{ old, site, fields }] : [];
  });
  const sitesChanged = added.length + removed.length + edited.length > 0;

  if (slots.length && sitesChanged) return null;
  if (slots.length) {
    const marked = slots.filter(({ ref }) => isKeepMark(ref));
    if (marked.length === slots.length) {
      const [{ ref }] = marked;
      return marked.every((one) => one.ref === ref)
        ? `Slots to leave empty changed on ${words.body(markedBody(ref))}`
        : 'Slots to leave empty changed';
    }
    if (slots.length > 1) return 'Slot counts changed';
    const [{ ref, kind, value }] = slots;
    return `${kind === 'orbital' ? 'Orbital' : 'Surface'} slots on ${words.body(ref)} set to ${value ?? 'unknown'}`;
  }
  if (added.length || removed.length) {
    if (edited.length) return null;
    if (!after.sites.length) return 'Every build removed';
    if (!removed.length)
      return added.length === 1
        ? `${words.site(added[0])} added`
        : `${builds(added.length)} added`;
    if (!added.length)
      return removed.length === 1
        ? `${words.site(removed[0])} removed`
        : `${builds(removed.length)} removed`;
    return `${builds(added.length)} added and ${removed.length} removed`;
  }
  if (edited.length > 1) return `${builds(edited.length)} changed`;
  if (edited.length === 1) {
    const [{ old, site, fields }] = edited;
    const only = (...names: string[]) =>
      fields.every((field) => names.includes(field));
    if (only('name'))
      return `${words.site(old)} renamed to ${words.site(site)}`;
    if (only('status'))
      return `${words.site(site)} marked as ${STATUS_LABELS[site.status].toLowerCase()}`;
    if (only('body_ref', 'slot_kind') && fields.includes('body_ref'))
      return `${words.site(site)} moved to ${words.body(site.body_ref)}`;
    // A layout goes with its facility (model.ts updateSite).
    if (
      only('facility_id', 'slot_kind', 'layout') &&
      fields.includes('facility_id')
    )
      return `${words.site(old)} changed to ${words.facility(site.facility_id)}`;
    if (only('layout'))
      return site.layout
        ? `${words.site(site)} layout set to ${layoutWords(site.layout)}`
        : `${words.site(site)} layout cleared`;
    return `${words.site(site)} changed`;
  }
  // Only the order changed. One build moved when taking it out of both
  // orders leaves the rest in the same order; two neighbours swapped are
  // both such a build.
  const order = (sites: PlannerSite[], without: string) =>
    sites.flatMap((site) => (site.site_id === without ? [] : [site.site_id]));
  const moved = before.sites.filter((site) =>
    sameOrder(
      order(before.sites, site.site_id),
      order(after.sites, site.site_id),
    ),
  );
  if (moved.length === 1)
    return `${words.site(moved[0])} moved in the build order`;
  if (moved.length === 2)
    return `${words.site(moved[0])} and ${words.site(moved[1])} swapped in the build order`;
  return sameOrder(
    before.sites.map((site) => site.site_id),
    after.sites.map((site) => site.site_id),
  )
    ? null
    : 'Build order changed';
}

/** Which key press is an undo or a redo: Ctrl+Z or ⌘Z undoes; Ctrl+Shift+Z,
 * Ctrl+Y or ⌘⇧Z redoes. */
export function historyShortcut(event: KeyboardEvent): 'undo' | 'redo' | null {
  if (event.altKey || !(event.ctrlKey || event.metaKey)) return null;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && event.ctrlKey && !event.metaKey && !event.shiftKey)
    return 'redo';
  return null;
}

const NOT_TYPED = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/** Focus is where something is typed or chosen, which has its own undo. */
export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('textarea, select')) return true;
  const editable = target.closest('[contenteditable]');
  if (editable && editable.getAttribute('contenteditable') !== 'false')
    return true;
  return (
    target instanceof HTMLInputElement && !NOT_TYPED.has(target.type || 'text')
  );
}
