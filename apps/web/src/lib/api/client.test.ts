import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chosenFromFind } from '$lib/galaxy-map/map-content';

import {
  ADMIN_TOKEN_SESSION_KEY,
  ApiError,
  LEGACY_ADMIN_ENDPOINTS,
  apiRequest,
  autocompleteSystems,
  claimOwner,
  getAuthIdentities,
  getAuthSession,
  getGalaxyImpact,
  getHealth,
  getCommanderTravelHeatmap,
  getCommanderJournalSummary,
  getSystem,
  getSystemPlace,
  startFrontierLink,
  unlinkAuthIdentity,
} from './client';
// Allowed only in a .test. file: exercise the generated client configuration
// (interceptors) the facade installs, on a route the facade does not wrap.
import { statusApiStatusGet } from './generated/sdk.gen';
import { parseId64 } from '@ed-finder/api-client/id64';
import { v3Body, v3System } from './v3-system-fixtures';

const jsonResponse = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { 'content-type': 'application/json', ...init.headers },
  });

describe('getSystem F4 canonical origin guard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function serveSystem(
    id64: string,
    name: string,
    coords = { x: 0, y: 0, z: 0 },
  ) {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = new URL((input as Request).url).pathname;
      if (path === '/api/v1/generation') {
        return jsonResponse({
          generation_id: 'origin-guard-generation',
          publication_sequence: '1',
        });
      }
      if (path === `/api/v1/systems/${id64}`) {
        return jsonResponse(
          v3System({
            id64,
            name,
            x_ly: coords.x,
            y_ly: coords.y,
            z_ly: coords.z,
          }),
        );
      }
      return jsonResponse([]);
    });
  }

  it.each([
    ['42', 'Sol'],
    ['9007199254740993', 'Lossless origin'],
  ])(
    'retains non-Sol selection %s without inventing an origin point',
    async (rawId, name) => {
      const id64 = parseId64(rawId);
      serveSystem(id64, name);

      const detail = await getSystem(id64);
      expect(detail).toMatchObject({ id64, name });
      expect(detail.x).toBeUndefined();
      expect(detail.y).toBeUndefined();
      expect(detail.z).toBeUndefined();

      // With no position there is nothing for the map to show: the system
      // is not put on it at all, and never on top of Sol.
      expect(
        chosenFromFind({
          id64: detail.id64,
          name: detail.name,
          coords: { x: detail.x, y: detail.y, z: detail.z },
        }),
      ).toBeNull();
    },
  );

  it('emits canonical Sol at the origin', async () => {
    const id64 = parseId64('10477373803');
    serveSystem(id64, 'Sol');

    const detail = await getSystem(id64);
    expect(detail).toMatchObject({ id64, x: 0, y: 0, z: 0 });
    // Sol really is at the origin, so the map shows it there.
    expect(
      chosenFromFind({
        id64: detail.id64,
        name: detail.name,
        coords: { x: detail.x, y: detail.y, z: detail.z },
      }),
    ).toMatchObject({ id64, name: 'Sol', x: 0, y: 0, z: 0 });
  });

  it.each([
    { x: 1, y: 0, z: 0 },
    { x: 0, y: -1, z: 0 },
    { x: 0, y: 0, z: 1 },
  ])('preserves a nonzero coordinate triple %j', async (coords) => {
    const id64 = parseId64('42');
    serveSystem(id64, 'Known position', coords);

    await expect(getSystem(id64)).resolves.toMatchObject({ id64, ...coords });
  });

  it.each([
    ['42', 'Nowhere yet', { x: 0, y: 0, z: 0 }],
    ['9007199254740993', 'Lossless', { x: 1.5, y: -2, z: 0 }],
    ['10477373803', 'Sol', { x: 0, y: 0, z: 0 }],
  ])(
    'places system %s as getSystem does, with one request in place of six',
    async (rawId, name, coords) => {
      const id64 = parseId64(rawId);
      serveSystem(id64, name, coords);
      const whole = await getSystem(id64);
      expect(fetch).toHaveBeenCalledTimes(6);
      vi.mocked(fetch).mockClear();

      const place = await getSystemPlace(id64);
      expect(place).toEqual({
        id64: whole.id64,
        name: whole.name,
        x: whole.x,
        y: whole.y,
        z: whole.z,
      });
      expect(place.id64).toBe(id64);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('says that a system is unknown as getSystem does', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      new URL((input as Request).url).pathname === '/api/v1/generation'
        ? jsonResponse({ generation_id: 'one', publication_sequence: '1' })
        : jsonResponse({ detail: 'V3 system 42 not found' }, { status: 404 }),
    );
    const whole = await getSystem(parseId64('42')).catch((error) => error);
    const place = await getSystemPlace(parseId64('42')).catch((error) => error);
    expect(place).toBeInstanceOf(ApiError);
    expect([place.status, place.message]).toEqual([
      whole.status,
      whole.message,
    ]);
  });
});

describe('typed V3 API facade over the generated Hey API SDK', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it.each([
    'Earth-like world',
    'Unrecognised catalogue class',
    null,
    undefined,
  ])(
    'preserves the raw published body class %s and its source',
    async (bodyClass) => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const path = new URL((input as Request).url).pathname;
        if (path === '/api/v1/systems/42')
          return jsonResponse(v3System({ id64: '42' }));
        if (path === '/api/v1/systems/42/bodies')
          return jsonResponse([
            v3Body({
              body_type: 'planet',
              body_class: bodyClass,
              body_class_source:
                bodyClass == null ? null : 'ratings-v4-derived',
            }),
          ]);
        return jsonResponse([]);
      });

      const result = await getSystem(parseId64('42'));
      expect(result.bodies[0]).toMatchObject({
        bodyClass: bodyClass ?? null,
        bodyClassSource: bodyClass == null ? null : 'ratings-v4-derived',
      });
    },
  );

  it('loads private galaxy totals through the generated own-account route with cancellation', async () => {
    const summary = {
      systems_discovered: 1302,
      bodies_scanned: 9000,
      earth_like_worlds: 6,
      water_worlds: 4,
      ammonia_worlds: 2,
      terraformable_candidates: 7,
      gas_giants: 38,
    };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse(summary));
    const controller = new AbortController();

    await expect(getGalaxyImpact(controller.signal)).resolves.toEqual(summary);

    const request = fetchMock.mock.calls[0]?.[0] as Request;
    expect(request).toBeInstanceOf(Request);
    expect(new URL(request.url).pathname).toBe('/api/v1/journal/galaxy-impact');
    expect(new URL(request.url).search).toBe('');
    expect(request.credentials).toBe('include');
    controller.abort();
    expect(request.signal.aborted).toBe(true);
  });

  it('delegates ordinary bootstrap operations to the generated SDK over the credentialed same-origin transport', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse({ status: 'ok', database: 'connected' }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ authenticated: false, user: null }),
      );

    await expect(getHealth()).resolves.toMatchObject({ status: 'ok' });
    await expect(getAuthSession()).resolves.toMatchObject({
      authenticated: false,
    });

    // The generated client-fetch transport dispatches a single Request object,
    // not a (url, init) pair — proving the facade delegates to the generated
    // operation rather than hand-rolling the fetch.
    const healthRequest = fetchMock.mock.calls[0]?.[0] as Request;
    const sessionRequest = fetchMock.mock.calls[1]?.[0] as Request;
    expect(healthRequest).toBeInstanceOf(Request);
    expect(fetchMock.mock.calls[0]?.[1]).toBeUndefined();
    expect(healthRequest.url).toContain('/api/health');
    expect(healthRequest.credentials).toBe('include');
    expect(sessionRequest).toBeInstanceOf(Request);
    expect(sessionRequest.url).toContain('/api/v1/auth/session');
    expect(sessionRequest.credentials).toBe('include');
  });

  it('surfaces the V3 system 404 as a structured not-found ApiError', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = new URL((input as Request).url).pathname;
      return path === '/api/v1/systems/42'
        ? jsonResponse({ detail: 'V3 system 42 not found' }, { status: 404 })
        : jsonResponse([]);
    });

    const failure = await getSystem('42' as never).catch((error) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(404);
  });

  it('reads account-wide journal import metadata with session credentials', async () => {
    const summary = {
      imported_files: 0,
    };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse(summary));
    const controller = new AbortController();
    expect(await getCommanderJournalSummary(controller.signal)).toEqual(
      summary,
    );
    const request = fetchMock.mock.calls[0]?.[0] as Request;
    expect(new URL(request.url).pathname).toBe('/api/v1/journal/summary');
    expect(request.credentials).toBe('include');
    controller.abort();
    expect(request.signal.aborted).toBe(true);
  });

  it('reads the signed-in travel heatmap from the V3 journal route', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        mode: 'density',
        cell_size_ly: 400,
        points: [
          {
            kind: 'density',
            system_id64: null,
            system_name: null,
            x: 200,
            y: 200,
            z: 200,
            visit_count: 5,
            first_visited_at: '2026-01-01T01:00:00+00:00',
            last_visited_at: '2026-01-01T05:00:00+00:00',
          },
        ],
        count: 1,
        truncated: false,
      }),
    );

    const result = await getCommanderTravelHeatmap(
      {
        minX: -1,
        maxX: 1,
        minY: -2,
        maxY: 2,
        minZ: -3,
        maxZ: 3,
        limit: 50_000,
      },
      9_000,
    );

    expect(result).toEqual({
      mode: 'density',
      visits: [
        {
          kind: 'density',
          systemId64: null,
          systemName: null,
          x: 200,
          y: 200,
          z: 200,
          visitCount: 5,
          firstVisitedAt: '2026-01-01T01:00:00+00:00',
          lastVisitedAt: '2026-01-01T05:00:00+00:00',
          cellSizeLy: 400,
        },
      ],
      count: 1,
      truncated: false,
    });
    const request = fetchMock.mock.calls[0]?.[0] as Request;
    const url = new URL(request.url);
    expect(url.pathname).toBe('/api/v1/journal/travel-heatmap');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      min_x: '-1',
      max_x: '1',
      min_y: '-2',
      max_y: '2',
      min_z: '-3',
      max_z: '3',
      zoom: '5000',
      limit: '20000',
    });
    expect(request.credentials).toBe('include');
  });

  it('uses the typed generated name search and normalizes every result id64', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          '{"results":[{"id64":9007199254740993,"name":"Far Reach","x":1,"y":2,"z":3}]}',
          { headers: { 'content-type': 'application/json' } },
        ),
      );

    await expect(autocompleteSystems('Far')).resolves.toMatchObject({
      results: [{ id64: '9007199254740993', name: 'Far Reach' }],
    });
    const autocompleteRequest = fetchMock.mock.calls[0]?.[0] as Request;
    expect(autocompleteRequest.url).toContain(
      '/api/local/autocomplete?q=Far&limit=10',
    );
  });

  it('raises a structured ApiError carrying status and path on a non-2xx response', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({ detail: 'unavailable' }, { status: 503 }),
    );

    const error = await getHealth().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(503);
    expect((error as ApiError).path).toContain('/api/health');
  });

  it('keeps identity management on the credentialed same-origin facade', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse([
          {
            external_identity_id: 'identity-1',
            provider: 'frontier',
            linked_at: '2026-09-09T12:00:00Z',
          },
        ]),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          authorization_url: 'https://auth.frontierstore.net/auth?state=one',
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ authenticated: true, user: null }));

    await expect(getAuthIdentities()).resolves.toEqual([
      {
        external_identity_id: 'identity-1',
        provider: 'frontier',
        linked_at: '2026-09-09T12:00:00Z',
      },
    ]);
    await expect(startFrontierLink('/')).resolves.toContain(
      'auth.frontierstore.net',
    );
    await expect(unlinkAuthIdentity('identity-1')).resolves.toMatchObject({
      authenticated: true,
    });

    // Every identity operation is dispatched by the generated client as a
    // credentialed same-origin Request, exactly like the bootstrap lane.
    const identitiesRequest = fetchMock.mock.calls[0]?.[0] as Request;
    const linkRequest = fetchMock.mock.calls[1]?.[0] as Request;
    const unlinkRequest = fetchMock.mock.calls[2]?.[0] as Request;
    expect(identitiesRequest).toBeInstanceOf(Request);
    expect(identitiesRequest.url).toContain('/api/v1/auth/identities');
    expect(identitiesRequest.credentials).toBe('include');
    expect(linkRequest.url).toContain('/api/v1/auth/frontier/link');
    expect(linkRequest.url).toContain('return_to=%2F');
    expect(linkRequest.method).toBe('POST');
    expect(unlinkRequest.url).toContain('/api/v1/auth/identities/identity-1');
    expect(unlinkRequest.method).toBe('DELETE');
  });

  it('injects the bounded session admin token only for require_admin routes', async () => {
    sessionStorage.setItem(ADMIN_TOKEN_SESSION_KEY, 'session-admin');
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse({ ok: true }));

    // /api/status is in the require_admin inventory.
    await statusApiStatusGet({ throwOnError: true });
    const request = fetchMock.mock.calls[0]?.[0] as Request;
    expect(request.headers.get('X-Admin-Token')).toBe('session-admin');
  });

  it('keeps the one-time owner secret in the body and off reusable headers', async () => {
    sessionStorage.setItem(ADMIN_TOKEN_SESSION_KEY, 'session-admin');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        authenticated: true,
        user: { commander_name: 'CMDR', is_owner: true },
      }),
    );

    await claimOwner('one-time-owner-secret');
    const request = fetchMock.mock.calls[0]?.[0] as Request;
    // /api/v1/auth/owner/claim is not an admin-classified route: the reusable
    // session token must not be attached, and the one-time secret rides only
    // in the body.
    expect(request).toBeInstanceOf(Request);
    expect(request.headers.has('X-Admin-Token')).toBe(false);
    expect(await request.clone().text()).toBe(
      JSON.stringify({ admin_token: 'one-time-owner-secret' }),
    );
    expect(request.url).toContain('/api/v1/auth/owner/claim');
  });

  it('re-exports the single shared transport inventory rather than duplicating it', () => {
    expect(LEGACY_ADMIN_ENDPOINTS).toHaveLength(28);
    expect(apiRequest).toBeTypeOf('function');
  });
});
