// What the plan page does with files and with Raven Colonial: the plan saved
// as a file and read from one, a Raven layout read from a file or asked of
// Raven itself, and the plan written into Raven's own record of the system.
//
// The page lends its plan and what it says to the reader (PlanPage, below).
// Everything here asks before it replaces the plan, and replaces it as one
// change, so that Undo takes it back.
import { tick } from 'svelte';
import type { PlanBodiesV1, PlanFacilityV1 } from '$lib/api';
import { ask } from '$lib/components/kit/ask';
import type { Id64 } from '$lib/domain/id64';
import {
  exportPlan,
  importPlan,
  MAX_IMPORT_BYTES,
  rejectInvalidLocations,
  replacePlan,
  unplaceMissingLocations,
  type PlannerModel,
} from './model';
import { counted } from '$lib/words/figures';
import { lateParts } from './late-parts';

/** The way back from a question about the whole plan. */
const KEEP = 'Keep my plan';

/** The plan page, as far as its files need it. Everything is read when it is
 * asked for, so the page gives these as getters. */
export interface PlanPage {
  readonly systemId: Id64;
  readonly systemName: string;
  /** Whether the system's real name is known (not "System <id>"). */
  readonly nameKnown: boolean;
  readonly model: PlannerModel;
  /** The system's bodies, and what can be built: undefined until read. */
  readonly bodies: PlanBodiesV1 | undefined;
  readonly facilities: PlanFacilityV1[] | undefined;
  /** False once the member has left the page. */
  readonly open: boolean;
  isPort(facilityId: string): boolean;
  change(
    action: (current: PlannerModel) => PlannerModel,
    label: string,
  ): boolean;
  closeMore(): void;
  /** Said to a screen reader. */
  say(text: string): void;
  /** The page's error line; empty takes it away. */
  fail(text: string): void;
}

type RavenCode = NonNullable<typeof lateParts.here>;

/** What Undo calls an import from Raven Colonial. */
export const RAVEN_IMPORTED = 'Plan imported from Raven Colonial';

export interface PlanFiles {
  /** Raven Colonial is being asked. */
  readonly busy: boolean;
  /** What the last "Download for Raven Colonial" saved, and what it left out. */
  readonly note: string;
  /** What to look at after an import from Raven. */
  readonly notes: { code: string; detail: string }[];
  dismissNotes(): void;
  download(): void;
  downloadForRaven(): Promise<void>;
  upload(event: Event): Promise<void>;
  uploadRaven(event: Event): Promise<void>;
  fetchRaven(): Promise<void>;
}

export function createPlanFiles(page: PlanPage): PlanFiles {
  let busy = $state(false);
  let note = $state('');
  let notes = $state<{ code: string; detail: string }[]>([]);

  function saveFile(name: string, text: string): void {
    const url = URL.createObjectURL(
      new Blob([text], { type: 'application/json' }),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function download(): void {
    saveFile(`colony-plan-DRAFT-${page.systemId}.json`, exportPlan(page.model));
  }
  /** What reads and writes Raven's layouts, fetched for the first press.
   * None when it cannot be had: the page has then said so. */
  async function ravenCode(): Promise<RavenCode | null> {
    if (!lateParts.here) await lateParts.wanted();
    return lateParts.here ?? null;
  }
  /** "Download for Raven Colonial": Raven's own record of this system, asked
   * for once, with the plan's builds written into it (raven-export.ts). */
  async function downloadForRaven(): Promise<void> {
    page.closeMore();
    if (busy || !page.bodies) return;
    const data = page.bodies;
    busy = true;
    page.fail('');
    note = '';
    const code = await ravenCode();
    if (!code || !page.open) {
      busy = false;
      return;
    }
    try {
      const text = await code.fetchRavenLayout(page.systemId);
      if (!page.open) return;
      const result = code.planToRaven(
        page.model,
        data,
        code.readRavenRecord(text, page.systemId),
        Date.now(),
      );
      // The line says what is left out before the file is saved.
      note = code.ravenExportNote(result);
      page.say(note);
      await tick();
      if (!page.open || !result.written) return;
      saveFile(
        code.ravenFileName(page.nameKnown ? page.systemName : page.systemId),
        result.text,
      );
    } catch (error) {
      if (page.open) page.fail(code.ravenExportError(error));
    } finally {
      busy = false;
    }
  }
  async function upload(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      if (file.size > MAX_IMPORT_BYTES)
        throw new Error('Plan files must be no larger than 2 MB.');
      const text = await file.text();
      if (!page.open) return;
      // Validate the entire file before presenting a replacement confirmation.
      let candidate = importPlan(text, page.systemId, {
        confirmOtherSystem: true,
      });
      const source = (JSON.parse(text) as { system_id64: string }).system_id64;
      if (!page.bodies)
        throw new Error(
          'Wait for the system bodies to load before importing a plan.',
        );
      if (candidate.sites[0] && !page.isPort(candidate.sites[0].facility_id))
        throw new Error(
          "This plan's first site is not a port, so it cannot be the Primary Port.",
        );
      if (source !== page.systemId) {
        const agreed = await ask({
          title: `Import its sites and slot counts into ${page.systemName}?`,
          words: `This file belongs to system ${source}. Sites on a body that is not here become Unplaced. A finished Primary Port without a body here can be changed until you give it one.`,
          yes: 'Import it',
          no: KEEP,
        });
        if (!agreed || !page.open || !page.bodies) return;
        candidate = unplaceMissingLocations(candidate, page.bodies);
      }
      rejectInvalidLocations(candidate, page.bodies);
      replacePlan(page.model, candidate);
      const agreed = await ask({
        title: `Replace this plan with ${counted(candidate.sites.length, 'imported site')}?`,
        words: 'Its slot counts are replaced too. Older plan items are kept.',
        yes: 'Replace it',
        no: KEEP,
      });
      if (!agreed || !page.open) return;
      page.change(
        (current) => replacePlan(current, candidate),
        'Plan imported from a file',
      );
    } catch (error) {
      page.fail(
        error instanceof Error
          ? error.message
          : 'The plan file could not be read.',
      );
    }
  }
  async function uploadRaven(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      if (file.size > MAX_IMPORT_BYTES)
        throw new Error('Plan files must be no larger than 2 MB.');
      const text = await file.text();
      const code = await ravenCode();
      if (!code || !page.open) return;
      await applyRaven(code, code.keepId64Digits(text), 'This file');
    } catch (error) {
      page.fail(
        error instanceof Error
          ? error.message
          : 'The Raven layout file could not be read.',
      );
    }
  }
  /** Import from Raven: asks Raven Colonial for this system, with no file. */
  async function fetchRaven(): Promise<void> {
    page.closeMore();
    if (busy) return;
    busy = true;
    page.fail('');
    const code = await ravenCode();
    if (!code || !page.open) {
      busy = false;
      return;
    }
    try {
      const text = await code.fetchRavenLayout(page.systemId);
      if (!page.open) return;
      await applyRaven(code, text, "Raven Colonial's answer");
    } catch (error) {
      if (page.open)
        page.fail(
          error instanceof Error
            ? error.message
            : 'Raven Colonial could not be read.',
        );
    } finally {
      busy = false;
    }
  }
  /** Checks a Raven layout's text, asks before replacing, and applies it.
   * ``what`` names where the text came from, for the messages. */
  async function applyRaven(
    code: RavenCode,
    text: string,
    what: string,
  ): Promise<void> {
    let raw: unknown;
    try {
      raw = JSON.parse(text, (key: string, value: unknown) => {
        // Reject rounded numeric identifiers at the boundary. A system's
        // number has already been quoted (keepId64Digits); string
        // identifiers keep their exact digits through JSON decoding.
        if (
          ['id64', 'id', 'num', 'bodyNum'].includes(key) &&
          typeof value === 'number' &&
          !Number.isSafeInteger(value)
        )
          throw new Error(
            `This Raven layout contains a numeric ${key} that is not a safe integer; its exact digits cannot be imported. Use a string for a large system or site id.`,
          );
        return value;
      });
    } catch (error) {
      if (error instanceof SyntaxError)
        throw new Error(`${what} is not a Raven Colonial layout.`);
      throw error;
    }
    const result = code.parseRavenLayout(raw);
    if (!result.ok || !result.system)
      throw new Error(
        result.errors[0]?.detail ?? `${what} is not a Raven Colonial layout.`,
      );
    if (!page.bodies)
      throw new Error(
        'Wait for the system bodies to load before importing a plan.',
      );
    if (result.system.id64 !== page.systemId)
      throw new Error(
        `This Raven layout is for ${result.system.name} (${result.system.id64}). Open that system's planner to import it.`,
      );
    if (!page.facilities)
      throw new Error(
        'Plan is still loading. Import the Raven layout again in a moment.',
      );
    const { model: candidate, warnings } = code.ravenToPlannerModel(
      result,
      page.bodies,
      page.facilities,
      page.model,
    );
    if (candidate.sites.length === 0)
      throw new Error('Raven Colonial has no sites for this system yet.');
    if (candidate.sites[0] && !page.isPort(candidate.sites[0].facility_id))
      throw new Error(
        "This plan's first site is not a port, so it cannot be the Primary Port.",
      );
    rejectInvalidLocations(candidate, page.bodies);
    // Before the question: nobody is asked to say yes to what cannot be done.
    replacePlan(page.model, candidate);
    const count = candidate.sites.length;
    const unplaced = candidate.sites.filter(
      (site) => site.body_ref === null,
    ).length;
    const agreed = await ask({
      title: `Replace this plan with ${counted(count, 'site')} from Raven Colonial?`,
      words: `Its slot counts are replaced too. ${unplaced} will be Unplaced and ${warnings.length} ${warnings.length === 1 ? 'item needs' : 'items need'} checking. The first site becomes the Primary Port.`,
      yes: 'Replace it',
      no: KEEP,
    });
    if (!agreed || !page.open) return;
    if (
      !page.change((current) => replacePlan(current, candidate), RAVEN_IMPORTED)
    )
      return;
    notes = warnings;
    await tick();
    if (page.open)
      page.say(`${counted(count, 'site')} imported from Raven Colonial.`);
  }

  return {
    get busy() {
      return busy;
    },
    get note() {
      return note;
    },
    get notes() {
      return notes;
    },
    dismissNotes() {
      notes = [];
    },
    download,
    downloadForRaven,
    upload,
    uploadRaven,
    fetchRaven,
  };
}
