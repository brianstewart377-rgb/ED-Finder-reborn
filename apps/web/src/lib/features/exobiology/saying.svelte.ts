// "Nothing on board any more": the member says it of one of their commanders,
// or takes it back. The site keeps it and answers with what they carry then
// (apps/api/src/edfinder_api/exobiology/my_samples.py), which every page that
// shows it gets.
import { useQueryClient } from '@tanstack/svelte-query';
import {
  sayNothingOnBoard,
  type ExobiologyHolding,
  type ExobiologyMySamples,
} from '$lib/api/client';
import { queryKeys } from '$lib/api/query';

export interface Saying {
  readonly busy: boolean;
  /** The last one could not be kept. */
  readonly failed: boolean;
  /** It was said while this page is open. */
  readonly said: boolean;
  /** That nothing is on board, or that this was not so. True once it is kept. */
  say: (fid: string, nothing: boolean) => Promise<boolean>;
}

/** `kept` gets the new answer. */
export function createSaying(
  account: () => string,
  kept: (answer: ExobiologyMySamples) => void = () => {},
): Saying {
  const client = useQueryClient();
  let busy = $state(false);
  let failed = $state(false);
  let said = $state(false);
  return {
    get busy() {
      return busy;
    },
    get failed() {
      return failed;
    },
    get said() {
      return said;
    },
    async say(fid, nothing) {
      if (busy) return false;
      busy = true;
      failed = false;
      try {
        const answer = await sayNothingOnBoard(fid, nothing);
        const queryKey = queryKeys.mySamples(account());
        // One that is still being read is from before it.
        await client.cancelQueries({ queryKey });
        client.setQueryData(queryKey, answer);
        said ||= nothing;
        kept(answer);
        return true;
      } catch {
        failed = true;
        return false;
      } finally {
        busy = false;
      }
    },
  };
}

/** The commanders a figure is of: itself, or each where it is of them all. */
const eachOf = (
  { holdings }: ExobiologyMySamples,
  holding: ExobiologyHolding,
): ExobiologyHolding[] =>
  holding.journal_fid ? [holding] : holdings.filter((one) => one.journal_fid);

/** Of whom it can be said: they have something to sell or to lose, or had it
 * before a part of their journals that is missing. */
export const withSomething = (
  answer: ExobiologyMySamples,
  holding: ExobiologyHolding,
): ExobiologyHolding[] =>
  eachOf(answer, holding).filter(
    (one) =>
      one.samples_total > 0 ||
      (one.scans?.bodies ?? 0) > 0 ||
      (one.older ?? []).length > 0,
  );

/** Of whom it was said, and can be taken back. */
export const saidEmpty = (
  answer: ExobiologyMySamples,
  holding: ExobiologyHolding,
): ExobiologyHolding[] =>
  eachOf(answer, holding).filter((one) => one.said_empty_at);
