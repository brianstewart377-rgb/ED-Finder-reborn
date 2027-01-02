// What My runs says of a run: its goods, how the system stood, and what is not known.
import type { MiningRun, MiningSale } from '$lib/api/client';
import { figure } from '$lib/words/figures';

export interface SoldGood {
  key: string;
  name: string;
  tons: number;
  credits: number;
  /** 0: none came. Null: some came at that moment, and whether for this is not known. */
  merits: number | null;
  /** Where it came from, where that is not simply the system it was sold in. */
  from: string;
}

const CAME_FROM: Readonly<
  Record<Exclude<MiningSale['came_from'], 'mined'>, string>
> = {
  mixed: 'from more than one place',
  carrier: 'had been on a carrier',
  'other-ship': 'had been in another ship',
  'not-known': 'where it was mined is not known',
};
function fromWords(
  { came_from, mined_in }: MiningSale,
  run: MiningRun,
): string {
  if (came_from !== 'mined') return CAME_FROM[came_from];
  return mined_in?.id64 === run.system.id64
    ? ''
    : `mined in ${mined_in?.name ?? 'a system without a name here'}`;
}

/** A good that was sold in several parts is one line, if all of it came from one place. */
export function goodsOf(run: MiningRun): SoldGood[] {
  const found = new Map<string, SoldGood>();
  for (const sale of run.sales) {
    const key = [sale.good, sale.came_from, sale.mined_in?.id64].join();
    const before = found.get(key);
    found.set(key, {
      key,
      name: sale.name,
      tons: (before?.tons ?? 0) + sale.tons,
      credits: (before?.credits ?? 0) + sale.credits,
      merits:
        sale.merits === null || before?.merits === null
          ? null
          : (before?.merits ?? 0) + sale.merits,
      from: fromWords(sale, run),
    });
  }
  return [...found.values()].toSorted(
    (one, other) =>
      (other.merits ?? 0) - (one.merits ?? 0) || other.credits - one.credits,
  );
}

/** Of some of it that is not known: there can have been more merits. */
export const mayBeMore = ({ sales }: MiningRun): boolean =>
  sales.some(({ merits }) => merits === null);

/** "19,610", "at least 12,000", "none", "not known". */
export function runMerits(run: MiningRun): string {
  if (!mayBeMore(run)) return run.merits ? figure(run.merits) : 'none';
  return run.merits ? `at least ${figure(run.merits)}` : 'not known';
}

/** How the system stood when they docked there, in short. Empty where that is not known. */
export function stoodShort({ stood, holder }: MiningRun): string {
  switch (stood) {
    case 'hard-pressed':
      return 'hard pressed then';
    case 'well-ahead':
      return 'well ahead then';
    case 'free':
      return 'a free system then';
    case 'anothers':
      return holder ? `${holder}'s then` : "another power's then";
    default:
      return '';
  }
}
/** And in a sentence: "LHS 2661 was hard pressed then." */
export const stoodWords = (run: MiningRun): string =>
  stoodShort(run)
    ? `${run.system.name ?? 'The system'} was ${stoodShort(run)}.`
    : 'How much was done against it then is not known.';
