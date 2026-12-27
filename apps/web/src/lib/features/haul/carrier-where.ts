// Where a member's own fleet carriers are, in words: for the Haul page's
// carrier panel and the map's "My carriers". The site says where each was last
// seen and when (apps/api/src/edfinder_api/haul/carrier_place.py). A jump that
// was asked for is said as that, never as one that was made. With each jump goes
// the carrier's clock: how long until it leaves, and when it can jump again.
import { LANGUAGE } from '$lib/words/figures';
import type { HaulCarrierPlace } from '$lib/api/client';
import { ago } from './carrier-link';
import { lightYears } from './haul';

/** The furthest a fleet carrier goes in one jump. */
export const CARRIER_JUMP_LY = 500;

type Named = Pick<HaulCarrierPlace, 'callsign' | 'commander_name'>;
type Whereabouts = Pick<
  HaulCarrierPlace,
  'system_id64' | 'system_name' | 'seen_at' | 'jump' | 'left_at'
>;

const MINUTE_MS = 60_000;
/** From when it leaves until the next jump can be asked for. The game writes no
 * line for that wait: this was measured over 273 jumps in December 2026
 * (apps/edmc-plugin/EDFinder/edfinder_carriers.py). */
const AGAIN_MS = 5 * MINUTE_MS;
/** How long it is worth saying that it can. */
const AGAIN_SAID_MS = 5 * MINUTE_MS;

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

/** "6 min", "1 h", "1 h 5 min": never less than is left. */
function wait(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE_MS));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} h` : '', rest ? `${rest} min` : '']
    .filter(Boolean)
    .join(' ');
}

/** "Can jump again at about 12:40", then for a while that it can, and then
 * nothing. */
function againLine(leftAt: string, nowMs: number): string | null {
  const again = Date.parse(leftAt) + AGAIN_MS;
  if (nowMs < again)
    return `Can jump again at about ${atTime(new Date(again).toISOString(), nowMs)}`;
  return nowMs < again + AGAIN_SAID_MS ? 'Can jump again now' : null;
}

/** The jump that was asked for, and how long until it can be asked for again.
 * Once its time has passed, and until a line says where the carrier is, all
 * that is known of the jump is that it was asked for. */
export function jumpLine(carrier: Whereabouts, nowMs: number): string | null {
  const { jump, left_at } = carrier;
  if (!jump) return left_at ? againLine(left_at, nowMs) : null;
  const at = atTime(jump.leaves_at, nowMs);
  const left = Date.parse(jump.leaves_at) - nowMs;
  if (left > 0)
    return `Leaves for ${systemName(jump)} in ${wait(left)}, at ${at}`;
  return `Was to jump to ${systemName(jump)} at ${at}. ${againLine(jump.leaves_at, nowMs) ?? 'Not seen since'}.`;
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
