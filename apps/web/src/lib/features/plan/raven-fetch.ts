// Asking Raven Colonial for a system's layout, from the member's own browser
// and only when they press Import from Raven. Raven Colonial's site answers
// any site's page (it sends "Access-Control-Allow-Origin: *"), and the answer
// is the same layout its own Download button saves. This is not ED-Finder's
// API, so it does not go through the generated client.
import type { Id64 } from '$lib/domain/id64';
import { MAX_IMPORT_BYTES } from './model';

export const RAVEN_API =
  'https://ravencolonial100-awcbdvabgze4c5cq.canadacentral-01.azurewebsites.net';

/** How long Raven Colonial is given to answer. */
export const RAVEN_WAIT_MS = 20_000;

export const RAVEN_NO_PLAN =
  'Raven Colonial has nothing for this system. Check the system there, or add facilities here by hand.';
export const RAVEN_UNREACHABLE =
  'Raven Colonial could not be reached. Try again in a minute, or download the system there and use Import a Raven file.';
export const RAVEN_TOO_BIG = 'Plan files must be no larger than 2 MB.';

/** Raven Colonial writes a system's number as a JSON number, which a
 * browser rounds past 16 digits. Quoting it in the text first keeps every
 * digit. Only the exact key `"id64"` followed by digits is touched. */
export function keepId64Digits(text: string): string {
  return text.replace(/"id64"(\s*):(\s*)(\d+)/g, '"id64"$1:$2"$3"');
}

/** The layout's text for one system, with the system's number kept exact. */
export async function fetchRavenLayout(
  systemId: Id64,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  let response: Response;
  try {
    response = await fetcher(
      `${RAVEN_API}/api/v2/system/${encodeURIComponent(String(systemId))}`,
      {
        headers: { Accept: 'application/json' },
        credentials: 'omit',
        // Not every browser has AbortSignal.timeout; without it the
        // browser's own limit applies.
        signal:
          typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(RAVEN_WAIT_MS)
            : undefined,
      },
    );
  } catch {
    throw new Error(RAVEN_UNREACHABLE);
  }
  if (response.status === 404) throw new Error(RAVEN_NO_PLAN);
  if (!response.ok) throw new Error(RAVEN_UNREACHABLE);
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new Error(RAVEN_UNREACHABLE);
  }
  if (text.length > MAX_IMPORT_BYTES) throw new Error(RAVEN_TOO_BIG);
  return keepId64Digits(text);
}
