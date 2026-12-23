// For tests: the site's side of plans on an account, by the same rules as
// apps/api/src/edfinder_api/colony_plans.py, and a network that can be cut at any moment.
import { ApiError } from '@ed-finder/api-client/core';
import type {
  PlanContent,
  PlanOnAccount,
  PlanRead,
  PlanRef,
  PlanSaved,
} from '$lib/api/client';
import type { Id64 } from '$lib/domain/id64';
import { refKey } from './plan-content';
import type { PlanSite } from './plan-sync';

interface Row {
  ref: PlanRef;
  version: number;
  changedAt: string;
  save: string;
  /** As text, so that nothing is shared with a browser. */
  plan: string | null;
}

export class FakeAccount {
  rows = new Map<string, Row>();
  stars = new Set<Id64>();
  /** Every plan ever written, for looking back. */
  written: { ref: PlanRef; plan: string }[] = [];
  static clock = Date.UTC(2026, 11, 22, 12);
  most = Infinity;

  static tick(): number {
    this.clock += 60_000;
    return this.clock;
  }

  plan(ref: PlanRef): PlanContent | null {
    const row = this.rows.get(refKey(ref));
    return row?.plan ? (JSON.parse(row.plan) as PlanContent) : null;
  }

  list(): { plans: PlanOnAccount[]; stars: Id64[] } {
    return {
      plans: [...this.rows.values()].map(({ ref, version, plan }) => ({
        ...ref,
        version,
        there: plan !== null,
      })),
      stars: [...this.stars],
    };
  }

  #shown(row: Row, whole = true): PlanRead {
    return {
      ...row.ref,
      version: row.version,
      there: row.plan !== null,
      changedAt: row.changedAt,
      save: row.save,
      plan: whole && row.plan ? (JSON.parse(row.plan) as PlanContent) : null,
    };
  }

  read(wanted: readonly PlanRef[]): PlanRead[] {
    return wanted.flatMap((ref) => {
      const row = this.rows.get(refKey(ref));
      return row ? [this.#shown(row)] : [];
    });
  }

  save(ref: PlanRef, plan: PlanContent, was: number, save: string): PlanSaved {
    const key = refKey(ref);
    const before = this.rows.get(key);
    const text = JSON.stringify(plan);
    if (
      (before?.version ?? 0) !== was ||
      (before && before.plan === null && ref.copy !== null)
    )
      return { saved: false, now: before ? this.#shown(before) : null };
    if (!before && this.rows.size >= this.most)
      throw new ApiError(409, '', { detail: 'Your account is full.' });
    const version = FakeAccount.tick();
    const row: Row = {
      ref,
      version,
      changedAt: new Date(version).toISOString(),
      save,
      plan: text,
    };
    this.rows.set(key, row);
    this.written.push({ ref, plan: text });
    return { saved: true, now: this.#shown(row, false) };
  }

  deleteCopy(ref: PlanRef): void {
    const key = refKey(ref);
    const before = this.rows.get(key);
    if (before && before.plan === null) return;
    const version = FakeAccount.tick();
    this.rows.set(key, {
      ref,
      version,
      changedAt: new Date(version).toISOString(),
      save: '',
      plan: null,
    });
  }

  star(system: Id64, on: boolean): void {
    if (on) this.stars.add(system);
    else this.stars.delete(system);
  }
}

export const noAnswer = () => new ApiError(0, '/api/v1/my-plans', '');

/** The site as one browser reaches it. `reach` does the work when it wants,
 * or fails; by default at once. */
export function siteOf(
  account: () => FakeAccount,
  reach: <T>(work: () => T, what: string) => Promise<T> = async (work) =>
    work(),
): PlanSite {
  return {
    list: () => reach(() => account().list(), 'list'),
    read: (wanted) => reach(() => account().read(wanted), 'read'),
    save: (ref, plan, was, save) => {
      // As sent: what happens to it here later does not reach the site.
      const sent = JSON.parse(JSON.stringify(plan)) as PlanContent;
      return reach(() => account().save(ref, sent, was, save), 'save');
    },
    deleteCopy: (ref) => reach(() => account().deleteCopy(ref), 'delete'),
    star: (system, on) => reach(() => account().star(system, on), 'star'),
  };
}
