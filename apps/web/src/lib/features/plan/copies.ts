// Named copies of a system's plan, so a member can keep versions ("v3",
// "v4") while the plan itself stays as it is. They are kept in this browser
// only, in one collection for every system. A copy holds what an exported
// plan file holds and is checked the same way when it is read.
import type { PlanCopiesCollection } from '$lib/persistence/storage';
import { planCopies } from '$lib/persistence/stores';
import {
  exportPlan,
  importPlan,
  isProtectedPrimary,
  replacePlan,
  type PlannerModel,
} from './model';

/** The most copies kept for one system. */
export const MAX_COPIES = 20;
export const MAX_COPY_NAME = 64;

export interface PlanCopy {
  id: string;
  name: string;
  /** When it was saved, as an ISO time. */
  saved_at: string;
  plan: PlannerModel;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readCopy(
  id: string,
  value: Record<string, unknown>,
  systemId: string,
): PlanCopy | null {
  const { name, saved_at } = value;
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > MAX_COPY_NAME ||
    typeof saved_at !== 'string' ||
    Number.isNaN(Date.parse(saved_at))
  )
    return null;
  try {
    const plan = importPlan(JSON.stringify(value.plan), systemId);
    return { id, name, saved_at, plan };
  } catch {
    return null;
  }
}

/**
 * This system's copies, the newest first, and how many more there are that
 * cannot be read. Those are left out, and left as they are in the browser. A
 * copy too damaged to say which system it is for is counted for every system.
 */
export function readCopies(
  collection: PlanCopiesCollection,
  systemId: string,
): { copies: PlanCopy[]; unreadable: number } {
  const copies: PlanCopy[] = [];
  let unreadable = 0;
  for (const [id, value] of Object.entries(collection.state.copies)) {
    if (!isRecord(value) || typeof value.system_id64 !== 'string') {
      unreadable++;
      continue;
    }
    if (value.system_id64 !== systemId) continue;
    const copy = readCopy(id, value, systemId);
    if (copy) copies.push(copy);
    else unreadable++;
  }
  copies.sort((a, b) => Date.parse(b.saved_at) - Date.parse(a.saved_at));
  return { copies, unreadable };
}

/** The first of "Copy 1", "Copy 2"… that no copy is called. */
export function suggestedName(copies: readonly PlanCopy[]): string {
  let number = 1;
  while (nameTaken(`Copy ${number}`, copies)) number++;
  return `Copy ${number}`;
}

function nameTaken(name: string, copies: readonly PlanCopy[]): boolean {
  const wanted = name.toLowerCase();
  return copies.some((copy) => copy.name.toLowerCase() === wanted);
}

/** Why a copy cannot have this name, in plain words, or '' when it can. */
export function nameProblem(name: string, others: readonly PlanCopy[]): string {
  const wanted = name.trim();
  if (!wanted) return 'Give the copy a name.';
  if (wanted.length > MAX_COPY_NAME)
    return `Use a name of at most ${MAX_COPY_NAME} characters.`;
  if (nameTaken(wanted, others))
    return `There is already a copy called “${wanted}”. Choose another name.`;
  return '';
}

export const FULL = `This system has ${MAX_COPIES} copies, the most that are kept. Delete one you no longer need first.`;

/** Writes the collection, and says why not when the browser cannot. The page
 * then goes on showing what the browser really holds. */
function write(next: PlanCopiesCollection): string {
  if (planCopies.set(next)) return '';
  const { diagnostic } = planCopies.read();
  planCopies.hydrate();
  return diagnostic?.problem === 'unsupported-version'
    ? 'The copies in this browser were saved by a newer version of ED-Finder. Reload the page and try again.'
    : 'This browser could not save that: its storage may be full. The copies are as they were. Export plan (draft), in the More menu, makes a file instead.';
}

/** The collection as the browser holds it now, which another tab may have
 * changed a moment ago. */
function stored(): PlanCopiesCollection {
  return planCopies.read().value;
}

function withState(
  collection: PlanCopiesCollection,
  state: Partial<PlanCopiesCollection['state']>,
): PlanCopiesCollection {
  return { ...collection, state: { ...collection.state, ...state } };
}

/** Keeps the plan as it is now under a name. Says why not, or ''. */
export function saveCopy(
  name: string,
  plan: PlannerModel,
  now = new Date().toISOString(),
): string {
  const collection = stored();
  const { copies } = readCopies(collection, plan.system_id64);
  if (copies.length >= MAX_COPIES) return FULL;
  const problem = nameProblem(name, copies);
  if (problem) return problem;
  return write(
    withState(collection, {
      copies: {
        ...collection.state.copies,
        [crypto.randomUUID()]: {
          system_id64: plan.system_id64,
          name: name.trim(),
          saved_at: now,
          // A copy of its own: nothing done to the plan later reaches it.
          plan: JSON.parse(exportPlan(plan)) as unknown,
        },
      },
    }),
  );
}

/** Gives a copy another name. Says why not, or ''. */
export function renameCopy(systemId: string, id: string, name: string): string {
  const collection = stored();
  const { copies } = readCopies(collection, systemId);
  const record = collection.state.copies[id];
  if (!isRecord(record)) return 'This copy is no longer in this browser.';
  const problem = nameProblem(
    name,
    copies.filter((copy) => copy.id !== id),
  );
  if (problem) return problem;
  return write(
    withState(collection, {
      copies: {
        ...collection.state.copies,
        [id]: { ...record, name: name.trim() },
      },
    }),
  );
}

/** Deletes a copy. Says why not, or ''. */
export function deleteCopy(id: string): string {
  const collection = stored();
  return write(
    withState(collection, {
      copies: Object.fromEntries(
        Object.entries(collection.state.copies).filter(([key]) => key !== id),
      ),
      opened: Object.fromEntries(
        Object.entries(collection.state.opened).filter(
          ([, copyId]) => copyId !== id,
        ),
      ),
    }),
  );
}

/** Which copy a system's plan was last opened from, or null for none. */
export function openedNow(systemId: string): string | null {
  return stored().state.opened[systemId] ?? null;
}

/** Keeps which copy a system's plan was last opened from (null for none). */
export function keepOpened(systemId: string, id: string | null): void {
  const collection = stored();
  const { [systemId]: _, ...others } = collection.state.opened;
  void _;
  write(
    withState(collection, {
      opened: id === null ? others : { ...others, [systemId]: id },
    }),
  );
}

/**
 * The plan that opening a copy gives. A finished Primary Port stays finished:
 * a copy made before the port was built has the same port, and gets it as it
 * is now. A copy with another Primary Port cannot be opened then, and this
 * throws, saying so.
 */
export function planToOpen(
  current: PlannerModel,
  copy: PlanCopy,
): PlannerModel {
  const primary = current.sites[0];
  const [first, ...rest] = copy.plan.sites;
  const plan =
    primary &&
    first?.site_id === primary.site_id &&
    isProtectedPrimary(current, primary.site_id)
      ? { ...copy.plan, sites: [{ ...first, status: primary.status }, ...rest] }
      : copy.plan;
  try {
    return replacePlan(current, plan);
  } catch {
    throw new Error(
      `“${copy.name}” cannot be opened: this system's Primary Port is finished, and the copy has a different one.`,
    );
  }
}
