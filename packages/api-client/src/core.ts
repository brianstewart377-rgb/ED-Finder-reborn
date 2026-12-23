/** Canonical same-origin browser transport shared by the V3 application facade. */
import { parseLosslessJson } from './lossless-json';

export const DEFAULT_API_BASE = '/api';
export const ADMIN_TOKEN_SESSION_KEY = 'ed_admin_token';

export function canonicalApiPath(path: string): string {
  if (
    /^[A-Za-z][A-Za-z\d+.-]*:/u.test(path) ||
    path.startsWith('//') ||
    path.includes('\\')
  )
    throw new TypeError('API paths must be same-origin');

  const rooted = path.startsWith('/') ? path : `/${path}`;
  const rootedPath = rooted.split(/[?#]/u, 1)[0];
  const apiPath =
    rootedPath === '/api' || rootedPath.startsWith('/api/')
      ? rooted
      : `/api${rooted}`;
  const normalised = new URL(apiPath, 'https://ed-finder.invalid');
  if (
    normalised.origin !== 'https://ed-finder.invalid' ||
    (normalised.pathname !== '/api' &&
      !normalised.pathname.startsWith('/api/'))
  )
    throw new TypeError('API paths must stay under /api');
  return `${normalised.pathname}${normalised.search}${normalised.hash}`;
}

export const resolveApiUrl = canonicalApiPath;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly path: string,
    public readonly body: unknown,
    message?: string,
    options?: ErrorOptions,
  ) {
    super(
      message ??
        (typeof body === 'string' && body.trim()
          ? `API ${status} on ${path}: ${body}`
          : `API request failed (${status}) on ${path}`),
      options,
    );
    this.name = 'ApiError';
  }
}

function usefulMessage(
  status: number,
  path: string,
  body: unknown,
  statusText: string,
): string {
  let detail = '';
  if (typeof body === 'string') detail = body;
  else if (body && typeof body === 'object') {
    const candidate =
      (body as { detail?: unknown; message?: unknown }).detail ??
      (body as { message?: unknown }).message;
    if (typeof candidate === 'string') detail = candidate;
  }
  return (
    detail.trim() ||
    statusText.trim() ||
    `API request failed (${status}) on ${path}`
  );
}

async function readResponse(
  response: Response,
  path: string,
): Promise<unknown> {
  const text = await response.text();
  if (!text) return '';
  if (
    !(response.headers.get('content-type') ?? '').toLowerCase().includes('json')
  )
    return text;
  try {
    return parseLosslessJson(text);
  } catch (cause) {
    throw new ApiError(
      response.status,
      path,
      text,
      'API returned invalid JSON',
      { cause },
    );
  }
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const canonicalPath = canonicalApiPath(path);
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (init.body != null && !headers.has('Content-Type'))
    headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetch(canonicalPath, {
      ...init,
      credentials: 'include',
      headers,
    });
  } catch (cause) {
    if (
      cause &&
      typeof cause === 'object' &&
      'name' in cause &&
      cause.name === 'AbortError'
    )
      throw cause;
    throw new ApiError(
      0,
      canonicalPath,
      '',
      `Network request failed on ${canonicalPath}`,
      { cause },
    );
  }
  const body = await readResponse(response, canonicalPath);
  if (!response.ok)
    throw new ApiError(
      response.status,
      canonicalPath,
      body,
      usefulMessage(response.status, canonicalPath, body, response.statusText),
    );
  return body as T;
}


/** Compatibility name retained while React remains migration evidence. */
export const jsonFetch = apiRequest;
