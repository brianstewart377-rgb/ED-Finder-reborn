// The plans that belong to nobody in particular in this browser (made while
// signed out, or before plans were kept on accounts), and moving them to the
// account of the member who says they are theirs.
//
// They are moved, not copied: left where they are, the next member to sign in
// here would be offered them too.
import type { PlanContent } from '$lib/api/client';
import type { Id64 } from '$lib/domain/id64';
import type { ColonyProjectRecord, PlanNotice } from '$lib/persistence/storage';
import type { PlanStores } from '$lib/persistence/stores';
import { findPlannerProject } from '../model';
import {
  copyOf,
  freeName,
  isEmpty,
  keep,
  keepAsCopy,
  planMark,
  planOf,
  putPlan,
  rawCopy,
  refKey,
  withCopies,
} from './plan-content';

export interface Loose {
  /** One entry for each plan, copy and star, to tell them apart by. */
  keys: string[];
  /** The systems there is a plan for, by name. */
  plans: { system: Id64; name: string; builds: number }[];
  /** How many more there are only slot counts for. */
  counted: number;
  copies: number;
  stars: number;
}

/** Every plan that is not put away, with what is in it: the one the page
 * shows for a system first. */
function plansIn(
  stores: PlanStores,
): { record: ColonyProjectRecord; plan: PlanContent }[] {
  const { projects } = stores.projects.latest().state;
  const links = stores.links.latest();
  const all = Object.values(projects).filter((one) => !one.archived_at);
  const shown = new Set(
    all.map((one) => findPlannerProject(projects, one.system_id64)),
  );
  return [
    ...all.filter((one) => shown.has(one)),
    ...all.filter((one) => !shown.has(one)),
  ].flatMap((record) => {
    const plan = planOf(record, links);
    return plan && !isEmpty(plan) ? [{ record, plan }] : [];
  });
}

export const nameOf = (system: string, plan: PlanContent): string =>
  plan.system_name || `System ${system}`;

/** What there is of nobody's in this browser, but for what was `left`. */
export function looseIn(stores: PlanStores, left: readonly string[]): Loose {
  const skip = new Set(left);
  const loose: Loose = { keys: [], plans: [], counted: 0, copies: 0, stars: 0 };
  const add = (key: string): boolean => {
    if (skip.has(key) || loose.keys.includes(key)) return false;
    loose.keys.push(key);
    return true;
  };
  for (const { record, plan } of plansIn(stores)) {
    const system = record.system_id64;
    const fresh = add(refKey({ system, copy: null }));
    if (fresh && !plan.sites.length) loose.counted += 1;
    if (fresh && plan.sites.length)
      loose.plans.push({
        system,
        name: nameOf(system, plan),
        builds: plan.sites.length,
      });
  }
  for (const [copy, raw] of Object.entries(
    stores.copies.latest().state.copies,
  )) {
    const found = copyOf(raw);
    if (found && add(refKey({ system: found.system, copy }))) loose.copies += 1;
  }
  for (const id of stores.favourites.latest().systems)
    if (add(`star/${id}`)) loose.stars += 1;
  return loose;
}

export type Brought = Omit<
  Extract<PlanNotice, { kind: 'brought' }>,
  'id' | 'at' | 'kind'
>;

/** What only this browser can have of a plan: items of the site before this
 * one, which the page still lists. */
const olderItems = (record: ColonyProjectRecord | undefined) =>
  record?.build_plan_placements.filter((one) => one.schema !== 'cpe_site_v1') ??
  [];

/** Whether a member's own place holds anything the account does not keep. */
export const holdsMore = (stores: PlanStores): boolean =>
  Object.values(stores.projects.latest().state.projects).some(
    (record) => olderItems(record).length > 0,
  ) ||
  Object.values(stores.copies.latest().state.copies).some(
    (raw) => copyOf(raw) === null,
  );

/**
 * Moves what is loose in this browser to a member's own place in it, from
 * where it goes to their account. Where the member has another plan for a
 * system already, that one stays and this browser's becomes a named copy of
 * it. Null, and nothing moved, when the browser cannot keep it: what had gone
 * over by then is taken back, so that a plan the member goes on changing here
 * does not meet an older one of itself later.
 */
export function bringOver(
  from: PlanStores,
  to: PlanStores,
  now = new Date().toISOString(),
): Brought | null {
  const projects = to.projects.latest();
  const copies = to.copies.latest();
  const links = to.links.latest();
  const favourites = to.favourites.latest();
  const brought = move(from, to, now);
  if (!brought) {
    // Less than is there now, so there is room for it.
    to.projects.set(projects);
    to.copies.set(copies);
    to.links.set(links);
    to.favourites.set(favourites);
  }
  return brought;
}

function move(from: PlanStores, to: PlanStores, now: string): Brought | null {
  const brought: Brought = { plans: 0, copies: 0, stars: 0, both: [] };
  const plans = plansIn(from);

  for (const { record, plan } of plans) {
    const system = record.system_id64;
    const changedAt =
      typeof record.updated_at === 'string' ? record.updated_at : now;
    const own = findPlannerProject(to.projects.latest().state.projects, system);
    const theirs = own ? planOf(own, to.links.latest()) : null;
    if (theirs && planMark(theirs) === planMark(plan)) {
      // The very same plan is there.
    } else if (theirs && theirs.sites.length) {
      const copy = keepAsCopy(
        to,
        system,
        plan,
        'From this browser',
        changedAt,
        now,
      );
      if (copy === null) return null;
      brought.both.push({ name: nameOf(system, plan), copy });
    } else {
      // Slot counts alone are kept too, as a copy without builds.
      if (
        theirs &&
        !isEmpty(theirs) &&
        keepAsCopy(to, system, theirs, 'Slot counts only', now, now) === null
      )
        return null;
      if (!putPlan(to, system, plan, changedAt)) return null;
    }
    if (plan.sites.length) brought.plans += 1;
    if (!addOlderItems(to, record)) return null;
  }

  const copies = Object.entries(from.copies.latest().state.copies).flatMap(
    ([id, raw]) => {
      const found = copyOf(raw);
      return found ? [{ id, ...found }] : [];
    },
  );
  if (copies.length) {
    const collection = to.copies.latest();
    const all = { ...collection.state.copies };
    for (const { id, system, plan } of copies) {
      brought.copies += 1;
      if (id in all) continue;
      const label = plan.kept_as!;
      all[id] = rawCopy(system, {
        ...plan,
        kept_as: { ...label, name: freeName(all, system, label.name) },
      });
    }
    if (!keep(to.copies, withCopies(collection, all))) return null;
  }

  const stars = from.favourites.latest().systems;
  if (stars.length) {
    const favourites = to.favourites.latest();
    brought.stars = stars.length;
    const systems = [...new Set([...favourites.systems, ...stars])];
    if (!keep(to.favourites, { ...favourites, systems })) return null;
  }

  // All of it is in the member's place: now it goes from here.
  const moved = new Set(plans.map(({ record }) => record.id));
  const steps = new Set(
    plans.flatMap(({ plan }) => plan.sites.map((site) => site.site_id)),
  );
  const projects = from.projects.latest();
  from.projects.set({
    ...projects,
    state: {
      ...projects.state,
      projects: Object.fromEntries(
        Object.entries(projects.state.projects).filter(
          ([, record]) => !moved.has(record.id),
        ),
      ),
    },
  });
  const loose = from.copies.latest();
  const ids = new Set(copies.map(({ id }) => id));
  from.copies.set({
    ...loose,
    state: {
      ...loose.state,
      copies: Object.fromEntries(
        Object.entries(loose.state.copies).filter(([id]) => !ids.has(id)),
      ),
      opened: {},
    },
  });
  from.links.set(
    Object.fromEntries(
      Object.entries(from.links.latest()).filter(
        ([, step]) => !steps.has(step),
      ),
    ),
  );
  from.favourites.set({ systems: [], only: from.favourites.latest().only });
  return brought;
}

function addOlderItems(to: PlanStores, from: ColonyProjectRecord): boolean {
  const items = olderItems(from);
  if (!items.length) return true;
  const collection = to.projects.latest();
  const own = findPlannerProject(collection.state.projects, from.system_id64);
  if (!own) return true;
  const there = new Set(olderItems(own).map((one) => JSON.stringify(one)));
  const missing = items.filter((one) => !there.has(JSON.stringify(one)));
  if (!missing.length) return true;
  return keep(to.projects, {
    ...collection,
    state: {
      ...collection.state,
      projects: {
        ...collection.state.projects,
        [own.id]: {
          ...own,
          build_plan_placements: [...missing, ...own.build_plan_placements],
        },
      },
    },
  });
}
