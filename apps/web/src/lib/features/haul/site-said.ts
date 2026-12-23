import { ApiError } from '@ed-finder/api-client/core';

/** What to say when the site refused something, or could not be reached: its
 * own words where it gave any. */
export function siteSaid(cause: unknown): string {
  if (!(cause instanceof ApiError))
    return cause instanceof Error ? cause.message : String(cause);
  const { body } = cause;
  const said =
    body && typeof body === 'object' && 'detail' in body ? body.detail : null;
  return typeof said === 'string'
    ? said
    : 'The site could not be reached. Try again in a minute.';
}
