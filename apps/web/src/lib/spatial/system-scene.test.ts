import { describe, expect, it } from 'vitest';

import {
  bodyFamilyFromClass,
  stellarPresentationSubtype,
  type BodyFamily,
} from './system-scene';
import { stellarPresentation } from './stellar-presentation';

describe('planet class presentation', () => {
  it.each<[string | null, BodyFamily]>([
    ['Earth-like world', { family: 'earth-like' }],
    ['Water world', { family: 'water-world' }],
    ['Ammonia world', { family: 'ammonia-world' }],
    ['High metal content world', { family: 'high-metal-content' }],
    ['Metal-rich body', { family: 'metal-rich' }],
    ['Rocky body', { family: 'rocky' }],
    ['Rocky Ice world', { family: 'rocky-ice' }],
    ['Rocky ice body', { family: 'rocky-ice' }],
    ['Icy body', { family: 'icy' }],
    ['Class I gas giant', { family: 'gas-giant', variant: 'I' }],
    ['Class II gas giant', { family: 'gas-giant', variant: 'II' }],
    ['Class III gas giant', { family: 'gas-giant', variant: 'III' }],
    ['Class IV gas giant', { family: 'gas-giant', variant: 'IV' }],
    ['Class V gas giant', { family: 'gas-giant', variant: 'V' }],
    [
      'Gas giant with water-based life',
      { family: 'gas-giant-life', variant: 'water' },
    ],
    [
      'Gas giant with ammonia-based life',
      { family: 'gas-giant-life', variant: 'ammonia' },
    ],
    [
      'Gas giant with water based life',
      { family: 'gas-giant-life', variant: 'water' },
    ],
    [
      'Gas giant with ammonia based life',
      { family: 'gas-giant-life', variant: 'ammonia' },
    ],
    ['Helium-rich gas giant', { family: 'helium-gas-giant' }],
    ['Helium gas giant', { family: 'helium-gas-giant' }],
    ['Water giant', { family: 'water-giant' }],
    [null, { family: 'unknown' }],
    ['', { family: 'unknown' }],
    ['Uncatalogued gas giant', { family: 'unknown' }],
    ['Earth', { family: 'unknown' }],
  ])('maps the retained class %s without guessing', (bodyClass, family) => {
    expect(bodyFamilyFromClass(bodyClass)).toEqual(family);
  });
});

describe('star class presentation', () => {
  it('phrases catalogued stellar classes so the shared presentation recognises them', () => {
    const glyph = (spectral: string, luminosity: string | null = null) =>
      stellarPresentation({
        type: 'Star',
        subtype:
          stellarPresentationSubtype({
            bodyType: 'star',
            spectralClass: spectral,
            luminosityClass: luminosity,
          }) ?? undefined,
      }).glyph;
    expect(glyph('G2', 'V')).toBe('main-sequence-g');
    expect(glyph('M5', 'Va')).toBe('main-sequence-m');
    expect(glyph('K3', 'III')).toBe('giant-warm');
    expect(glyph('DA')).toBe('white-dwarf');
    expect(glyph('N')).toBe('neutron');
    expect(glyph('H')).toBe('black-hole');
    // Catalogued classes carry numeric subclasses.
    expect(glyph('N0')).toBe('neutron');
    expect(glyph('H0')).toBe('black-hole');
    expect(glyph('DA6')).toBe('white-dwarf');
    expect(glyph('WC8')).toBe('wolf-rayet');
    expect(glyph('Y3')).toBe('brown-dwarf-y-t');
    expect(glyph('WC')).toBe('wolf-rayet');
    expect(glyph('TTS')).toBe('ttauri-herbig');
    expect(
      stellarPresentationSubtype({
        bodyType: 'planet',
        spectralClass: 'G2',
        luminosityClass: null,
      }),
    ).toBeNull();
  });
});
