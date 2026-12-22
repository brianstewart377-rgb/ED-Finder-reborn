// Snapshots, as Raven Colonial's camera buttons: the Summary's figures, or
// one site's, are kept as they were, and each figure then shows how it has
// changed. A snapshot is a check's answer that is held on to. It is kept in
// memory while the Plan page is open, never in the browser's storage, and it
// is no part of the plan, so Undo knows nothing of it.
import { SvelteMap } from 'svelte/reactivity';
import type { EconomyV1, PlanEvaluationV1, PortEconomyV1 } from '$lib/api';
import { marketLinks, type MarketLinkRow } from './site-card';

export type PlanView = 'now' | 'after_plan';

export interface Snapshot {
  taken_at: Date;
  /** Built so far or Whole plan built, as chosen when it was taken. */
  view: PlanView;
  /** The check's whole answer then: each figure is read from it the way the
   * page reads it from the newest answer, so like is compared with like. */
  evaluation: PlanEvaluationV1;
}

export interface SystemSnapshot extends Snapshot {
  /** How much Needs attention listed. It is counted from the plan as well as
   * the check, so it is kept as the number it was. */
  attention: number;
  /** What each site was called, with its step then, for one that has gone
   * since. */
  names: Readonly<Record<string, string>>;
}

export interface Snapshots {
  readonly system: SystemSnapshot | null;
  setSystem(snapshot: SystemSnapshot | null): void;
  /** The snapshot of one site: it belongs to that site only. */
  site(id: string): Snapshot | null;
  setSite(id: string, snapshot: Snapshot | null): void;
  /** Drops the snapshots of the sites that are no longer in the plan. */
  keepSites(sites: readonly { site_id: string }[]): void;
}

/** One of these is made for the Plan page and handed to the Summary and the
 * site card, which come and go while it stays. */
export function createSnapshots(): Snapshots {
  const systems = new SvelteMap<'system', SystemSnapshot>();
  const sites = new SvelteMap<string, Snapshot>();
  return {
    get system() {
      return systems.get('system') ?? null;
    },
    setSystem(snapshot) {
      if (snapshot) systems.set('system', snapshot);
      else systems.delete('system');
    },
    site: (id) => sites.get(id) ?? null,
    setSite(id, snapshot) {
      if (snapshot) sites.set(id, snapshot);
      else sites.delete(id);
    },
    keepSites(kept) {
      const ids = new Set(kept.map((site) => site.site_id));
      for (const id of [...sites.keys()]) if (!ids.has(id)) sites.delete(id);
    },
  };
}

/** "21:40", in the reader's own way of writing the time. */
export function snapshotTime(
  taken: Date,
  locale?: string,
  timeZone?: string,
): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(taken);
}

function rounded(value: number, places: number): number {
  const size = 10 ** places;
  return (Math.sign(value) * Math.round(Math.abs(value) * size)) / size;
}

/**
 * How far a figure has moved, between the two figures as the page writes
 * them (to `places` decimals), so that the change always agrees with what is
 * on the screen. Null when either figure is not known: nothing to compare.
 */
export function figureChange(
  now: number | null | undefined,
  then: number | null | undefined,
  places = 0,
): number | null {
  if (now == null || then == null) return null;
  // The rounding again takes away what 0.3 − 0.1 leaves behind; "+ 0" turns
  // −0 into 0.
  return rounded(rounded(now, places) - rounded(then, places), places) + 0;
}

/** Stats are shown to two decimal places at most (stats-presentation.ts). */
export const STAT_PLACES = 2;
/** Economies are shown in per cent, to at most six decimal places. */
const PERCENT_PLACES = 6;

function size(change: number, locale?: string): string {
  return Math.abs(change).toLocaleString(locale, {
    maximumFractionDigits: PERCENT_PLACES,
  });
}

/** "+3", "−18,476" (a true minus sign) or "0". */
export function signedChange(change: number, locale?: string): string {
  return `${change > 0 ? '+' : change < 0 ? '−' : ''}${size(change, locale)}`;
}

/** The same in words, for a screen reader: "up 3 since the snapshot". */
export function changeInWords(
  change: number,
  unit = '',
  locale?: string,
): string {
  if (change === 0) return 'no change since the snapshot';
  return `${change > 0 ? 'up' : 'down'} ${size(change, locale)}${unit} since the snapshot`;
}

export interface EconomyShift {
  name: string;
  /** Its strength now: 0 for one the port no longer has. */
  strength: number;
  /** In per cent, as the page writes strengths: 40% to 70% is 30. */
  change: number;
}

/**
 * A port's economies now, each matched by its name with what it was, then
 * the ones the port has lost. One that is new was 0, and one lost is 0.
 */
export function economyShifts(
  now: readonly EconomyV1[],
  then: readonly EconomyV1[],
): EconomyShift[] {
  const strengthIn = (list: readonly EconomyV1[], name: string) =>
    list.find((economy) => economy.name === name)?.strength ?? 0;
  return [...new Set([...now, ...then].map((economy) => economy.name))].map(
    (name) => {
      const strength = strengthIn(now, name);
      return {
        name,
        strength,
        change: figureChange(
          strength * 100,
          strengthIn(then, name) * 100,
          PERCENT_PLACES,
        )!,
      };
    },
  );
}

/** How many of a port's strongest economies the Summary compares. */
export const TOP_ECONOMIES = 2;

function topNames(economies: readonly EconomyV1[]): string[] {
  return [...economies]
    .sort((a, b) => b.strength - a.strength)
    .slice(0, TOP_ECONOMIES)
    .map((economy) => economy.name);
}

export interface PortShift {
  site_id: string;
  /** Whether it is a main port in both, only now, or only then. */
  state: 'both' | 'new' | 'gone';
  /** Its strongest economies then and now; none for one that has gone. */
  economies: EconomyShift[];
}

/** A port as it was, in the view the snapshot was taken in. */
export function portThen(
  snapshot: Snapshot,
  id: string,
): PortEconomyV1 | undefined {
  return snapshot.evaluation.economies[snapshot.view].find(
    (port) => port.site_id === id,
  );
}

/**
 * The main ports whose strongest economies have changed, each port matched
 * with itself: those that are new or gone first, then by the largest change.
 * `same` is how many main ports have not changed.
 */
export function mainPortShifts(
  snapshot: Snapshot,
  evaluation: PlanEvaluationV1,
): { changed: PortShift[]; same: number } {
  const mains = (from: PlanEvaluationV1) =>
    from.economies[snapshot.view].filter((port) => port.role === 'main');
  const before = new Map(
    mains(snapshot.evaluation).map((port) => [port.site_id, port]),
  );
  const changed: PortShift[] = [];
  let same = 0;
  for (const port of mains(evaluation)) {
    const was = before.get(port.site_id);
    before.delete(port.site_id);
    // A port that was not a main port then may still have had economies.
    const then = (was ?? portThen(snapshot, port.site_id))?.economies ?? [];
    const top = new Set([...topNames(port.economies), ...topNames(then)]);
    const economies = economyShifts(port.economies, then).filter((economy) =>
      top.has(economy.name),
    );
    if (was && economies.every((economy) => economy.change === 0)) same += 1;
    else
      changed.push({
        site_id: port.site_id,
        state: was ? 'both' : 'new',
        economies,
      });
  }
  for (const id of before.keys())
    changed.push({ site_id: id, state: 'gone', economies: [] });
  const largest = (port: PortShift) =>
    port.state === 'both'
      ? Math.max(...port.economies.map((economy) => Math.abs(economy.change)))
      : Infinity;
  // Not `b - a`: two infinities would give NaN.
  changed.sort((a, b) =>
    largest(a) === largest(b) ? 0 : largest(a) < largest(b) ? 1 : -1,
  );
  return { changed, same };
}

export interface LinkShift extends MarketLinkRow {
  strong_change: number | null;
  weak_change: number | null;
}

/** A port's strong and weak links by economy, each with its change where
 * there is a snapshot to compare with, and any economy whose links have all
 * gone since. */
export function linkShifts(
  port: PortEconomyV1 | undefined,
  then: PortEconomyV1 | undefined | null,
): LinkShift[] {
  const rows = marketLinks(port).rows;
  if (then === null)
    return rows.map((row) => ({
      ...row,
      strong_change: null,
      weak_change: null,
    }));
  const were = marketLinks(then).rows;
  return [
    ...rows,
    ...were
      .filter((was) => !rows.some((row) => row.economy === was.economy))
      .map(({ economy }) => ({ economy, strong: 0, weak: 0 })),
  ].map((row) => {
    const was = were.find((item) => item.economy === row.economy);
    return {
      ...row,
      strong_change: figureChange(row.strong, was?.strong ?? 0),
      weak_change: figureChange(row.weak, was?.weak ?? 0),
    };
  });
}
