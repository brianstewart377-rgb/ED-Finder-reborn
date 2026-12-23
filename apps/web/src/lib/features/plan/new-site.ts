// A real construction site that no step of the plan is yet: which step it
// probably is. The game never says what a site is building, but it gives the
// site's list of goods, and most facilities have a list no other one has. So
// the page can ask "Is it step 7?" instead of "Which step is it?". It only
// asks: a site is linked when the member says so, and never by itself.
import type { HaulBuild, HaulSite, PlanCargoFiguresV1 } from '$lib/api/client';
import {
  planStep,
  siteSlotKind,
  stepsToChoose,
  type JoinedSites,
} from './haul-sites';
import type { PlannerSite } from './model';

/** The tonnes of each good a site asked for from the start, delivered or not. */
export function askedFor({
  needs,
}: Pick<HaulBuild, 'needs'>): Record<string, number> {
  return Object.fromEntries(
    [...needs.goods, ...(needs.delivered ?? [])].map((good) => [
      good.symbol,
      good.required,
    ]),
  );
}

/** How far a site's list may be from a facility's figures and still be taken
 * for it, as a share of the tonnes. A real site asks a little more or less
 * than the sheet: the two real lists in tests/fixtures/haul are 1.5 and 2.3
 * per cent off theirs. Of facilities whose figures are not the same, all but
 * a Dodecahedron and the two starports of its size are 9 per cent apart or
 * more. */
export const ALIKE = 0.05;

export function apart(
  asked: Readonly<Record<string, number>>,
  figures: Readonly<Record<string, number>>,
): number {
  let off = 0;
  let all = 0;
  for (const good of new Set([
    ...Object.keys(asked),
    ...Object.keys(figures),
  ])) {
    off += Math.abs((asked[good] ?? 0) - (figures[good] ?? 0));
    all += figures[good] ?? 0;
  }
  return all > 0 ? off / all : Infinity;
}

/** The steps (counted from 0) a site could be: not finished, not another real
 * site, and in orbit or on the surface as the site is. */
export function stepsItCouldBe(
  site: Pick<HaulSite, 'market_id' | 'site_type'>,
  steps: readonly PlannerSite[],
  sites: readonly Pick<HaulSite, 'market_id' | 'site_name'>[],
  joined: JoinedSites,
): number[] {
  const kind = siteSlotKind(site.site_type);
  const taken = new Set(sites.map((one) => planStep(one, steps, joined)));
  return stepsToChoose(site, steps, joined).filter(
    (index) =>
      !taken.has(index) &&
      (steps[index].status === 'planned' ||
        steps[index].status === 'building') &&
      (kind === null || steps[index].slot_kind === kind),
  );
}

/** Which of those steps has the site's goods: the nearest, and of several
 * alike the one that comes first in the plan. Null when none is near. */
export function likelyStep(
  asked: Readonly<Record<string, number>>,
  could: readonly number[],
  steps: readonly PlannerSite[],
  figures: PlanCargoFiguresV1,
): number | null {
  let best: number | null = null;
  let least = ALIKE;
  for (const index of could) {
    const takes = figures.facilities[steps[index].facility_id];
    if (!takes) continue;
    // A plan's first step is the system's first port, which takes more.
    const off = apart(asked, (index === 0 && takes.first_port) || takes.goods);
    if (off < least || (off === least && best === null)) {
      best = index;
      least = off;
    }
  }
  return best;
}

const LEFT_KEY = 'edfinder.plan.not-in-plan';
/** The sites the member has said are not in their plan, by market number,
 * kept in this browser: they are not asked about again. */
export function sitesLeftOut(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): number[] {
  try {
    const kept: unknown = JSON.parse(storage?.getItem(LEFT_KEY) ?? '[]');
    return Array.isArray(kept)
      ? kept.filter((market): market is number => Number.isSafeInteger(market))
      : [];
  } catch {
    return [];
  }
}
export function leaveOut(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined,
  market: number,
): number[] {
  return keepLeftOut(storage, [...new Set([...sitesLeftOut(storage), market])]);
}
/** The member has thought again: these are asked about as before. */
export function takeBackIn(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined,
  markets: readonly number[],
): number[] {
  return keepLeftOut(
    storage,
    sitesLeftOut(storage).filter((market) => !markets.includes(market)),
  );
}
function keepLeftOut(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  markets: readonly number[],
): number[] {
  const kept = markets.slice(-200);
  try {
    storage?.setItem(LEFT_KEY, JSON.stringify(kept));
  } catch {
    // Private windows and full storage: it lasts until the page closes.
  }
  return kept;
}
