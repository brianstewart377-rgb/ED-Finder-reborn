import { describe, expect, it } from 'vitest';
import {
  bodySignalLabel,
  bodySignalSummary,
  hotspotLabel,
  hotspotSummary,
  isFleetCarrier,
  percent,
  ratingEconomyLabel,
  titleFromCode,
} from './system-detail-format';

describe('Inspect display wording', () => {
  it('words governed catalogue codes without inventing values', () => {
    expect(titleFromCode('metal_rich')).toBe('Metal Rich');
    expect(titleFromCode('high_tech')).toBe('High Tech');
    expect(titleFromCode('coriolis_starport')).toBe('Coriolis Starport');
    expect(titleFromCode('')).toBeNull();
    expect(titleFromCode(null)).toBeNull();
  });

  it('names every governed hotspot and falls back for an unmapped code', () => {
    expect(hotspotLabel('lowtemperaturediamond')).toBe(
      'Low Temperature Diamond',
    );
    expect(hotspotLabel('opal')).toBe('Void Opal');
    expect(hotspotLabel('painite')).toBe('Painite');
    expect(hotspotLabel('new_mineral')).toBe('New Mineral');
    expect(
      hotspotSummary([
        { signalType: 'platinum', count: 2 },
        { signalType: 'painite', count: 1 },
      ]),
    ).toBe('2 Platinum · 1 Painite');
    expect(hotspotSummary([])).toBeNull();
  });

  it("words a body's signals, with the game's name for mining locations", () => {
    // Alioth 3 a in Spansh's record of 8 Sept 2026: 21 mining locations,
    // 3 geological and 6 human signals.
    expect(
      bodySignalSummary([
        { signalType: 'saa_signaltype_geological', count: 3 },
        { signalType: 'saa_signaltype_human', count: 6 },
        { signalType: 'planetarymininglocation_name', count: 21 },
      ]),
    ).toBe('3 geological · 6 human · 21 planetary mining locations');
    expect(bodySignalLabel('planetarymininglocation_name', 1)).toBe(
      'planetary mining location',
    );
    // The code itself is never shown.
    expect(bodySignalLabel('planetarymininglocation_name', 4)).not.toContain(
      'planetarymininglocation',
    );
    expect(bodySignalLabel('saa_signaltype_planetanomaly', 2)).toBe(
      'planetanomaly',
    );
    expect(bodySignalLabel('some_new_kind', 2)).toBe('some new kind');
    expect(bodySignalSummary([])).toBeNull();
  });

  it('recognises fleet carriers by their governed station-type code', () => {
    expect(isFleetCarrier('fleet_carrier')).toBe(true);
    expect(isFleetCarrier('drake_class_carrier')).toBe(true);
    expect(isFleetCarrier('coriolis_starport')).toBe(false);
    expect(isFleetCarrier('megaship')).toBe(false);
    expect(isFleetCarrier('space_construction_depot')).toBe(false);
    expect(isFleetCarrier('carriers_rest')).toBe(false);
    expect(isFleetCarrier(null)).toBe(false);
  });

  it('words an economy and a share', () => {
    expect(ratingEconomyLabel('HighTech')).toBe('High Tech');
    expect(ratingEconomyLabel('Extraction')).toBe('Extraction');
    expect(percent(0.72)).toBe('72%');
    expect(percent(0.005)).toBe('1%');
  });
});
