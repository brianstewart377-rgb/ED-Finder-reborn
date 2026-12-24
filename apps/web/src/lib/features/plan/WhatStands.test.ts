// "Start from what stands here" on the Plan page: the offer, the panel with
// what has to be said, one press that puts it all in, and one Undo that takes
// it all out. The page is the real one, with the real system of the plan
// beside this file and the colony the site answers for it (standing.json; see
// what-stands.test.ts).
import axe from 'axe-core';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  evaluateV3Plan,
  getHaul,
  getHaulSites,
  getHaulStanding,
  getPlanCargoFigures,
  getPlanSystem,
  getV3PlanCatalogue,
  listV3PlanBodies,
  type HaulSitesAnswer,
  type PlanBodiesV1,
  type PlanFacilityV1,
  type StandingHere,
} from '$lib/api';
import { queryClient } from '$lib/api/query';
import { auth, type AuthState } from '$lib/auth/auth';
import { cargoFigures } from '$lib/features/haul/__fixtures__/plans';
import { colonyProjects } from '$lib/persistence/stores';
import standing from '../../../../cypress/fixtures/journeys/haul/standing.json';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import real from './__fixtures__/plan-propose-real.json';
import {
  plannerToRecord,
  recordToPlanner,
  type PlannerModel,
  type PlannerSite,
} from './model';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  evaluateV3Plan: vi.fn(),
  getHaul: vi.fn(),
  getHaulSites: vi.fn(),
  getHaulStanding: vi.fn(),
  getPlanCargoFigures: vi.fn(),
  getPlanSystem: vi.fn(),
  getV3PlanCatalogue: vi.fn(),
  listV3PlanBodies: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const SYSTEM = real.bodies.system_id64;
const HEAVY = 20_000;
const claims = [
  {
    system_id64: SYSTEM,
    system_name: real.system_name,
    claimed_at: '2026-03-01T12:00:00Z',
  },
];

function signIn(authenticated: boolean): void {
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated,
    loading: false,
    user: authenticated
      ? { account_id: 'account-one', commander_name: null, is_owner: false }
      : null,
    ownerClaimAvailable: false,
    error: null,
  });
}
function keep(sites: PlannerSite[]): void {
  const model: PlannerModel = { system_id64: SYSTEM, sites, slots: {} };
  const record = plannerToRecord(model);
  colonyProjects.set({
    version: 3,
    state: { projects: { [record.id]: record } },
  });
}
const saved = (): PlannerSite[] => {
  const [record] = Object.values(get(colonyProjects).value.state.projects);
  return record ? recordToPlanner(record).sites : [];
};
const links = () =>
  JSON.parse(localStorage.getItem('edfinder.plan.joined-sites') ?? '{}');

beforeEach(() => {
  localStorage.clear();
  colonyProjects.hydrate();
  queryClient.clear();
  vi.mocked(getV3PlanCatalogue).mockResolvedValue({
    rulebook_release: 'test',
    facilities: real.facilities as PlanFacilityV1[],
  });
  vi.mocked(listV3PlanBodies).mockResolvedValue(real.bodies as PlanBodiesV1);
  vi.mocked(getPlanSystem).mockResolvedValue({
    name: real.system_name,
  } as Awaited<ReturnType<typeof getPlanSystem>>);
  vi.mocked(evaluateV3Plan).mockReturnValue(new Promise(() => {}));
  vi.mocked(getHaul).mockReturnValue(new Promise(() => {}));
  vi.mocked(getHaulSites).mockResolvedValue({
    sites: [],
    claims,
  } as unknown as HaulSitesAnswer);
  vi.mocked(getHaulStanding)
    .mockClear()
    .mockResolvedValue(standing as StandingHere);
  vi.mocked(getPlanCargoFigures).mockResolvedValue(cargoFigures());
  signIn(true);
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
});

const row = (panel: HTMLElement, name: string) =>
  within(panel).getByRole('listitem', { name });

async function openTheList(): Promise<HTMLElement> {
  await fireEvent.click(await screen.findByTestId('plan-standing-open'));
  return screen.getByTestId('plan-panel-standing');
}

describe('an own colony with no plan yet', () => {
  it(
    'offers what stands there first, and asks what the game does not say',
    async () => {
      render(PlanWorkspaceTestHost, { systemId: SYSTEM });
      const offer = await screen.findByTestId('plan-standing');
      expect(offer).toHaveTextContent(
        '12 finished builds and 2 being built. You only say what the game does not.',
      );
      const panel = await openTheList();
      expect(panel).toBeVisible();
      expect(panel).toHaveTextContent('12 need a word from you');
      expect(within(panel).queryByTestId('plan-standing-raven')).toBeNull();
      // Known by its type, so only its body is asked, the likely ones first.
      const coriolis = row(panel, 'Test Port 1');
      expect(coriolis).toHaveTextContent('Finished, in orbit, 111 ls from');
      expect(coriolis).toHaveTextContent('Coriolis');
      expect(
        within(coriolis).queryByRole('combobox', { name: 'What is it?' }),
      ).toBeNull();
      const where = within(coriolis).getByRole('combobox', {
        name: 'Which body does it circle?',
      }) as HTMLSelectElement;
      expect(where.value).toBe('');
      expect([...where.options].slice(0, 3).map((one) => one.text)).toEqual([
        "I don't know yet",
        '8, 110 ls',
        '7, 111 ls',
      ]);
      // On the ground and in orbit apart.
      const heading = (name: string) =>
        within(panel).getByRole('list', { name });
      expect(heading('On the ground (4)')).toBeVisible();
      expect(heading('In orbit (7)')).toContainElement(coriolis);
      const settlement = row(panel, 'Test Port 4');
      expect(settlement).toHaveTextContent('On body 3');
      expect(
        within(settlement).getByRole('combobox', { name: 'What is it?' }),
      ).toHaveValue('');
      // Looking changes nothing.
      expect(saved()).toEqual([]);
      expect(links()).toEqual({});
      const result = await axe.run(panel, {
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(result.violations.map(({ id }) => id)).toEqual([]);
    },
    HEAVY,
  );

  it(
    'says one body for several builds at once, and lets a likely one be changed',
    async () => {
      render(PlanWorkspaceTestHost, { systemId: SYSTEM });
      const panel = await openTheList();
      const tick = async (name: string) =>
        fireEvent.click(
          within(row(panel, name)).getByRole('checkbox', { name }),
        );
      const together = () =>
        within(panel).queryByTestId(
          'plan-standing-together',
        ) as HTMLSelectElement | null;
      expect(together()).toBeNull();
      await tick('Test Site 13');
      await tick('Test Site 18');
      expect(panel).toHaveTextContent('2 ticked: they are on');
      const [likely, others] = together()!.querySelectorAll('optgroup');
      expect(likely.label).toBe('Likely for all of them');
      expect(likely.children).toHaveLength(7);
      const moon = [...likely.children].find((one) =>
        one.textContent.startsWith('10 a,'),
      ) as HTMLOptionElement;
      // One on the ground with them: only where a ship can land.
      await tick('Test Site 6');
      expect(together()!.querySelector('optgroup')).toBeNull();
      expect(together()).toHaveTextContent('14 b,');
      await tick('Test Site 6');
      expect(others.children.length).toBeGreaterThan(20);
      await fireEvent.change(together()!, { target: { value: moon.value } });
      expect(together()).toBeNull();
      expect(panel).toHaveTextContent('2 are on body 10 a now.');
      for (const name of ['Test Site 13', 'Test Site 18'])
        expect(
          within(row(panel, name)).getByRole('combobox', {
            name: 'Which body does it circle?',
          }),
        ).toHaveValue(moon.value);
      // The one chosen beforehand is marked, and can be another.
      await fireEvent.click(within(panel).getByText('2 are known'));
      const guessed = panel.querySelector<HTMLElement>(
        '[data-standing-row="game:3960000009"]',
      )!;
      expect(guessed).toHaveTextContent('Likely');
      expect(panel).toHaveTextContent('One goes in on its likely body.');
      const which = within(guessed).getByRole('combobox');
      const { value } = which as HTMLSelectElement;
      expect((which as HTMLSelectElement).selectedOptions[0].text).toMatch(
        /^4, /u,
      );
      await fireEvent.change(which, { target: { value: moon.value } });
      expect(guessed.querySelector('.kit-badge')).toBeNull();
      expect(panel).not.toHaveTextContent('likely body');
      await fireEvent.change(which, { target: { value } });

      await fireEvent.click(within(panel).getByTestId('plan-standing-put'));
      await waitFor(() => expect(saved().length).toBeGreaterThan(0));
      const at = (name: string) =>
        saved().find((one) => one.name === name)?.body_ref;
      expect([at('Test Site 13'), at('Test Site 9')]).toEqual([
        moon.value,
        value,
      ]);
      await fireEvent.click(screen.getByRole('button', { name: /^Undo/ }));
      await waitFor(() => expect(saved()).toEqual([]));
    },
    HEAVY,
  );

  it(
    'says that Raven Colonial knows the bodies, where many are not known',
    async () => {
      const [one] = standing.builds.filter(
        ({ name }) => name === 'Test Site 6',
      );
      const many = (count: number) =>
        ({
          ...standing,
          builds: Array.from({ length: count }, (_, place) => ({
            ...one,
            site_id: 4344000100 + place,
            name: `Test Site ${100 + place}`,
          })),
        }) as StandingHere;
      vi.mocked(getHaulStanding).mockResolvedValue(many(8));
      render(PlanWorkspaceTestHost, { systemId: SYSTEM });
      expect(
        within(await openTheList()).queryByTestId('plan-standing-raven'),
      ).toBeNull();
      cleanup();
      queryClient.clear();
      vi.mocked(getHaulStanding).mockResolvedValue(many(9));
      const asked = vi.fn().mockReturnValue(new Promise(() => {}));
      vi.stubGlobal('fetch', asked);
      render(PlanWorkspaceTestHost, { systemId: SYSTEM });
      const panel = await openTheList();
      const raven = within(panel).getByTestId('plan-standing-raven');
      expect(raven).toHaveTextContent(
        'The game does not say which body 9 of these are on. If this system is on Raven Colonial, import that first: it knows them. Then what is missing here is added.',
      );
      await fireEvent.click(
        within(raven).getByRole('button', { name: 'Import from Raven' }),
      );
      expect(panel).not.toBeVisible();
      expect(screen.getByTestId('plan-start-raven')).toHaveTextContent(
        'Asking Raven Colonial',
      );
      vi.unstubAllGlobals();
    },
    HEAVY,
  );

  it(
    'says that more has been built since they opened the list, and changes nothing before they press',
    async () => {
      const MINUTE = 60_000;
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const asked = vi.mocked(getHaulStanding).mock.calls;
        const comeBack = async (minutes: number) => {
          vi.setSystemTime(Date.now() + minutes * MINUTE);
          document.dispatchEvent(
            new Event('visibilitychange', { bubbles: true }),
          );
          await new Promise((done) => setTimeout(done, 20));
        };
        render(PlanWorkspaceTestHost, { systemId: SYSTEM });
        const panel = await openTheList();
        const where = (name: string) =>
          within(row(panel, name)).getByRole('combobox', {
            name: 'Which body does it circle?',
          }) as HTMLSelectElement;
        const body = where('Test Port 1').options[1].value;
        await fireEvent.change(where('Test Port 1'), {
          target: { value: body },
        });
        const names = () =>
          within(panel)
            .getAllByRole('listitem')
            .map((one) => one.getAttribute('data-standing-row'));
        const before = names();
        // One of the two being built is finished, and there is a new site.
        const newer = {
          ...standing,
          builds: [
            ...standing.builds.map((one) =>
              one.name === 'Test Site 13' ? { ...one, finished: true } : one,
            ),
            {
              ...standing.builds.find(({ name }) => name === 'Test Site 15')!,
              site_id: 3960000099,
              name: 'Test Site 99',
            },
          ],
        } as StandingHere;
        vi.mocked(getHaulStanding).mockResolvedValue(newer);
        await comeBack(9);
        expect(asked).toHaveLength(1);
        await comeBack(2);
        expect(asked).toHaveLength(2);
        const line = await within(panel).findByTestId('plan-standing-since');
        expect(line).toHaveTextContent(
          '1 more has been built since, and 1 started. Show',
        );
        expect(names()).toEqual(before);
        expect(where('Test Port 1')).toHaveValue(body);
        // Shut and open: it is still the list they began.
        const key = () => screen.getByTestId('plan-standing-open');
        await fireEvent.click(key());
        expect(screen.getByTestId('plan-standing')).toHaveTextContent(
          '1 more has been built since, and 1 started.',
        );
        await fireEvent.click(key());
        expect(names()).toEqual(before);
        await fireEvent.click(
          within(line).getByRole('button', { name: 'Show' }),
        );
        expect(within(panel).queryByTestId('plan-standing-since')).toBeNull();
        expect(names()).toContain('game:3960000099');
        await waitFor(() =>
          expect(panel).toContainElement(document.activeElement as HTMLElement),
        );
        expect(row(panel, 'Test Site 13')).toHaveTextContent('Finished');
        // What they had said is still said.
        expect(where('Test Port 1')).toHaveValue(body);
        // Nothing new: nothing is said.
        vi.mocked(getHaulStanding).mockResolvedValue(structuredClone(newer));
        await comeBack(11);
        expect(asked).toHaveLength(3);
        expect(within(panel).queryByTestId('plan-standing-since')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    },
    HEAVY,
  );

  it(
    'shows what is new by itself while the list has not been opened',
    async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        render(PlanWorkspaceTestHost, { systemId: SYSTEM });
        const offer = await screen.findByTestId('plan-standing');
        vi.mocked(getHaulStanding).mockResolvedValue({
          ...standing,
          builds: standing.builds.map((one) => ({ ...one, finished: true })),
        } as StandingHere);
        vi.setSystemTime(Date.now() + 11 * 60_000);
        document.dispatchEvent(
          new Event('visibilitychange', { bubbles: true }),
        );
        await waitFor(() =>
          expect(offer).toHaveTextContent('14 finished builds.'),
        );
      } finally {
        vi.useRealTimers();
      }
    },
    HEAVY,
  );

  it(
    'puts in what is known and said in one press, and takes all of it out with one Undo',
    async () => {
      render(PlanWorkspaceTestHost, { systemId: SYSTEM });
      const panel = await openTheList();
      const put = within(panel).getByTestId('plan-standing-put');
      const before = Number(/\d+/u.exec(put.textContent ?? '')?.[0]);
      // The first port is known, and not yet what it is. Left out, the plan
      // needs another: the oldest is first in the list.
      const first = () =>
        within(panel).queryByRole('combobox', {
          name: 'Which was the first port here?',
        }) as HTMLSelectElement | null;
      expect(panel).toHaveTextContent(
        'Your first port, Test Site 1, is left out until you say what it is.',
      );
      expect(first()).toBeNull();
      await fireEvent.click(
        within(row(panel, 'Test Site 1')).getByRole('checkbox', {
          name: 'Leave it out for now',
        }),
      );
      expect([...first()!.options].map((one) => one.text)).toEqual([
        'Test Port 1',
        'Test Port 3',
      ]);
      await fireEvent.change(first()!, {
        target: { value: first()!.options[1].value },
      });
      const settlement = row(panel, 'Test Port 4');
      await fireEvent.change(
        within(settlement).getByRole('combobox', { name: 'What is it?' }),
        { target: { value: 'surface_settlement_industrial_t1_m' } },
      );
      const coriolis = row(panel, 'Test Port 1');
      const where = within(coriolis).getByRole('combobox', {
        name: 'Which body does it circle?',
      }) as HTMLSelectElement;
      await fireEvent.change(where, {
        target: { value: where.options[1].value },
      });
      await fireEvent.click(
        within(row(panel, 'Test Port 3')).getByRole('checkbox', {
          name: 'Leave it out for now',
        }),
      );
      // One more was said, and one was left out: it is not the first port now.
      expect(first()).toBeNull();
      expect(put).toHaveTextContent(`Put ${before} builds in the plan`);
      expect(saved()).toEqual([]);
      await fireEvent.click(put);
      await waitFor(() => expect(saved()).toHaveLength(before));
      expect(panel).not.toBeVisible();
      const sites = saved();
      const step = (name: string) => sites.find((one) => one.name === name);
      expect(sites[0].name).toBe('Test Port 1');
      expect(step('Test Port 1')).toMatchObject({
        facility_id: 'coriolis_station',
        body_ref: where.options[1].value,
        status: 'complete',
      });
      expect(step('Test Port 4')).toMatchObject({
        facility_id: 'surface_settlement_industrial_t1_m',
        slot_kind: 'surface',
      });
      expect(step('Test Port 3')).toBeUndefined();
      expect(step('Test Site 6')).toMatchObject({
        facility_id: 'refinery',
        body_ref: null,
      });
      expect(links()).toMatchObject({ '4344000006': 'game:4344000006' });
      const done = screen.getByTestId('plan-standing-done');
      expect(done).toHaveTextContent(
        `${before} builds from the game are in the plan. Undo takes them out again.`,
      );
      // The focus is not lost with the button that opened the panel.
      await waitFor(() =>
        expect(
          within(done).getByRole('button', { name: 'Got it' }),
        ).toHaveFocus(),
      );

      await fireEvent.click(screen.getByRole('button', { name: /^Undo/ }));
      await waitFor(() => expect(saved()).toEqual([]));
      expect(links()).toEqual({});
      expect(await screen.findByTestId('plan-standing')).toHaveTextContent(
        '12 finished builds and 2 being built.',
      );
    },
    HEAVY,
  );

  it(
    'asks which port a colonisation ship with no name became, and never makes two of it',
    async () => {
      const [ship, ...rest] = standing.builds;
      const port = {
        ...rest.find(({ name }) => name === 'Test Port 1')!,
        kind: 'Outpost',
      };
      vi.mocked(getHaulStanding).mockResolvedValue({
        ...standing,
        builds: [{ ...ship, name: null }, port],
      } as StandingHere);
      render(PlanWorkspaceTestHost, { systemId: SYSTEM });
      const panel = await openTheList();
      const which = () =>
        within(row(panel, 'Your colonisation ship')).getByRole('combobox', {
          name: 'Which port did it become?',
        }) as HTMLSelectElement;
      expect([...which().options].map((one) => one.text)).toEqual([
        'Test Port 1',
        'None of these',
      ]);
      expect(which().selectedOptions[0].text).toBe('Test Port 1');
      expect(within(panel).getAllByRole('listitem')).toHaveLength(1);
      // None of these: the two are two builds, and the ship is the first port.
      await fireEvent.change(which(), { target: { value: 'none' } });
      expect(within(panel).getAllByRole('listitem')).toHaveLength(2);
      expect(row(panel, 'Test Port 1')).toBeVisible();
      await fireEvent.change(which(), {
        target: { value: which().options[0].value },
      });
      const result = await axe.run(panel, {
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(result.violations.map(({ id }) => id)).toEqual([]);
      const kind = within(panel).queryByRole('combobox', {
        name: 'What is it?',
      }) as HTMLSelectElement | null;
      if (kind)
        await fireEvent.change(kind, {
          target: { value: kind.options[1].value },
        });
      await fireEvent.click(within(panel).getByTestId('plan-standing-put'));
      await waitFor(() => expect(saved()).toHaveLength(1));
      const [step] = saved();
      expect(step).toMatchObject({ name: 'Test Port 1', status: 'complete' });
      expect(links()).toEqual({
        [`${ship.site_id}`]: step.site_id,
        [`${port.port_id}`]: step.site_id,
      });
      expect(screen.queryByTestId('plan-standing')).toBeNull();
    },
    HEAVY,
  );

  it(
    'is not offered in a system that is not theirs, or signed out',
    async () => {
      vi.mocked(getHaulSites).mockResolvedValue({
        sites: [],
        claims: [{ ...claims[0], system_id64: '10477373803' }],
      } as unknown as HaulSitesAnswer);
      render(PlanWorkspaceTestHost, { systemId: SYSTEM });
      await screen.findByText('No plan for this system yet');
      expect(screen.queryByTestId('plan-standing')).toBeNull();
      cleanup();
      signIn(false);
      render(PlanWorkspaceTestHost, { systemId: SYSTEM });
      await screen.findByText('No plan for this system yet');
      expect(getHaulStanding).not.toHaveBeenCalled();
    },
    HEAVY,
  );
});

describe('a plan that lacks some of them', () => {
  it(
    'asks whether one is a step already, and adds no second one',
    async () => {
      keep(real.sites.slice(0, 6) as PlannerSite[]);
      vi.mocked(getHaulStanding).mockResolvedValue({
        ...standing,
        builds: standing.builds.filter(({ name }) => name === 'Test Site 6'),
      } as StandingHere);
      render(PlanWorkspaceTestHost, { systemId: SYSTEM });
      const panel = await openTheList();
      const put = within(panel).getByTestId('plan-standing-put');
      expect(put).toBeDisabled();
      expect(panel).toHaveTextContent('One you have not said is left out.');
      const refinery = row(panel, 'Test Site 6');
      const which = within(refinery).getByRole('combobox', {
        name: 'Is it in your plan already?',
      }) as HTMLSelectElement;
      expect([...which.options].map((one) => one.text)).toEqual([
        'Choose',
        'Step 6, Refinery hub on body 14 b',
        'Not in it yet',
      ]);
      // Only a new one is asked where it is.
      expect(within(refinery).getAllByRole('combobox')).toHaveLength(1);
      await fireEvent.change(which, { target: { value: 'not there' } });
      expect(within(refinery).getAllByRole('combobox')).toHaveLength(2);
      await fireEvent.change(which, {
        target: { value: which.options[1].value },
      });
      await fireEvent.click(put);
      await waitFor(() =>
        expect(links()).toEqual({ '4344000006': real.sites[5].site_id }),
      );
      expect(saved()).toHaveLength(6);
      expect(saved()[5].name).toBe('Test Site 6');
      expect(screen.queryByTestId('plan-standing')).toBeNull();
    },
    HEAVY,
  );

  const some = ['Test Port 1', 'Test Port 3', 'Test Site 9'];
  const few = {
    ...standing,
    builds: standing.builds.filter(({ name }) => some.includes(name)),
  } as StandingHere;
  const mine: PlannerSite[] = [
    {
      schema: 'cpe_site_v1',
      site_id: 'first',
      facility_id: 'orbital_outpost_industrial',
      body_ref: null,
      slot_kind: 'orbital',
      status: 'complete',
      name: 'test port 3',
    },
  ];

  it(
    'says how many are missing and adds them, or leaves them out for good',
    async () => {
      keep(mine);
      vi.mocked(getHaulStanding).mockResolvedValue(few);
      render(PlanWorkspaceTestHost, { systemId: SYSTEM });
      const offer = await screen.findByTestId('plan-standing');
      expect(offer).toHaveTextContent(
        '2 finished builds here are not in the plan yet.',
      );
      const panel = await openTheList();
      await fireEvent.click(within(panel).getByTestId('plan-standing-put'));
      await waitFor(() =>
        expect(saved().map(({ name }) => name)).toEqual([
          'test port 3',
          'Test Site 9',
          'Test Port 1',
        ]),
      );
      await fireEvent.click(screen.getByRole('button', { name: /^Undo/ }));
      await waitFor(() => expect(saved()).toHaveLength(1));
      await fireEvent.click(
        within(await screen.findByTestId('plan-standing')).getByRole('button', {
          name: 'Leave out',
        }),
      );
      expect(screen.queryByTestId('plan-standing')).toBeNull();
      // Pressed by mistake: one press has them offered again.
      const gone = screen.getByTestId('plan-standing-left');
      expect(gone).toHaveTextContent('2 finished builds left out of the plan.');
      await fireEvent.click(within(gone).getByRole('button', { name: 'Undo' }));
      await fireEvent.click(
        within(screen.getByTestId('plan-standing')).getByRole('button', {
          name: 'Leave out',
        }),
      );
      cleanup();
      render(PlanWorkspaceTestHost, { systemId: SYSTEM });
      await screen.findByRole('button', { name: 'Work it out for me' });
      expect(screen.queryByTestId('plan-standing')).toBeNull();
    },
    HEAVY,
  );
});
