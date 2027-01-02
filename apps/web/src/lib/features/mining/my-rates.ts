// The member's own credits for one merit, where their own sales say: then the page goes
// by theirs in the place of its own figures (rates.ts). The site has worked them out of
// the sales that their plugin sent, each from the middle of their newest runs.
import type { MiningRate, MyMiningRates } from '$lib/api/client';
import { HIGH_RANK } from './rates';

/** Whose the system is that they sell in: their own power's, nobody's, another power's. */
export type Whose = 'own' | 'free' | 'anothers';
export type Elsewhere = MiningRate['stood'];

export interface OwnRate {
  credits: number;
  /** So many runs it is from. */
  runs: number;
  /** All of them in the system that it is asked for. */
  here: boolean;
}
export interface OwnRates {
  /** What they got in that very system. It goes before all the rest. */
  here: (whose: Whose, system: string) => OwnRate | null;
  /** And in all others of a kind. */
  elsewhere: (of: Elsewhere) => OwnRate | null;
  /** Whether their rank in the power is as high as that of the one who was paid less; null
   * where it is not known. */
  high: boolean | null;
}
export const NO_RATES: OwnRates = {
  here: () => null,
  elsewhere: () => null,
  high: null,
};

const asOwn = (
  found: Pick<MiningRate, 'credits_a_merit' | 'runs'> | undefined,
  here: boolean,
): OwnRate | null =>
  found ? { credits: found.credits_a_merit, runs: found.runs, here } : null;

/** Under that power alone: what one power favours says nothing of another. */
export function ownRates(
  answer: Partial<MyMiningRates> | undefined,
  power: string,
  /** The commander it is for; null where the page does not know. */
  fid: string | null = null,
): OwnRates {
  if (!answer) return NO_RATES;
  // It is divided by: never 0.
  const ofPower = <T extends { power: string; credits_a_merit: number }>(
    each: readonly T[] = [],
  ): T[] =>
    each.filter((one) => one.power === power && one.credits_a_merit > 0);
  const [rates, here] = [ofPower(answer.rates), ofPower(answer.here)];
  const ranks = (answer.ranks ?? []).filter(
    (one) => one.power === power && (!fid || one.journal_fid === fid),
  );
  return {
    here: (whose, system) =>
      asOwn(
        here.find((one) => one.system_id64 === system && one.stood === whose),
        true,
      ),
    elsewhere: (of) =>
      asOwn(
        rates.find(({ stood }) => stood === of),
        false,
      ),
    // Of two commanders it may not be known which it is for: then it may be either.
    high: ranks.length ? ranks.some(({ rank }) => rank >= HIGH_RANK) : null,
  };
}
