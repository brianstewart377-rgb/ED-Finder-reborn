// Real data for the web tests, read from the same files the Python tests
// use: the Spansh records (tests/fixtures/ratings_v4_sources), EDDI's
// construction-site lists and BGS-Tally's colonisation-ship docking
// (tests/fixtures/haul). Names from the Spansh records are never put in an
// assertion: tests compare those sites by number.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { HaulSite } from '$lib/api/client';

export interface SpanshGood {
  symbol: string;
  name: string;
  buyPrice: number;
  supply: number;
}
export interface SpanshStation {
  id: number;
  name: string;
  type?: string;
  distanceToArrival?: number;
  landingPads?: { large?: number; medium?: number; small?: number };
  market?: { updateTime: string; commodities: SpanshGood[] };
}
export interface SpanshSystem {
  id64: number;
  name: string;
  coords: { x: number; y: number; z: number };
  stations?: SpanshStation[];
}

const FIXTURES = resolve(process.cwd(), '../../tests/fixtures');

/** The Spansh records, read from their zip with nothing but Node's own
 * inflate. */
export function spanshRecords(): SpanshSystem[] {
  const zip = readFileSync(
    resolve(FIXTURES, 'ratings_v4_sources/spansh-system-dumps.zip'),
  );
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const found: SpanshSystem[] = [];
  for (let entry = 0; entry < count; entry += 1) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extra = zip.readUInt16LE(at + 30);
    const comment = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const start =
      local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(start, start + size);
    const text = (method === 8 ? inflateRawSync(body) : body).toString('utf8');
    found.push((JSON.parse(text) as { system: SpanshSystem }).system);
    at += 46 + nameLength + extra + comment;
  }
  return found;
}

interface DepotList {
  timestamp: string;
  event: string;
  MarketID: number;
  ConstructionProgress: number;
  ResourcesRequired: { RequiredAmount: number; ProvidedAmount: number }[];
}

/** EDDI's two real construction-site lists. */
export function depotLists(): DepotList[] {
  return readFileSync(
    resolve(FIXTURES, 'haul/eddi-colonisation-samples.jsonl'),
    'utf8',
  )
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as DepotList)
    .filter((event) => event.event === 'ColonisationConstructionDepot');
}

function leftOf(list: DepotList): number {
  return list.ResourcesRequired.reduce(
    (sum, good) => sum + Math.max(0, good.RequiredAmount - good.ProvidedAmount),
    0,
  );
}

/** The system with the two real orbital construction sites. */
export const TWO_SITE_SYSTEM = '7780836610810';
export const TWO_SITE_MARKETS = [3954301442, 3962199554] as const;
/** The system of BGS-Tally's colonisation ship, Judson Depot. */
export const SHIP_SYSTEM = '1458040738922';
export const SHIP_MARKET = 3963439106;

/** What the site answers for a member who has docked at three real places,
 * newest reading first: the colonisation ship Judson Depot (BGS-Tally's
 * docking), and the two real orbital construction sites of one system in
 * the Spansh records. Each carries one of EDDI's real lists, as the Python
 * tests put them on those sites. */
export function realSites(): HaulSite[] {
  const [first, second] = depotLists();
  const system = spanshRecords().find(
    (record) => String(record.id64) === TWO_SITE_SYSTEM,
  )!;
  const orbital = TWO_SITE_MARKETS.map((market) =>
    system.stations!.find((station) => station.id === market)!,
  );
  const ship = JSON.parse(
    readFileSync(
      resolve(FIXTURES, 'haul/bgs-tally-colonisation-ship-docked.jsonl'),
      'utf8',
    ).trim(),
  ) as { StationName: string; StarSystem: string; SystemAddress: number };
  const site = (
    station: SpanshStation,
    list: DepotList,
    readAt: string,
  ): HaulSite => ({
    market_id: station.id,
    read_at: readAt,
    system_id64: String(system.id64),
    system_name: system.name,
    // As the site shows it: without "Orbital Construction Site: ".
    site_name: station.name.replace(/^\w+ Construction Site: +/, ''),
    site_type: 'SpaceConstructionDepot',
    progress: list.ConstructionProgress,
    state: 'building',
    left_t: leftOf(list),
  });
  return [
    site(orbital[1], second, second.timestamp),
    site(orbital[0], first, first.timestamp),
    {
      market_id: SHIP_MARKET,
      read_at: '2025-04-11T07:58:00Z',
      system_id64: String(ship.SystemAddress),
      system_name: ship.StarSystem,
      site_name: ship.StationName.split(';')[1].trim(),
      site_type: 'ColonisationShip',
      progress: first.ConstructionProgress,
      state: 'building',
      left_t: leftOf(first),
    },
  ];
}
