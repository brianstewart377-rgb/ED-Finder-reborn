// The member's own credits for one merit, where their own sales say: then the page goes
// by theirs in the place of its own figures (rates.ts). The site has worked them out of
// the sales that their plugin sent, each from the middle of their newest runs.
import type {
  MiningRate,
  MiningRateHere,
  MyMiningRates,
} from '$lib/api/client';

/** What a rate is of: how the system stood, or that another power held it. */
export type RateOf = 'attacked' | 'quiet' | 'free' | 'anothers';
/** The site's words for the same. */
export const STOOD: Readonly<Record<RateOf, MiningRate['stood']>> = {
  attacked: 'hard-pressed',
  quiet: 'well-ahead',
  free: 'free',
  anothers: 'anothers',
};

export interface OwnRate {
  credits: number;
  /** So many runs it is from. */
  runs: number;
  /** All of them in the system that it is asked for. */
  here: boolean;
}
/** Their rate for a sale in that system, if they have one. */
export type OwnRates = (of: RateOf, system: string) => OwnRate | null;
export const NO_RATES: OwnRates = () => null;

/** Under that power alone: what one power favours says nothing of another. What they sold
 * in the system itself goes before the rest, where it stood the same. */
export function ownRates(
  answer: Pick<MyMiningRates, 'rates' | 'here'> | undefined,
  power: string,
): OwnRates {
  if (!answer) return NO_RATES;
  return (of, system) => {
    const fits = (one: MiningRate | MiningRateHere): boolean =>
      one.power === power && one.stood === STOOD[of] && one.credits_a_merit > 0;
    const here = answer.here.find(
      (one) => one.system_id64 === system && fits(one),
    );
    const found = here ?? answer.rates.find(fits);
    return found
      ? {
          credits: found.credits_a_merit,
          runs: found.runs,
          here: here !== undefined,
        }
      : null;
  };
}
