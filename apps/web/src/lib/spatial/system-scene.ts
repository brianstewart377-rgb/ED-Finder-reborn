/**
 * What a body is called and which family it is of, from its class alone: the
 * same rule for every page and for the System Map's drawing.
 */
import type { SystemDetailBody } from '$lib/api/client';
import { stellarFamilyFromCatalogue } from './stellar-presentation';

export type BodyFamily =
  | Readonly<{
      family:
        | 'earth-like'
        | 'water-world'
        | 'ammonia-world'
        | 'high-metal-content'
        | 'metal-rich'
        | 'rocky'
        | 'rocky-ice'
        | 'icy'
        | 'helium-gas-giant'
        | 'water-giant'
        | 'unknown';
    }>
  | Readonly<{ family: 'gas-giant'; variant: 'I' | 'II' | 'III' | 'IV' | 'V' }>
  | Readonly<{ family: 'gas-giant-life'; variant: 'water' | 'ammonia' }>;

const BODY_TYPE_LABELS: Readonly<Record<string, string>> = {
  star: 'Star',
  planet: 'Planet',
  barycentre: 'Barycentre',
  belt_cluster: 'Belt cluster',
};

/** Display label for a V3 public body-type code. */
export function bodyTypeLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  return BODY_TYPE_LABELS[code] ?? code.replaceAll('_', ' ');
}

/** Classify the retained class fact for presentation, never from other body data. */
export function bodyFamilyFromClass(bodyClass: string | null): BodyFamily {
  switch (bodyClass?.trim().toLowerCase()) {
    case 'earth-like world':
      return { family: 'earth-like' };
    case 'water world':
      return { family: 'water-world' };
    case 'ammonia world':
      return { family: 'ammonia-world' };
    case 'high metal content world':
      return { family: 'high-metal-content' };
    case 'metal-rich body':
      return { family: 'metal-rich' };
    case 'rocky body':
      return { family: 'rocky' };
    case 'rocky ice world':
    case 'rocky ice body':
      return { family: 'rocky-ice' };
    case 'icy body':
      return { family: 'icy' };
    case 'class i gas giant':
      return { family: 'gas-giant', variant: 'I' };
    case 'class ii gas giant':
      return { family: 'gas-giant', variant: 'II' };
    case 'class iii gas giant':
      return { family: 'gas-giant', variant: 'III' };
    case 'class iv gas giant':
      return { family: 'gas-giant', variant: 'IV' };
    case 'class v gas giant':
      return { family: 'gas-giant', variant: 'V' };
    case 'gas giant with water-based life':
    case 'gas giant with water based life':
      return { family: 'gas-giant-life', variant: 'water' };
    case 'gas giant with ammonia-based life':
    case 'gas giant with ammonia based life':
      return { family: 'gas-giant-life', variant: 'ammonia' };
    case 'helium-rich gas giant':
    case 'helium gas giant':
      return { family: 'helium-gas-giant' };
    case 'water giant':
      return { family: 'water-giant' };
    default:
      return { family: 'unknown' };
  }
}

type BodyFamilyPresentation = Readonly<{
  label: string;
  colour: readonly [number, number, number];
}>;

/** The legend and renderer share a restrained, illustrative (not observed) palette. */
export const BODY_FAMILY_PRESENTATIONS = {
  'earth-like': { label: 'Earth-like', colour: [0.16, 0.58, 0.57] },
  'water-world': { label: 'Water world', colour: [0.12, 0.32, 0.64] },
  'ammonia-world': { label: 'Ammonia world', colour: [0.62, 0.39, 0.22] },
  'high-metal-content': {
    label: 'High metal content',
    colour: [0.52, 0.46, 0.4],
  },
  'metal-rich': { label: 'Metal-rich', colour: [0.34, 0.3, 0.28] },
  rocky: { label: 'Rocky', colour: [0.72, 0.57, 0.4] },
  'rocky-ice': { label: 'Rocky ice', colour: [0.62, 0.7, 0.76] },
  icy: { label: 'Icy', colour: [0.82, 0.92, 0.97] },
  'gas-giant-I': { label: 'Gas giant · I', colour: [0.8, 0.78, 0.67] },
  'gas-giant-II': { label: 'Gas giant · II', colour: [0.88, 0.76, 0.53] },
  'gas-giant-III': { label: 'Gas giant · III', colour: [0.42, 0.56, 0.68] },
  'gas-giant-IV': { label: 'Gas giant · IV', colour: [0.67, 0.35, 0.24] },
  'gas-giant-V': { label: 'Gas giant · V', colour: [0.46, 0.15, 0.13] },
  'gas-giant-life-water': {
    label: 'Life-bearing giant · water',
    colour: [0.41, 0.63, 0.46],
  },
  'gas-giant-life-ammonia': {
    label: 'Life-bearing giant · ammonia',
    colour: [0.61, 0.45, 0.68],
  },
  'helium-gas-giant': { label: 'Helium gas giant', colour: [0.88, 0.84, 0.75] },
  'water-giant': { label: 'Water giant', colour: [0.64, 0.83, 0.94] },
  unknown: { label: 'Unknown class', colour: [0.48, 0.48, 0.52] },
} as const satisfies Readonly<Record<string, BodyFamilyPresentation>>;

/** Spectral + luminosity class as catalogued, e.g. `G2 V`. */
export function stellarClassification(
  body: Pick<SystemDetailBody, 'spectralClass' | 'luminosityClass'>,
): string | null {
  const spectral = body.spectralClass?.trim();
  if (!spectral) return null;
  const luminosity = body.luminosityClass?.trim();
  return luminosity ? `${spectral} ${luminosity}` : spectral;
}

/**
 * Presentation-only stellar subtype phrased the way the shared stellar
 * presentation recognises classes (e.g. `G (G2 V) Star`, `White Dwarf (DA)
 * Star`). Derived from the catalogued spectral/luminosity class; never shown
 * as a catalogue fact.
 */
export function stellarPresentationSubtype(
  body: Pick<
    SystemDetailBody,
    'bodyType' | 'spectralClass' | 'luminosityClass'
  >,
): string | null {
  if (body.bodyType !== 'star') return null;
  const spectral = body.spectralClass?.trim();
  const full = stellarClassification(body);
  if (!spectral || !full) return null;
  const family = stellarFamilyFromCatalogue(spectral);
  if (family === 'neutron') return 'Neutron Star';
  if (family === 'supermassive-black-hole') return 'Supermassive Black Hole';
  if (family === 'black-hole') return 'Black Hole';
  if (family === 'white-dwarf') return `White Dwarf (${full}) Star`;
  if (family === 'wolf-rayet') return `Wolf-Rayet (${full}) Star`;
  if (family === 'TTS') return `T Tauri (${full}) Star`;
  if (family === 'AeBe') return `Herbig Ae/Be (${full}) Star`;
  if (family === 'carbon') return `${full} (Carbon) Star`;
  if (family.length === 1) return `${family} (${full}) Star`;
  return `${full} Star`;
}
