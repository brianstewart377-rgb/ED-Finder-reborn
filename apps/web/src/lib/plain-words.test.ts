import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { textsOf } from './texts-of';

// The words of the trade that a member never needs: what is wrong, or what a
// thing is, can be said without them. They stand mostly where something is
// loading or has failed, which is when a plain sentence matters most.
const OURS =
  /\b(typeahead|catalogue|canonical|session|unavailable|evaluat\w*|batch\w*|metric|attributes?|candidates?|anchor|derived|integrated|modifiers?|webgl2?|committed|invalid|timestamp|malformed|payload|provenance|diagnostics?|serialisable)\b|\b(Retry|CP|JSON|uint64)\b/iu;

/** Text that only a programmer sees: thrown, or written to the console. */
const NOT_SHOWN = /^lib\/(api\/|persistence\/|auth\/auth\.ts$)/u;

/** How many are still there, by file. It only gets shorter: take the line out,
 * or make its number smaller, when a file's words are put right. */
const STILL: Readonly<Record<string, number>> = {
  // "JSON", for whoever opens the file.
  'lib/components/MyData.svelte': 1,

  'lib/components/AccountControls.svelte': 3,
  'lib/components/SystemDetail.svelte': 7,
  'lib/components/SystemEconomies.svelte': 1,
  'lib/components/source-freshness.ts': 1,
  'lib/features/explore/ComparePanel.svelte': 6,
  'lib/features/explore/ExploreWorkspace.svelte': 3,
  'lib/features/explore/SystemActions.svelte': 1,
  'lib/features/explore/SystemSearchBox.svelte': 3,
  'lib/features/explore/compare-metrics.ts': 1,
  'lib/features/explore/search-state.ts': 5,
  'lib/features/factions/MyFactions.svelte': 1,
  'lib/features/factions/SystemFactions.svelte': 2,
  'lib/features/home/ReferenceSystemCombobox.svelte': 2,
  'lib/features/map/MapWorkspace.svelte': 8,
  'lib/features/notes/MySavedSystems.svelte': 1,
  'lib/features/notes/NotesPanel.svelte': 1,
  'lib/features/plan/BuildOrder.svelte': 1,
  'lib/features/plan/EconomyBar.svelte': 1,
  'lib/features/plan/FacilityPicker.svelte': 7,
  'lib/features/plan/FacilityTable.svelte': 2,
  'lib/features/plan/PlanWorkspace.svelte': 4,
  'lib/features/plan/WhyDrawer.svelte': 3,
  'lib/features/plan/model.ts': 3,
  'lib/features/plan/plan-files.svelte.ts': 2,
  'lib/features/plan/raven-apply.ts': 1,
  'lib/features/plan/raven-import.ts': 4,
  'routes/account/+page.svelte': 1,
};

const root = resolve(process.cwd(), 'src');
/** A sentence, or the one word on a key. Not a name in the code. */
const isRead = (text: string): boolean =>
  (/\s/u.test(text) || /^\p{Lu}\p{Ll}+…?$/u.test(text)) &&
  !/^[.#[/]|=>|::|[{};=<]/u.test(text);
const found = (name: string, source: string): string[] =>
  textsOf(name, source, true)
    .map((text) => text.trim().replace(/\s+/gu, ' '))
    .filter((text) => isRead(text) && OURS.test(text));

describe('the words of the trade', () => {
  it('are nowhere on the site but where they are still to go', () => {
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .map((name) => name.replaceAll('\\', '/'))
      .filter((name) => /\.(svelte|ts)$/u.test(name))
      .filter(
        (name) =>
          !/\.test\.ts$|\/generated\/|TestHost|TestRows|texts-of|fixture|\/fake-/u.test(
            name,
          ) && !NOT_SHOWN.test(name),
      );
    expect(files.length).toBeGreaterThan(300);
    const more = files.flatMap((name) => {
      const texts = found(name, readFileSync(resolve(root, name), 'utf8'));
      return texts.length > (STILL[name] ?? 0)
        ? [`${name} (${STILL[name] ?? 0} allowed): ${texts.join(' | ')}`]
        : [];
    });
    expect(more).toEqual([]);
  }, 30_000);

  it('are found in what a member reads, and not in the code', () => {
    const page = `<!-- catalogue --><script lang="ts">
      import { batch } from './batch jobs';
      const said = 'Typeahead is off.', key = 'session';
    </script>
    <p class="canonical list" title="No session">Metric</p>
    <button>Retry</button>`;
    expect(found('a.svelte', page).sort()).toEqual(
      ['Metric', 'No session', 'Retry', 'Typeahead is off.'].sort(),
    );
  });
});
