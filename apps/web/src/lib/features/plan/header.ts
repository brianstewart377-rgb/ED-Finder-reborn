// What the title row of Plan shows under the system's name: its slots added up,
// counted the way each body's slot editors count them. And points with their
// sign, for the Summary in short.
import type { PlanBodiesV1 } from '$lib/api';
import type { PlannerLocation } from './locations';
import { countLocationSlots, locationSlots, type PlannerModel } from './model';

/** Points with their sign, as the build order shows them: "+7", "0", "−12". */
export function signedPoints(value: number): string {
  if (value > 0) return `+${value}`;
  if (value < 0) return `−${-value}`;
  return '0';
}

export interface SlotTotal {
  /** Builds placed on the system's bodies (none that are demolished). */
  used: number;
  /** The slots of every body whose count is known. */
  total: number;
  /** Slots still open on those bodies. */
  free: number;
  /** Bodies with builds of this kind whose count is not known. */
  unknown: number;
}

/**
 * The system's orbital and surface slots added up over its bodies: each body
 * (and each belt, once) as its own slot editors count it.
 */
export function slotTotals(
  model: PlannerModel,
  data: PlanBodiesV1 | undefined,
  locations: PlannerLocation[],
): { orbital: SlotTotal; surface: SlotTotal } {
  const totals = {
    orbital: { used: 0, total: 0, free: 0, unknown: 0 },
    surface: { used: 0, total: 0, free: 0, unknown: 0 },
  };
  for (const location of locations) {
    const used = countLocationSlots(model, data, location.body_ref);
    const slots = locationSlots(model, data, location.body_ref);
    for (const kind of ['orbital', 'surface'] as const) {
      // A belt has orbital slots only: it has no surface editor.
      if (kind === 'surface' && location.kind === 'belt') continue;
      const count = slots?.[`${kind}_slots`] ?? null;
      const taken = used[`${kind}_slots`];
      const sum = totals[kind];
      sum.used += taken;
      if (count === null) {
        if (taken > 0) sum.unknown++;
        continue;
      }
      sum.total += count;
      sum.free += Math.max(0, count - taken);
    }
  }
  return totals;
}

/** Orbital slots are never guessed: until one body is counted there is no
 * total at all, and "0" would say that nothing can be built in orbit. */
const noneCounted = (kind: 'orbital' | 'surface', sum: SlotTotal) =>
  kind === 'orbital' && sum.total === 0;

/** "Orbital 42 / 75", with a "?" after the total when a count is not known. */
export function slotTotalText(kind: 'orbital' | 'surface', sum: SlotTotal) {
  if (noneCounted(kind, sum)) return `Orbital ${sum.used} / ?`;
  return `${kind === 'orbital' ? 'Orbital' : 'Surface'} ${sum.used} / ${sum.total}${sum.unknown ? '?' : ''}`;
}

/** What only this system can say of them, after what slots are: "Of 75 here, 33
 * are free.", and what is not known. */
export function slotTotalHelp(kind: 'orbital' | 'surface', sum: SlotTotal) {
  if (noneCounted(kind, sum))
    return 'None is counted here yet: type them in on each body.';
  const said = `Of ${sum.total} here, ${sum.free} ${sum.free === 1 ? 'is' : 'are'} free.`;
  if (!sum.unknown) return said;
  return `${said} ${sum.unknown} ${
    sum.unknown === 1 ? 'body with builds has' : 'bodies with builds have'
  } no ${kind} slot count yet, so there may be more.`;
}
