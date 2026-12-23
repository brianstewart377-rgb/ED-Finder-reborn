// What of a plan belongs to the member's account, read from and written to
// the browser's own copy.
//
// It is the plan itself: its builds in order, the slot counts entered, and
// which real construction site each step is; for a named copy also its name.
// What stays the browser's own is how the page looks (view, tiling, charts,
// "Favourites only"), and the "older plan items" of the site before this one,
// which only the browser they were made in has ever had.
import { LANGUAGE } from '$lib/words/figures';
import type { PlanBuild, PlanContent, PlanRef } from '$lib/api/client';
import { parseId64, type Id64 } from '$lib/domain/id64';
import type {
  ColonyProjectRecord,
  JsonRecord,
  PersistedStore,
  PlanCopiesCollection,
} from '$lib/persistence/storage';
import type { PlanStores } from '$lib/persistence/stores';
import {
  findPlannerProject,
  plannerToRecord,
  type PlannerModel,
} from '../model';

const NOTHING_KEPT = '';

export const refKey = (ref: PlanRef): string =>
  `${ref.system}/${ref.copy ?? NOTHING_KEPT}`;

/** Half an emoji, or the one character the site cannot keep, becomes the sign
 * for a character that could not be read. */
const whole = (text: string): string =>
  text.replace(/\p{Surrogate}|\0/gu, '\uFFFD');

const isRecord = (value: unknown): value is JsonRecord =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const label = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 64;
const slotCount = (value: unknown): value is number | null =>
  value === null ||
  (Number.isInteger(value) &&
    (value as number) >= 0 &&
    (value as number) <= 64);

const KINDS = ['orbital', 'surface'];
const STATUSES = ['planned', 'building', 'complete', 'demolished'];

/** A build as it was saved, whatever layouts this copy of the app knows, or
 * null for something that is not a build of the planner's. */
function buildOf(raw: unknown): PlanBuild | null {
  if (
    !isRecord(raw) ||
    raw.schema !== 'cpe_site_v1' ||
    !label(raw.site_id) ||
    !label(raw.facility_id) ||
    !(raw.body_ref === null || label(raw.body_ref)) ||
    !KINDS.includes(raw.slot_kind as string) ||
    !STATUSES.includes(raw.status as string) ||
    typeof raw.name !== 'string' ||
    raw.name.length > 64
  )
    return null;
  return {
    site_id: whole(raw.site_id),
    facility_id: whole(raw.facility_id),
    body_ref: raw.body_ref === null ? null : whole(raw.body_ref),
    slot_kind: raw.slot_kind as PlanBuild['slot_kind'],
    status: raw.status as PlanBuild['status'],
    name: whole(raw.name),
    ...(label(raw.layout) ? { layout: whole(raw.layout) } : {}),
  };
}

type Body = Pick<PlanContent, 'sites' | 'slots'>;

function bodyOf(placements: unknown, counts: unknown): Body {
  const sites: PlanBuild[] = [];
  const ids = new Set<string>();
  for (const raw of Array.isArray(placements) ? placements : []) {
    const build = buildOf(raw);
    if (!build || ids.has(build.site_id)) continue;
    ids.add(build.site_id);
    sites.push(build);
  }
  const slots: PlanContent['slots'] = {};
  for (const [ref, one] of Object.entries(isRecord(counts) ? counts : {}))
    if (
      label(ref) &&
      isRecord(one) &&
      slotCount(one.orbital_slots) &&
      slotCount(one.surface_slots)
    )
      slots[whole(ref)] = {
        orbital_slots: one.orbital_slots,
        surface_slots: one.surface_slots,
      };
  return { sites, slots };
}

/** The links to steps of this plan. */
function linksTo(
  sites: readonly PlanBuild[],
  links: Readonly<Record<string, unknown>>,
): Record<string, string> {
  const steps = new Set(sites.map((site) => site.site_id));
  return Object.fromEntries(
    Object.entries(links).filter(
      (entry): entry is [string, string] =>
        /^\d{1,20}$/u.test(entry[0]) &&
        typeof entry[1] === 'string' &&
        steps.has(entry[1]),
    ),
  );
}

export const isEmpty = (plan: PlanContent): boolean =>
  plan.sites.length === 0 && Object.keys(plan.slots).length === 0;

/** A plan as the browser keeps it. Null when it has no plan of this planner's
 * in it, only older items, say. */
export function planOf(
  record: ColonyProjectRecord,
  links: Readonly<Record<string, string>>,
): PlanContent | null {
  const body =
    bodies.get(record) ??
    bodyOf(
      record.build_plan_placements,
      record.selected_body_assignments.cpe_slots_v1,
    );
  bodies.set(record, body);
  if (
    !body.sites.length &&
    !Object.hasOwn(record.selected_body_assignments, 'cpe_slots_v1')
  )
    return null;
  return {
    ...(typeof record.system_name === 'string' && record.system_name
      ? { system_name: whole(record.system_name).slice(0, 128) }
      : {}),
    ...body,
    links: linksTo(body.sites, links),
  };
}

/** A named copy as the browser keeps it, with its system. Null when it cannot
 * be read: it is then left as it is. */
export function copyOf(
  raw: unknown,
): { system: Id64; plan: PlanContent } | null {
  if (!isRecord(raw)) return null;
  const { name, saved_at: savedAt, system_id64: system, plan } = raw;
  if (
    !label(name) ||
    !name.trim() ||
    typeof savedAt !== 'string' ||
    Number.isNaN(Date.parse(savedAt)) ||
    typeof system !== 'string' ||
    !isRecord(plan) ||
    !Array.isArray(plan.sites)
  )
    return null;
  try {
    const body = bodies.get(raw) ?? bodyOf(plan.sites, plan.slots);
    // One with a build that cannot be read is damaged: never sent on short.
    if (
      body.sites.length !== plan.sites.length ||
      Object.keys(body.slots).length !==
        Object.keys(isRecord(plan.slots) ? plan.slots : {}).length
    )
      return null;
    bodies.set(raw, body);
    return {
      system: parseId64(system),
      plan: {
        ...body,
        links: linksTo(body.sites, isRecord(plan.links) ? plan.links : {}),
        kept_as: {
          name: whole(name),
          saved_at: new Date(savedAt).toISOString(),
        },
      },
    };
  } catch {
    return null;
  }
}

/** Read once for each record: a change makes a new one. */
const bodies = new WeakMap<object, Body>();
const bodyMarks = new WeakMap<object, string>();

/** cyrb53, twice: short, quick, and never twice the same for two plans of one
 * member. Nothing secret rests on it. */
function short(text: string): string {
  const once = (seed: number): string => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let at = 0; at < text.length; at += 1) {
      const code = text.charCodeAt(at);
      h1 = Math.imul(h1 ^ code, 2654435761);
      h2 = Math.imul(h2 ^ code, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
    h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
    h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  };
  return `${once(0)}.${once(1)}`;
}

const byName = <T>(record: Readonly<Record<string, T>>): [string, T][] =>
  Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1));

/** What is in a plan, in short, so that two can be told apart: its builds in
 * order, slot counts and links. Not its system's name, nor a copy's. */
export function planMark(plan: PlanContent): string {
  let body = bodyMarks.get(plan.sites);
  if (body === undefined) {
    body = short(
      JSON.stringify([
        plan.sites.map((site) => [
          site.site_id,
          site.facility_id,
          site.body_ref,
          site.slot_kind,
          site.status,
          site.name,
          site.layout ?? null,
        ]),
        byName(plan.slots).map(([ref, one]) => [
          ref,
          one.orbital_slots,
          one.surface_slots,
        ]),
      ]),
    );
    bodyMarks.set(plan.sites, body);
  }
  const links = byName(plan.links);
  return links.length ? `${body}+${short(JSON.stringify(links))}` : body;
}

/** The same with a copy's name, which can change too. */
export const contentMark = (plan: PlanContent): string =>
  plan.kept_as
    ? `${planMark(plan)}=${short(plan.kept_as.name)}`
    : planMark(plan);

const builds = (plan: PlanContent) =>
  plan.sites.map(({ layout, ...site }) => ({
    schema: 'cpe_site_v1' as const,
    ...site,
    ...(layout ? { layout } : {}),
  }));

/** Writes, or leaves the page and the browser both as they were. A page that
 * went on with what the browser could not keep would take an old plan for a
 * new one the next time it opens. */
export function keep<T>(store: PersistedStore<T>, value: T): boolean {
  if (store.set(value)) return true;
  store.hydrate();
  return false;
}

/** Puts a plan in the browser as a system's plan, over the one that is there.
 * False when the browser could not keep it. */
export function putPlan(
  stores: PlanStores,
  system: Id64,
  plan: PlanContent,
  changedAt: string,
): boolean {
  const collection = stores.projects.latest();
  const { projects } = collection.state;
  const existing = findPlannerProject(projects, system);
  const model: PlannerModel = {
    system_id64: system,
    sites: builds(plan),
    slots: plan.slots,
  };
  const record = plannerToRecord(model, existing, { now: changedAt });
  if (plan.system_name) record.system_name = plan.system_name;
  // The links go first: one to a step that is not there yet does nothing.
  const steps = new Set([
    ...(existing ? (planOf(existing, {})?.sites ?? []) : []).map(
      (site) => site.site_id,
    ),
    ...plan.sites.map((site) => site.site_id),
  ]);
  const links = stores.links.latest();
  const joined = {
    ...Object.fromEntries(
      Object.entries(links).filter(([, step]) => !steps.has(step)),
    ),
    ...plan.links,
  };
  if (
    JSON.stringify(byName(joined)) !== JSON.stringify(byName(links)) &&
    !keep(stores.links, joined)
  )
    return false;
  if (
    !keep(stores.projects, {
      ...collection,
      state: {
        ...collection.state,
        projects: { ...projects, [record.id]: record },
      },
    })
  )
    return false;
  // "Last opened from" was said of the plan that was here.
  const copies = stores.copies.latest();
  if (copies.state.opened[system]) {
    const { [system]: _, ...opened } = copies.state.opened;
    void _;
    keep(stores.copies, { ...copies, state: { ...copies.state, opened } });
  }
  return true;
}

/** A copy in the browser's own form. */
export const rawCopy = (system: Id64, plan: PlanContent): JsonRecord => ({
  system_id64: system,
  name: plan.kept_as?.name ?? '',
  saved_at: plan.kept_as?.saved_at ?? '',
  plan: {
    schema: 'cpe_plan_export_v1',
    system_id64: system,
    sites: builds(plan),
    slots: plan.slots,
    ...(Object.keys(plan.links).length ? { links: plan.links } : {}),
  },
});

export function withCopies(
  collection: PlanCopiesCollection,
  copies: Record<string, unknown>,
): PlanCopiesCollection {
  return { ...collection, state: { ...collection.state, copies } };
}

export function putCopy(
  stores: PlanStores,
  id: string,
  system: Id64,
  plan: PlanContent,
): boolean {
  const collection = stores.copies.latest();
  return keep(
    stores.copies,
    withCopies(collection, {
      ...collection.state.copies,
      [id]: rawCopy(system, plan),
    }),
  );
}

/** "From another device, 22 Dec, 14:02", or with a number after it when there
 * is one of that name. */
export function freeName(
  copies: Readonly<Record<string, unknown>>,
  system: string,
  wanted: string,
): string {
  const taken = new Set(
    Object.values(copies).flatMap((raw) =>
      isRecord(raw) &&
      raw.system_id64 === system &&
      typeof raw.name === 'string'
        ? [raw.name.toLowerCase()]
        : [],
    ),
  );
  let name = wanted;
  for (let number = 2; taken.has(name.toLowerCase()); number += 1)
    name = `${wanted.slice(0, 56)} (${number})`;
  return name;
}

const WHEN = new Intl.DateTimeFormat(LANGUAGE, {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

/**
 * Keeps a plan as a named copy, beside whatever copies there are: this is how
 * no version is ever lost, so the most copies a member may make by hand does
 * not count here. One that is a copy already is not made twice. The copy's
 * name; null when the browser could not keep it.
 */
export function keepAsCopy(
  stores: PlanStores,
  system: Id64,
  plan: PlanContent,
  from: string,
  at: string,
  now: string,
): string | null {
  const collection = stores.copies.latest();
  const mark = planMark(plan);
  for (const raw of Object.values(collection.state.copies)) {
    const copy = copyOf(raw);
    if (copy?.system === system && planMark(copy.plan) === mark)
      return copy.plan.kept_as!.name;
  }
  const time = Date.parse(at);
  const name = freeName(
    collection.state.copies,
    system,
    `${from}, ${WHEN.format(new Date(Number.isNaN(time) ? now : time))}`,
  );
  return putCopy(stores, crypto.randomUUID(), system, {
    ...plan,
    kept_as: { name, saved_at: now },
  })
    ? name
    : null;
}
