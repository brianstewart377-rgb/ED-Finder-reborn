// Where a member's own fleet carriers are, in words: for the Haul page's
// carrier panel and the map's "My carriers". The site says where each was last
// seen and when (apps/api/src/edfinder_api/haul/carrier_place.py). A jump that
// was asked for is said as that, never as one that was made.
import { LANGUAGE } from '$lib/words/figures';
import type { HaulCarrierPlace } from '$lib/api/client';
import { ago } from './carrier-link';
import { lightYears } from './haul';

/** The furthest a fleet carrier goes in one jump. */
export const CARRIER_JUMP_LY = 500;

type Named = Pick<HaulCarrierPlace, 'callsign' | 'commander_name'>;
type Whereabouts = Pick<
  HaulCarrierPlace,
  'system_id64' | 'system_name' | 'seen_at' | 'jump'
>;

/** "AAA-000, Test Pilot". */
export const carrierName = ({ callsign, commander_name }: Named): string =>
  commander_name ? `${callsign}, ${commander_name}` : callsign;

const systemName = (system: {
  system_id64?: string | null;
  system_name?: string | null;
}): string => system.system_name ?? `System ${system.system_id64}`;

/** The system it was last seen in, or null while nobody knows. */
export const carrierSystem = (carrier: Whereabouts): string | null =>
  carrier.system_id64 ? systemName(carrier) : null;

/** "seen 2 hours ago". */
export const seenWhen = (carrier: Whereabouts, nowMs: number): string | null =>
  carrier.seen_at ? `seen ${ago(carrier.seen_at, nowMs)}` : null;

/** "15:40", with the day where that is not today's. */
function atTime(iso: string, nowMs: number): string {
  const when = new Date(iso);
  const time = when.toLocaleTimeString(LANGUAGE, {
    hour: '2-digit',
    minute: '2-digit',
  });
  return when.toDateString() === new Date(nowMs).toDateString()
    ? time
    : `${time} on ${when.toLocaleDateString(LANGUAGE, { day: 'numeric', month: 'short' })}`;
}

/** The jump that was asked for. Once its time has passed all that is known is
 * that it was asked for. */
export function jumpLine(carrier: Whereabouts, nowMs: number): string | null {
  const { jump } = carrier;
  if (!jump) return null;
  const at = atTime(jump.leaves_at, nowMs);
  return Date.parse(jump.leaves_at) > nowMs
    ? `Jumping to ${systemName(jump)} at ${at}`
    : `Was to jump to ${systemName(jump)} at ${at}. Not seen since.`;
}

/** "120.4 ly from Sol, 1 jump of the carrier's". */
export function wayTo(
  distanceLy: number | null | undefined,
  system: string,
): string | null {
  if (distanceLy === null || distanceLy === undefined) return null;
  if (distanceLy === 0) return 'In the system you are hauling to';
  const jumps = Math.ceil(distanceLy / CARRIER_JUMP_LY);
  return `${lightYears(distanceLy)} from ${system}: ${jumps} carrier ${jumps === 1 ? 'jump' : 'jumps'}`;
}
