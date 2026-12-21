// What the card for a chosen body says: the body's facts in plain words, and
// what a port built there would start with. That last part is read from
// Plan's own check of a port that is not in the plan; nothing here works out
// an economy or adds a rule of its own.
import type {
  EconomyNoteV1,
  PlanBodiesV1,
  PlanEvaluationV1,
  PlanFacilityV1,
  PlanRequestV1,
  PlanSystemBodyV1,
} from '$lib/api';
import { facilityFitsLocation, type PlannerLocation } from './locations';
import { facilitySlotKind, toPlanRequest, type PlannerModel } from './model';

export const NOT_KNOWN = 'Not known';

/** One line of the card: what it is, and what the body has. */
export interface BodyFact {
  label: string;
  value: string;
}

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The kind of body Plan's galaxy data gives, in words. */
export const KIND_WORDS: Readonly<
  Record<NonNullable<PlanSystemBodyV1['economy_kind']>, string | null>
> = {
  black_hole: 'Black hole',
  neutron_star: 'Neutron star',
  white_dwarf: 'White dwarf',
  brown_dwarf: 'Brown dwarf',
  // Any other star: "Star" says it.
  other_star: null,
  earth_like_world: 'Earth-like world',
  water_world: 'Water world',
  ammonia_world: 'Ammonia world',
  gas_giant: 'Gas giant',
  high_metal_content_world: 'High metal content world',
  metal_rich_body: 'Metal-rich body',
  rocky_ice_body: 'Rocky ice body',
  rocky_body: 'Rocky body',
  icy_body: 'Icy body',
};

/** "Water world (planet)", "White dwarf (star)", "Star", or "Not known". */
export function bodyTypeWords(body: PlanSystemBodyV1): string {
  const type = body.body_type?.trim()
    ? sentence(body.body_type.trim().replace(/[_-]+/g, ' ').toLowerCase())
    : null;
  const kind = body.economy_kind ? KIND_WORDS[body.economy_kind] : null;
  if (kind && type) return `${kind} (${type.toLowerCase()})`;
  return kind ?? type ?? NOT_KNOWN;
}

/**
 * The heading of a body's card: what the body is called in the body list,
 * said as a body ("Body 4", "Star B"), and what kind it is ("Icy body",
 * "Gas giant", "Star", "Asteroid belt") where that is known.
 */
export function bodyCardHeading(
  location: PlannerLocation,
  shortName: string,
): { name: string; kind: string | null } {
  if (location.belt) return { name: shortName, kind: 'Asteroid belt' };
  const body = location.body;
  const star = body ? isStar(body) : false;
  // A short name that is only the body's place in the system ("4", "10 a",
  // "B") reads as a number: say what it is. A name of its own stays as it is.
  const name =
    shortName !== location.name
      ? `${star ? 'Star' : 'Body'} ${shortName}`
      : shortName;
  if (!body) return { name, kind: null };
  const kind = body.economy_kind ? KIND_WORDS[body.economy_kind] : null;
  const type = body.body_type?.trim()
    ? sentence(body.body_type.trim().replace(/[_-]+/g, ' ').toLowerCase())
    : null;
  return { name, kind: kind ?? type };
}

function isStar(body: PlanSystemBodyV1): boolean {
  return body.body_type?.trim().toLowerCase() === 'star';
}

function measured(value: number | null, unit: string): string {
  return value === null || !Number.isFinite(value)
    ? NOT_KNOWN
    : `${whole.format(value)} ${unit}`;
}

/** "0.45 g": the body's surface gravity, to two places. */
export function gravityWords(value: number | null): string {
  return value === null || !Number.isFinite(value)
    ? NOT_KNOWN
    : `${value.toFixed(2)} g`;
}

function yesNo(value: boolean | null | undefined): string {
  return value == null ? NOT_KNOWN : value ? 'Yes' : 'No';
}

/** "Pristine" … "Depleted": the reserve level the galaxy data records. */
export function reserveWords(value: string | null | undefined): string {
  return value?.trim() ? sentence(value.trim().toLowerCase()) : NOT_KNOWN;
}

function atmosphereWords(value: string | null): string {
  const text = value?.trim();
  if (!text) return NOT_KNOWN;
  return /^no atmosphere$/i.test(text) ? 'None' : text;
}

function signalWords(count: number, complete: boolean | null): string {
  if (count > 0) return whole.format(count);
  // A body whose signals were never all read may still have some: the plan
  // sends such a nought to Plan's check as not known, and so does the card.
  return complete === true ? 'None' : NOT_KNOWN;
}

function volcanismWords(body: PlanSystemBodyV1): string {
  const text = body.volcanism?.trim();
  if (text) return /^no volcanism$/i.test(text) ? 'None' : text;
  if (body.volcanism_present === true) return 'Yes';
  if (body.volcanism_present === false) return 'None';
  return NOT_KNOWN;
}

function terraformWords(body: PlanSystemBodyV1): string {
  const text = body.terraforming_state?.trim();
  if (text) return /^not terraformable$/i.test(text) ? 'No' : text;
  return yesNo(body.terraformable);
}

function ringWords(body: PlanSystemBodyV1, bodies: PlanBodiesV1): string {
  if (body.has_rings) return 'Yes';
  const belts = bodies.belts.filter(
    (belt) =>
      belt.lifecycle_state === 'ACTIVE' && belt.parent_body_id === body.body_id,
  ).length;
  if (belts === 1) return 'An asteroid belt';
  return belts > 1 ? `${belts} asteroid belts` : 'No';
}

/**
 * What the body is: its type, distance, gravity, temperature, size, whether
 * it can be landed on, its atmosphere, and the system's reserves. A star has
 * no surface, so it has no gravity, landing or atmosphere line.
 */
export function bodyFacts(
  location: PlannerLocation,
  bodies: PlanBodiesV1,
): BodyFact[] {
  const reserves = {
    label: 'System reserves',
    value: reserveWords(bodies.reserve_level),
  };
  if (location.belt) {
    const ring = location.belt.ring_type?.trim();
    return [
      {
        label: 'Type',
        value: ring ? `Asteroid belt (${ring.toLowerCase()})` : 'Asteroid belt',
      },
      { label: 'Belt reserves', value: reserveWords(location.belt.reserve) },
      { label: 'Landable', value: 'No' },
      reserves,
    ];
  }
  const body = location.body;
  if (!body) return [reserves];
  const star = isStar(body);
  return [
    { label: 'Type', value: bodyTypeWords(body) },
    {
      label: 'Distance from arrival',
      value: measured(body.distance_from_arrival_ls, 'ls'),
    },
    ...(star
      ? []
      : [{ label: 'Gravity', value: gravityWords(body.surface_gravity_g) }]),
    {
      label: 'Surface temperature',
      value: measured(body.surface_temperature_k, 'K'),
    },
    { label: 'Radius', value: measured(body.radius_km, 'km') },
    ...(star
      ? []
      : [
          { label: 'Landable', value: yesNo(body.is_landable) },
          { label: 'Atmosphere', value: atmosphereWords(body.atmosphere) },
        ]),
    reserves,
  ];
}

/** What the body has: signals, volcanism, rings, terraforming, tidal lock. */
export function bodyFeatures(
  location: PlannerLocation,
  bodies: PlanBodiesV1,
): BodyFact[] {
  const body = location.body;
  if (!body) return [];
  const rings = { label: 'Rings', value: ringWords(body, bodies) };
  if (isStar(body)) return [rings];
  return [
    {
      label: 'Biological signals',
      value: signalWords(body.biological_signals, body.signals_complete),
    },
    {
      label: 'Geological signals',
      value: signalWords(body.geological_signals, body.signals_complete),
    },
    { label: 'Volcanism', value: volcanismWords(body) },
    rings,
    { label: 'Terraformable', value: terraformWords(body) },
    { label: 'Tidally locked', value: yesNo(body.tidally_locked) },
  ];
}

/** The catalogue's Coriolis, or for a belt the Asteroid Base. */
const PORT_TO_TRY = { body: 'coriolis_station', belt: 'asteroid_base' };

/**
 * The port the card asks Plan's check about: a Coriolis, which takes its
 * economies from the body (a colony economy), on a body; the Asteroid Base,
 * the one port a belt takes, on a belt. Should the catalogue lose either, the
 * first port of the same sort that fits is tried instead.
 */
export function portToTry(
  facilities: readonly PlanFacilityV1[],
  location: PlannerLocation,
): PlanFacilityV1 | undefined {
  const fits = (facility: PlanFacilityV1) =>
    facility.is_port &&
    facilitySlotKind(facility) === 'orbital' &&
    facilityFitsLocation(facility, location) &&
    (location.kind === 'belt' || facility.economy === 'Colony');
  const preferred = facilities.find(
    (facility) => facility.id === PORT_TO_TRY[location.kind],
  );
  return preferred && fits(preferred) ? preferred : facilities.find(fits);
}

/** The site id of the port that is not in the plan. */
export const PORT_START_SITE_ID = 'port-start-preview';

/**
 * Plan's check, asked about the port alone on this system's bodies. What a
 * port starts with comes from its body and its system only (links from other
 * builds come on top), so the plan's own builds are left out: the answer is
 * the same however the plan changes, the preview cache keeps it, and a plan
 * of 300 builds or one the check refuses still gets one.
 */
export function portStartRequest(
  model: PlannerModel,
  bodies: PlanBodiesV1,
  location: PlannerLocation,
  facility: PlanFacilityV1,
): PlanRequestV1 {
  return {
    ...toPlanRequest({ ...model, sites: [] }, bodies),
    sites: [
      {
        site_id: PORT_START_SITE_ID,
        facility_id: facility.id,
        body_ref: location.body_ref,
        slot_kind: facilitySlotKind(facility),
        status: 'planned',
        name: '',
      },
    ],
  };
}

/** One rise or fall in an economy the port starts with, and why. */
export interface PortStartChange {
  condition: string;
  words: string;
  delta: number;
}

/** One economy the port starts with: from where, what changes it, the total. */
export interface PortStartEconomy {
  name: string;
  base: number;
  changes: PortStartChange[];
  /** Raised to the lowest strength an economy has. */
  floored: boolean;
  total: number;
}

export interface PortStart {
  economies: PortStartEconomy[];
  /** What Plan does not know about the body or the system, in words. */
  unknowns: string[];
}

/** The conditions of Plan's check that raise or lower an economy, in words. */
const CONDITION_WORDS: Readonly<Record<string, string>> = {
  orbiting_earth_like_world: 'an Earth-like world',
  orbiting_water_world: 'a water world',
  orbiting_ammonia_world: 'an ammonia world',
  on_or_orbiting_body_with_organics: 'biological signals',
  on_or_orbiting_body_with_geologicals: 'geological signals',
  on_or_orbiting_icy_body: 'an icy body',
  on_or_orbiting_rocky_ice_body: 'a rocky ice body',
  on_or_orbiting_planet_tidally_locked_to_star: 'tidally locked to its star',
  orbiting_moon_tidally_locked_to_planet_tidally_locked_to_star:
    'a moon tidally locked to a planet that is tidally locked to its star',
  on_moon_tidally_locked_to_planet_tidally_locked_to_star:
    'a moon tidally locked to a planet that is tidally locked to its star',
  on_or_orbiting_terraformable_body: 'terraformable',
  system_major_or_pristine_resources:
    "the system's reserves are major or pristine",
  system_low_or_depleted_resources: "the system's reserves are low or depleted",
  on_or_orbiting_body_with_volcanism: 'volcanism',
  system_with_black_hole: 'a black hole in the system',
  system_with_white_dwarf: 'a white dwarf in the system',
  system_with_neutron_star: 'a neutron star in the system',
};

export function conditionWords(condition: string): string {
  return Object.hasOwn(CONDITION_WORDS, condition)
    ? CONDITION_WORDS[condition]
    : condition.replace(/_+/g, ' ').trim();
}

/** Plan's notes on facts it lacks, in plain words; others as Plan says them. */
const NOTE_WORDS: Readonly<Record<string, string>> = {
  unknown_body_kind:
    'What kind of body it is: a port here takes no economies from it.',
  unknown_geological_signals: 'Geological signals: counted as none.',
  unknown_biological_signals: 'Biological signals: counted as none.',
  unknown_volcanism: 'Volcanism: nothing is added or taken away for it.',
  unknown_tidal_lock: 'Tidal lock: counted as not locked.',
  unknown_reserve:
    "The system's reserves: nothing is added or taken away for them.",
};

function noteWords(note: EconomyNoteV1): string {
  return Object.hasOwn(NOTE_WORDS, note.code)
    ? NOTE_WORDS[note.code]
    : note.message;
}

/**
 * The port's own economies from Plan's answer: each with what it starts at,
 * every rise and fall and its reason, and its total. Links from other builds
 * are not part of it. Nothing when the answer has no such port.
 */
export function portStart(
  answer: PlanEvaluationV1,
  bodyRef: string,
): PortStart | null {
  const port = answer.economies.after_plan.find(
    (item) => item.site_id === PORT_START_SITE_ID,
  );
  if (!port) return null;
  const economies = port.economies.flatMap((economy) => {
    const own = economy.items.filter((item) => item.kind === 'own');
    if (!own.length) return [];
    return [
      {
        name: economy.name,
        base: own.reduce((total, item) => total + item.base, 0),
        changes: own.flatMap((item) =>
          item.modifiers.map((modifier) => ({
            condition: modifier.condition,
            words: conditionWords(modifier.condition),
            delta: modifier.delta,
          })),
        ),
        floored: own.some((item) => item.floored),
        total: own.reduce((total, item) => total + item.value, 0),
      },
    ];
  });
  const unknowns = [
    ...new Set(
      answer.economies.notes
        .filter(
          (note) =>
            // Said on each economy that is raised to the lowest strength.
            note.code !== 'floor_applied' &&
            (note.site_id === PORT_START_SITE_ID ||
              (note.site_id === null &&
                (note.body_ref === bodyRef || note.body_ref === null))),
        )
        .map(noteWords),
    ),
  ];
  return { economies, unknowns };
}
