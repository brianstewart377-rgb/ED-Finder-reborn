import { ApiError } from '@ed-finder/api-client/core';

/** Why the site refused something, in its own words. Null where it gave none: it
 * could not be reached, or a page came in place of an answer (Cloudflare's, when
 * the site is down), whose text is nothing to show. */
export function inItsWords(cause: unknown): string | null {
  const body = cause instanceof ApiError ? cause.body : null;
  return body &&
    typeof body === 'object' &&
    'detail' in body &&
    typeof body.detail === 'string'
    ? body.detail
    : null;
}
