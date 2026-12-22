import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseId64 } from '$lib/domain/id64';
import {
  deletePlanCopy,
  listMyPlans,
  readPlans,
  savePlan,
  starPlan,
  type PlanContent,
} from './client';

const ACCOUNT = 'aaaaaaaa-0000-4000-8000-000000000001';
const COPY = '5f0c1f0e-6d4b-4a52-9c0e-0d4d2f0a7b11';
const SAVE = '0e2f3a44-0000-4000-8000-000000000001';
const system = parseId64('6131166483162');
const plan: PlanContent = {
  system_name: 'LP 634-1',
  sites: [
    {
      site_id: '9007199254740993n',
      facility_id: 'coriolis_station',
      body_ref: '36034928185447130',
      slot_kind: 'orbital',
      status: 'complete',
      name: '12345678901234567890',
    },
  ],
  slots: { '36034928185447130': { orbital_slots: 2, surface_slots: null } },
  links: { '3700000001': '9007199254740993n' },
};
const kept = {
  system_id64: system,
  copy_id: null,
  version: 1797940860000,
  there: true,
  changed_at: '2026-12-22T12:00:00Z',
  save_id: SAVE,
};

const answered = (body: unknown, status = 200) =>
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
const sent = (fetchMock: ReturnType<typeof answered>) =>
  fetchMock.mock.calls[0][0] as Request;

afterEach(() => vi.restoreAllMocks());

describe("the member's own plans", () => {
  it('names the account in every request', async () => {
    const ref = { system, copy: COPY };
    for (const ask of [
      () => listMyPlans(ACCOUNT),
      () => readPlans(ACCOUNT, [ref]),
      () => savePlan(ACCOUNT, { system, copy: null }, plan, 0, SAVE),
      () => savePlan(ACCOUNT, ref, plan, 0, SAVE),
    ]) {
      const fetchMock = answered({
        ready: true,
        plans: [],
        favourites: [],
        saved: true,
        now: null,
      });
      await ask();
      expect(sent(fetchMock).headers.get('X-Plans-Of')).toBe(ACCOUNT);
      vi.restoreAllMocks();
    }
    for (const ask of [
      () => deletePlanCopy(ACCOUNT, ref),
      () => starPlan(ACCOUNT, system, true),
    ]) {
      const fetchMock = answered(null, 204);
      await ask();
      expect(sent(fetchMock).headers.get('X-Plans-Of')).toBe(ACCOUNT);
      vi.restoreAllMocks();
    }
  });

  it('says when the site has no place for them yet', async () => {
    answered({ ready: false, plans: [], favourites: [] });
    await expect(listMyPlans(ACCOUNT)).resolves.toBeNull();
  });

  it('sends a plan with what it was changed from, and the number of the save', async () => {
    const fetchMock = answered({ saved: true, now: { ...kept, plan: null } });
    await expect(
      savePlan(ACCOUNT, { system, copy: null }, plan, 7, SAVE),
    ).resolves.toMatchObject({
      saved: true,
      now: { system, copy: null, version: kept.version, save: SAVE },
    });
    const request = sent(fetchMock);
    expect(request.method).toBe('PUT');
    expect(new URL(request.url).pathname).toBe(
      `/api/v1/my-plans/${system}/plan`,
    );
    await expect(request.json()).resolves.toEqual({
      plan,
      was: 7,
      save_id: SAVE,
    });
  });

  it('reads a plan exactly as it was sent, whatever its names look like', async () => {
    answered({ plans: [{ ...kept, plan }] });
    const [read] = await readPlans(ACCOUNT, [{ system, copy: null }]);
    expect(read.plan).toEqual(plan);
  });

  it('goes on being sent as the page closes, when it is small enough for that', async () => {
    const ref = { system, copy: null };
    const small = answered({ saved: true, now: null });
    await savePlan(ACCOUNT, ref, plan, 0, SAVE, true);
    expect(sent(small).keepalive).toBe(true);
    vi.restoreAllMocks();
    const large = answered({ saved: true, now: null });
    const many = Array.from({ length: 300 }, (_, at) => ({
      ...plan.sites[0],
      site_id: String(at),
      name: '🚀'.repeat(32),
    }));
    await savePlan(ACCOUNT, ref, { ...plan, sites: many }, 0, SAVE, true);
    expect(sent(large).keepalive).toBe(false);
  });
});
