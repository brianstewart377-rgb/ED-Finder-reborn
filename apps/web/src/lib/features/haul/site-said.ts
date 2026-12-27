import { ApiError } from '@ed-finder/api-client/core';
import { inItsWords } from '$lib/api/in-its-words';

/** What to say when the site refused something, or could not be reached: its
 * own words where it gave any. */
export function siteSaid(cause: unknown): string {
  if (!(cause instanceof ApiError))
    return cause instanceof Error ? cause.message : String(cause);
  return (
    inItsWords(cause) ?? 'The site could not be reached. Try again in a minute.'
  );
}
