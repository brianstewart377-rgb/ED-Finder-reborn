import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlanBodiesV1 } from '$lib/api/client';
import real from './__fixtures__/plan-propose-real.json';
import type { FindAdvice } from './find-advice';
import FromFind from './FromFind.svelte';
import { resolvePlanLocations } from './locations';
import type { PlannerModel, PlannerSite } from './model';

afterEach(cleanup);

// A real system and its plan (the fixture says how it was asked).
const bodies = real.bodies as unknown as PlanBodiesV1;
const sites = real.sites as PlannerSite[];
const BODY = sites.find(({ body_ref }) => body_ref !== null)!.body_ref!;
const advice: FindAdvice = {
  body: BODY,
  builds: [{ economy: 'Refinery', facility: 'refinery', count: 3 }],
};

function said(kept: readonly PlannerSite[]): string | null {
  const model: PlannerModel = {
    system_id64: real.bodies.system_id64,
    sites: [...kept],
    slots: real.slots,
  };
  render(FromFind, {
    advice,
    model,
    bodies,
    locations: resolvePlanLocations(bodies),
    systemName: real.system_name,
    onbody: vi.fn(),
    onsolve: vi.fn(),
    onclose: vi.fn(),
  });
  const words = document
    .querySelector('[data-from-find-builds]')
    ?.textContent.replace(/\s+/gu, ' ')
    .trim();
  cleanup();
  return words ?? null;
}

describe('what Find advised, over a plan that has builds at that body', () => {
  it('says that it is one way, and where the strength of theirs is', () => {
    const [one, ...others] = sites.filter(({ body_ref }) => body_ref === BODY);
    expect(others.length).toBeGreaterThan(0);
    expect(said([one])).toMatch(
      /^That is one way to build it\. Your plan has 1 build at .+: Port economies shows how strong that makes it\.$/u,
    );
    expect(said(sites)).toMatch(
      new RegExp(
        `^That is one way to build it\\. Your plan has ${others.length + 1} builds at .+: Port economies shows how strong that makes it\\.$`,
        'u',
      ),
    );
  });

  it('says nothing of it where the plan has none there', () => {
    expect(said(sites.filter(({ body_ref }) => body_ref !== BODY))).toBeNull();
  });
});
