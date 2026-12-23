// Which builds Haul adds up, on the member's account: the real ones they have
// ticked or unticked, the planned ones they have ticked, and the finished ones
// they have put back in the list.
import { derived } from 'svelte/store';
import type { Mark, Marks } from '$lib/api/client';
import { createAccountMarks } from '$lib/marks/account-marks';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import { loadChoices, saveChoices, type CountChoices } from './haul';
import { loadTicks, saveTicks } from './planned';
import { loadPutBack, savePutBack } from './put-back';

const browser = () =>
  typeof localStorage === 'undefined' ? null : localStorage;

const choicesOf = (marks: Marks): CountChoices =>
  Object.fromEntries(
    Object.entries(marks.build ?? {}).map(([id, mark]) => [id, mark === 'on']),
  );
const plannedOf = (marks: Marks): string[] => Object.keys(marks.planned ?? {});
const putBackOf = (marks: Marks): number[] =>
  Object.keys(marks.finished ?? {}).map(Number);
const all = (things: readonly (string | number)[], mark: Mark) =>
  Object.fromEntries(things.map((thing) => [String(thing), mark]));

export const buildMarks = createAccountMarks({
  kinds: ['build', 'planned', 'finished'],
  key: PERSISTENCE_KEYS.buildMarks,
  before: {
    read: () => ({
      build: Object.fromEntries(
        Object.entries(loadChoices(browser())).map(([id, on]) => [
          id,
          on ? 'on' : 'off',
        ]),
      ),
      planned: all(loadTicks(browser()), 'on'),
      finished: all(loadPutBack(browser()), 'put_back'),
    }),
    write: (marks) => {
      saveChoices(browser(), choicesOf(marks));
      saveTicks(browser(), plannedOf(marks));
      savePutBack(browser(), putBackOf(marks));
    },
  },
});

/** The builds ticked and unticked, by market number. */
export const buildChoices = derived(buildMarks, ({ marks }) =>
  choicesOf(marks),
);
/** The planned steps that are ticked, by their ids. */
export const plannedTicks = derived(buildMarks, ({ marks }) =>
  plannedOf(marks),
);
/** The finished builds put back in the list, by market number. */
export const buildsPutBack = derived(buildMarks, ({ marks }) =>
  putBackOf(marks),
);

/** The ticks as a text, to tell whether they have changed. */
export const ticksInWords = (
  choices: CountChoices,
  putBack: readonly number[],
): string =>
  JSON.stringify([
    Object.entries(choices).toSorted(([one], [other]) =>
      one < other ? -1 : 1,
    ),
    putBack.toSorted((one, other) => one - other),
  ]);

/** Has builds count, or not. */
export const countBuilds = (ids: readonly number[], on: boolean) =>
  buildMarks.mark(
    ids.map((id) => ({
      kind: 'build',
      thing: String(id),
      mark: on ? 'on' : 'off',
    })),
  );
/** Has planned steps count, or not. */
export const countPlanned = (ids: readonly string[], on: boolean) =>
  buildMarks.mark(
    ids.map((thing) => ({ kind: 'planned', thing, mark: on ? 'on' : null })),
  );
/** Puts finished builds back in the list, or lets them go. */
export const putBuildsBack = (ids: readonly number[], back: boolean) =>
  buildMarks.mark(
    ids.map((id) => ({
      kind: 'finished',
      thing: String(id),
      mark: back ? 'put_back' : null,
    })),
  );
