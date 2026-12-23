// The signed-in member's own colony plans, kept on their account. Offered to
// the app through ./client, like everything in this folder.
//
// Every request names the account the plans are of, so that a tab left open
// while another member signs in is refused by the site.
import { parseId64, type Id64 } from '@ed-finder/api-client/id64';
import type {
  ColonyPlanContentInput,
  ColonyPlanKept,
} from './generated/types.gen';
import {
  deleteMyPlanCopy,
  getMyPlans,
  putMyPlan,
  putMyPlanCopy,
  readMyPlans,
  starMyPlan,
} from './generated/sdk.gen';

/** One build of a plan, as it is kept on the account. */
export interface PlanBuild {
  site_id: string;
  facility_id: string;
  body_ref: string | null;
  slot_kind: 'orbital' | 'surface';
  status: 'planned' | 'building' | 'complete' | 'demolished';
  name: string;
  layout?: string | null;
}
/** What is kept of a plan. */
export interface PlanContent {
  system_name?: string | null;
  sites: PlanBuild[];
  /** The slot counts the member entered, by body. */
  slots: Record<
    string,
    { orbital_slots: number | null; surface_slots: number | null }
  >;
  /** Which build each real construction site is, by its market number. */
  links: Record<string, string>;
  /** A named copy's name, and when it was made. */
  kept_as?: { name: string; saved_at: string } | null;
}
/** One plan or named copy: `copy` is null for the plan itself. */
export interface PlanRef {
  system: Id64;
  copy: string | null;
}
export interface PlanOnAccount extends PlanRef {
  version: number;
  /** False: a copy that has been deleted. */
  there: boolean;
}
export interface PlanRead extends PlanOnAccount {
  changedAt: string;
  /** The save that wrote it, by the number its browser gave it. */
  save: string;
  plan: PlanContent | null;
}
export interface PlanSaved {
  /** False: there is another version by now, and nothing was written. */
  saved: boolean;
  /** What is kept now, its plan only when this one was not saved. */
  now: PlanRead | null;
}

/** The most plans the site hands over at once. */
export const PLANS_READ_MAX = 20;
/** What a browser sends on while its page is being closed: the browsers' own
 *  limit is 64 kB for everything on its way. */
const CLOSING_MAX_BYTES = 60_000;
/** A site that does not answer is tried again later. */
const PATIENCE_MS = 20_000;

const patience = () => AbortSignal.timeout?.(PATIENCE_MS);
const of = (account: string) => ({ 'X-Plans-Of': account });
const at = (ref: PlanRef) => ({
  system_id64: parseId64(ref.system) as unknown as number,
});

const readFrom = (one: ColonyPlanKept): PlanRead => ({
  system: parseId64(one.system_id64),
  copy: one.copy_id,
  version: one.version,
  there: one.there,
  changedAt: one.changed_at,
  save: one.save_id ?? '',
  plan: one.plan as unknown as PlanContent | null,
});

/** Which plans, copies and stars there are, without what is in them; null
 *  when the site has no place for them yet. */
export async function listMyPlans(
  account: string,
): Promise<{ plans: PlanOnAccount[]; stars: Id64[] } | null> {
  const { data } = await getMyPlans({
    headers: of(account),
    signal: patience(),
    throwOnError: true,
  });
  if (!data.ready) return null;
  return {
    plans: data.plans.map((one) => ({
      system: parseId64(one.system_id64),
      copy: one.copy_id,
      version: one.version,
      there: one.there,
    })),
    stars: data.favourites.map((one) => parseId64(one)),
  };
}

export async function readPlans(
  account: string,
  wanted: readonly PlanRef[],
): Promise<PlanRead[]> {
  const { data } = await readMyPlans({
    headers: of(account),
    body: {
      plans: wanted.map((one) => ({
        system_id64: one.system,
        copy_id: one.copy,
      })),
    },
    signal: patience(),
    throwOnError: true,
  });
  return data.plans.map(readFrom);
}

/** Keep one that was changed from version `was` (0: a new one). `save` is a
 *  number of its own (a UUID), which the site hands back with the plan. */
export async function savePlan(
  account: string,
  ref: PlanRef,
  plan: PlanContent,
  was: number,
  save: string,
  closing = false,
): Promise<PlanSaved> {
  const body = {
    plan: plan as unknown as ColonyPlanContentInput,
    was,
    save_id: save,
  };
  const options = {
    headers: of(account),
    body,
    signal: patience(),
    keepalive:
      closing &&
      new TextEncoder().encode(JSON.stringify(body)).byteLength <
        CLOSING_MAX_BYTES,
    throwOnError: true,
  } as const;
  const { data } =
    ref.copy === null
      ? await putMyPlan({ ...options, path: at(ref) })
      : await putMyPlanCopy({
          ...options,
          path: { ...at(ref), copy_id: ref.copy },
        });
  return { saved: data.saved, now: data.now ? readFrom(data.now) : null };
}

export async function deletePlanCopy(
  account: string,
  ref: PlanRef & { copy: string },
): Promise<void> {
  await deleteMyPlanCopy({
    headers: of(account),
    path: { ...at(ref), copy_id: ref.copy },
    signal: patience(),
    throwOnError: true,
  });
}

export async function starPlan(
  account: string,
  system: Id64,
  favourite: boolean,
): Promise<void> {
  await starMyPlan({
    headers: of(account),
    path: at({ system, copy: null }),
    body: { favourite },
    signal: patience(),
    throwOnError: true,
  });
}
