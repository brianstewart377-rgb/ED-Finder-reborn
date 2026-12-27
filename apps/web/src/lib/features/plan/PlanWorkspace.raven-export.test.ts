// "Download for Raven Colonial" in the page's More menu, on a real system,
// its real plan and Raven Colonial's own record of it (raven-system-real.json,
// with nothing in it that names a person). What goes into the file is tested
// in raven-export.test.ts; this is the page around it.
import { Blob as NativeBlob } from 'node:buffer';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ask } from '$lib/components/kit/ask';
import {
  evaluateV3Plan,
  getHaul,
  getHaulSites,
  getPlanSystem,
  getV3PlanCatalogue,
  listV3PlanBodies,
  type PlanBodiesV1,
  type PlanEvaluationV1,
  type PlanFacilityV1,
} from '$lib/api';
import { queryClient } from '$lib/api/query';
import { auth, type AuthState } from '$lib/auth/auth';
import { colonyProjects } from '$lib/persistence/stores';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import ravenReal from './__fixtures__/raven-system-real.json';
import {
  plannerToRecord,
  recordToPlanner,
  type PlannerModel,
  type PlannerSite,
} from './model';
import { RAVEN_API } from './raven-fetch';
import { RAVEN_EXPORT_NO_SYSTEM } from './raven-export';

vi.mock('$lib/components/kit/ask', () => ({ ask: vi.fn() }));
beforeEach(() => void vi.mocked(ask).mockReset());
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  // Who runs the system is another matter (security-note.test.ts).
  getSystemFactions: vi.fn(() => new Promise(() => {})),
  evaluateV3Plan: vi.fn(),
  getCanClaim: vi.fn(async () => []),
  getHaul: vi.fn(),
  getHaulSites: vi.fn(),
  getPlanSystem: vi.fn(),
  getV3PlanCatalogue: vi.fn(),
  listV3PlanBodies: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const SYSTEM = real.bodies.system_id64;
const NAME = real.system_name;
const model: PlannerModel = {
  system_id64: SYSTEM,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};
const DOWNLOAD = 'Download for Raven Colonial';
// Each test renders the whole page for a real fifty-site plan: the default
// five seconds is too short on CI.
const HEAVY = 20_000;

function seed(plan: PlannerModel) {
  const record = plannerToRecord(plan, undefined, { systemName: NAME });
  colonyProjects.set({
    version: 3,
    state: { projects: { [record.id]: record } },
  });
}

/** Raven Colonial's site, answering with `status` and `text`. */
function ravenSite(status: number, text = '') {
  const fetcher = vi.fn(async () => ({
    status,
    ok: status >= 200 && status < 300,
    text: async () => text,
  }));
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

/** What the page saves: each file's name and its Blob, and what the page
 * said about it at the moment it was saved. */
function saves() {
  vi.stubGlobal('Blob', NativeBlob);
  const createObjectURL = vi.fn<(blob: Blob | MediaSource) => string>(
    () => 'blob:raven',
  );
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = vi.fn();
    },
  );
  const files: { name: string; note: string | null }[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    files.push({
      name: this.download,
      note:
        document.querySelector('[data-testid="plan-raven-note"]')
          ?.textContent ?? null,
    });
  });
  return {
    files,
    async text(index = 0) {
      const blob = createObjectURL.mock.calls[index][0];
      if (!(blob instanceof NativeBlob)) throw new Error('Expected a Blob');
      expect(blob.type).toBe('application/json');
      return blob.text();
    },
    createObjectURL,
  };
}

async function openPage() {
  render(PlanWorkspaceTestHost, { systemId: SYSTEM });
  await screen.findAllByRole('region', { name: 'System layout' });
}

async function openMore(): Promise<HTMLDetailsElement> {
  const menu = document.querySelector<HTMLDetailsElement>('.plan-more')!;
  await fireEvent.click(menu.querySelector('summary')!);
  // The browser says a <details> opened a moment after it opens.
  await new Promise((resolve) => setTimeout(resolve, 0));
  return menu;
}

beforeEach(() => {
  localStorage.clear();
  colonyProjects.hydrate();
  queryClient.clear();
  seed(model);
  vi.mocked(getV3PlanCatalogue).mockResolvedValue({
    rulebook_release: 'test',
    facilities: real.facilities as PlanFacilityV1[],
  });
  vi.mocked(listV3PlanBodies).mockResolvedValue(
    real.bodies as unknown as PlanBodiesV1,
  );
  vi.mocked(getPlanSystem).mockResolvedValue({
    name: NAME,
  } as Awaited<ReturnType<typeof getPlanSystem>>);
  vi.mocked(evaluateV3Plan).mockResolvedValue(
    evaluated.answer as PlanEvaluationV1,
  );
  vi.mocked(getHaulSites).mockResolvedValue({ sites: [] });
  vi.mocked(getHaul).mockReturnValue(new Promise(() => {}));
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated: false,
    loading: false,
    user: null,
    ownerClaimAvailable: false,
    error: null,
  });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it(
  'asks Raven Colonial once and saves its record with the plan in it, saying first what was left out',
  async () => {
    // Raven's site writes the system's number as a JSON number.
    const fetcher = ravenSite(200, JSON.stringify(ravenReal));
    const saved = saves();
    await openPage();
    const menu = await openMore();
    const item = within(menu).getByRole('button', { name: DOWNLOAD });
    expect(item).toBeEnabled();
    item.focus();
    await fireEvent.click(item);
    await waitFor(() => expect(saved.files).toHaveLength(1));

    expect(fetcher).toHaveBeenCalledOnce();
    const [url, options] = fetcher.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(`${RAVEN_API}/api/v2/system/${SYSTEM}`);
    // Nothing of the member's goes to Raven Colonial with the question.
    expect(options.credentials).toBe('omit');

    expect(saved.files[0].name).toBe(`ed-finder_${NAME}_plan.json`);
    // The line was on the page before the file was saved.
    expect(saved.files[0].note).toContain('1 build left out: demolished.');
    const note = screen.getByTestId('plan-raven-note');
    expect(note).toHaveTextContent(
      'Saved for Raven Colonial: 49 builds. On Raven Colonial open the system, press the pencil (“Edit system data”), then Restore, and Save there once it looks right. 1 build left out: demolished.',
    );

    const text = await saved.text();
    expect(text).toContain(`"id64": ${SYSTEM},`);
    const file = JSON.parse(text) as typeof ravenReal;
    expect(file.bodies).toEqual(ravenReal.bodies);
    expect(file.sites.map((site) => site.id)).toEqual(
      [
        ...ravenReal.sites.filter((site) => site.status !== 'demolish'),
        ...ravenReal.sites.filter((site) => site.status === 'demolish'),
      ].map((site) => site.id),
    );
    expect(file.idxCalcLimit).toBe(49);
    // A screen reader hears the same line.
    expect(
      document.querySelector('main > p.plan-sr-only[aria-live="polite"]'),
    ).toHaveTextContent(note.textContent!.trim());

    // The menu shut, and focus went back to More.
    expect(menu.open).toBe(false);
    expect(menu.querySelector('summary')).toHaveFocus();
    expect(item).toBeEnabled();
  },
  HEAVY,
);

it(
  'says so, and saves nothing, when Raven Colonial has nothing for the system',
  async () => {
    ravenSite(404);
    const saved = saves();
    await openPage();
    const menu = await openMore();
    await fireEvent.click(within(menu).getByRole('button', { name: DOWNLOAD }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      RAVEN_EXPORT_NO_SYSTEM,
    );
    expect(saved.createObjectURL).not.toHaveBeenCalled();
    expect(screen.queryByTestId('plan-raven-note')).toBeNull();
    // It can be pressed again.
    await openMore();
    expect(within(menu).getByRole('button', { name: DOWNLOAD })).toBeEnabled();
  },
  HEAVY,
);

it(
  'is not offered for an empty plan, and says on its button what to do with the file',
  async () => {
    const fetcher = ravenSite(200, JSON.stringify(ravenReal));
    seed({ ...model, sites: [] });
    await openPage();
    const menu = await openMore();
    const button = within(menu).getByRole('button', { name: DOWNLOAD });
    expect(button).toBeDisabled();
    expect(button.title).toBe(
      'Save this plan as a file. On Raven, press the pencil, then Restore.',
    );
    expect(fetcher).not.toHaveBeenCalled();
  },
  HEAVY,
);

it(
  'Import from Raven goes over a plan made here whose first port is finished, and keeps that port',
  async () => {
    ravenSite(200, JSON.stringify(ravenReal));
    vi.mocked(ask).mockResolvedValue(true);
    expect(model.sites[0].status).toBe('complete');
    await openPage();
    const menu = await openMore();
    await fireEvent.click(
      within(menu).getByRole('button', { name: 'Import from Raven' }),
    );
    expect(
      await screen.findByText('50 sites imported from Raven Colonial.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    const [record] = Object.values(get(colonyProjects).value.state.projects);
    const [port, second] = recordToPlanner(record).sites;
    expect(port).toMatchObject({
      site_id: model.sites[0].site_id,
      name: 'Raven site 1',
      status: 'complete',
    });
    expect(second).toMatchObject({ site_id: model.sites[1].site_id });
  },
  HEAVY,
);
