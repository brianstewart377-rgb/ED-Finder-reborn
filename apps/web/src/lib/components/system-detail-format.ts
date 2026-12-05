/**
 * Display wording for Inspect's catalogue codes.
 *
 * The V3 routes return governed public codes (`metal_rich`, `high_tech`,
 * `lowtemperaturediamond`). These helpers only reword them.
 */

/** `metal_rich` → `Metal Rich`; empty or missing codes stay null. */
export function titleFromCode(code: string | null | undefined): string | null {
  const words = (code ?? '').split(/[_\s]+/u).filter(Boolean);
  if (words.length === 0) return null;
  return words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

/**
 * The governed ring-hotspot vocabulary (`apps/importer/src/v3_spansh/adapter.py`):
 * the Frontier mining commodity tokens, keyed by their V3 public code.
 */
const HOTSPOT_LABELS: Readonly<Record<string, string>> = {
  alexandrite: 'Alexandrite',
  benitoite: 'Benitoite',
  bromellite: 'Bromellite',
  grandidierite: 'Grandidierite',
  lowtemperaturediamond: 'Low Temperature Diamond',
  monazite: 'Monazite',
  musgravite: 'Musgravite',
  opal: 'Void Opal',
  painite: 'Painite',
  platinum: 'Platinum',
  rhodplumsite: 'Rhodplumsite',
  serendibite: 'Serendibite',
  tritium: 'Tritium',
};

export function hotspotLabel(code: string): string {
  return HOTSPOT_LABELS[code] ?? titleFromCode(code) ?? code;
}

/** `2 Platinum · 1 Painite`, or null when no hotspot is catalogued. */
export function hotspotSummary(
  hotspots: readonly Readonly<{ signalType: string; count: number }>[],
): string | null {
  if (hotspots.length === 0) return null;
  return hotspots
    .map((hotspot) => `${hotspot.count} ${hotspotLabel(hotspot.signalType)}`)
    .join(' · ');
}

/**
 * The V3 public code of a planet's mining locations (migration 029). The game
 * shows them as "Planetary Mining Location".
 */
const MINING_LOCATION_SIGNAL = 'planetarymininglocation_name';

/**
 * How a body's signal reads after its count: `biological`, `geological`,
 * `planetary mining locations`. The scan kinds are the code without its
 * prefix; a code with no wording of its own is shown with spaces.
 */
export function bodySignalLabel(code: string, count: number): string {
  if (code === MINING_LOCATION_SIGNAL) {
    return count === 1
      ? 'planetary mining location'
      : 'planetary mining locations';
  }
  return code.replace(/^saa_signaltype_/u, '').replaceAll('_', ' ');
}

/** `2 biological · 19 planetary mining locations`, or null with no signals. */
export function bodySignalSummary(
  signals: readonly Readonly<{ signalType: string; count: number }>[],
): string | null {
  if (signals.length === 0) return null;
  return signals
    .map(
      (signal) =>
        `${signal.count} ${bodySignalLabel(signal.signalType, signal.count)}`,
    )
    .join(' · ');
}

/**
 * V3 station-type codes for fleet carriers. The importer files Spansh's
 * `Fleet Carrier` and `Drake-Class Carrier` under one vocabulary row, whose
 * public code is `fleet_carrier` when the vocabulary is seeded in source order
 * (`apps/importer/src/v3_spansh/pipeline.py`). Matching the `carrier` word
 * keeps this right if a database was seeded with the other spelling.
 */
const CARRIER_STATION_TYPE = /(?:^|_)carrier$/u;

/** Whether a catalogued station is a fleet carrier, which can move at any time. */
export function isFleetCarrier(stationType: string | null): boolean {
  return stationType !== null && CARRIER_STATION_TYPE.test(stationType);
}

/** Economy key → display name (`HighTech` → `High Tech`). */
export function ratingEconomyLabel(economy: string): string {
  return economy === 'HighTech' ? 'High Tech' : economy;
}

/** 0–1 → `72%`. */
export function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}
