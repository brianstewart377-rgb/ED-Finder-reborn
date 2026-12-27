import { describe, expect, it } from 'vitest';
import type { HaulTritium } from '$lib/api/client';
import spansh from './__fixtures__/spansh-carrier-jumps.json';
import { carrierFuel, jumpFuel, jumpsTo } from './carrier-fuel';

const NOW = new Date('2026-12-23T12:00:00Z').valueOf();
/** The carrier of the real status lines, 1,703 t free, on a way of 1,730 ly. */
const PLACE = {
  distance_ly: 1730,
  fuel_t: 290,
  fuel_at: '2026-12-23T10:00:00Z',
  tritium_t: 0,
  used_t: 23_297,
};
const NEAR: HaulTritium = {
  station_name: 'Test Port',
  system_id64: '10477373803',
  system_name: 'Sol',
  distance_ly: 12,
  largest_pad: 'L',
  supply: 9_400,
  market_updated_at: '2026-12-20T10:00:00Z',
  old: false,
};
const said = (more: object, loadT = 0) =>
  carrierFuel({ ...PLACE, ...more }, NOW, loadT);

describe('what a jump takes', () => {
  it('is what Spansh’s planner says, for every jump of three routes', () => {
    expect(spansh.jumps).toHaveLength(62);
    expect(
      spansh.jumps.map(([ly, used, tank]) => jumpFuel(ly, used, tank)),
    ).toEqual(spansh.jumps.map(([, , , tonnes]) => tonnes));
  });

  it('is what players and the wiki report, and holds the one jump we have the lines of', () => {
    // "approximately 68 units ... for a single 500 ly jump", with nothing aboard.
    expect(jumpFuel(500, 0, 0)).toBe(68);
    // 290 t before and 187 t after, 23,297 t taken. How far it was is not in
    // the lines: by the sum, 403 ly, which a carrier can jump.
    expect(jumpFuel(403, 23_297, 290)).toBe(290 - 187);
  });
});

describe('the line about a carrier’s fuel', () => {
  it('says the jumps, what they take and what it has, and who sells more', () => {
    expect(jumpsTo(PLACE.distance_ly)).toBe('4 jumps');
    expect(jumpsTo(500)).toBe('1 jump');
    const line = said({ tritium_near: NEAR });
    // Four jumps of 432.5 ly at 110 t.
    expect(line).toMatchObject({
      cost: 'about 440 t of tritium',
      has: 'In the tank: 290 t.',
      enough: false,
      seller: { station: 'Test Port', system: 'Sol', away: '12 ly' },
    });
    expect(line!.help).toBe(
      'Players’ sum, for jumps of up to 500 ly: 5 t a jump, and more the further it goes and the fuller it is. ' +
        'The tank is as it was 2 hours ago: open Carrier Management after you fill it or it has jumped. ' +
        'The seller is the nearest to the carrier with a large pad. It had 9,400 t on 20 December. Carriers that sell it are not known here.',
    );
  });

  it('says to the minute what a seller had, where a player looked since', () => {
    const near = {
      ...NEAR,
      live: true,
      market_updated_at: new Date(NOW - 20 * 60_000).toISOString(),
    };
    expect(said({ tritium_near: near })!.help).toContain(
      'It had 9,400 t 20 minutes ago.',
    );
  });

  it('counts the fuel in the hold, and names no seller when there is enough', () => {
    const line = said({ tritium_t: 500, tritium_near: NEAR });
    expect(line).toMatchObject({
      has: 'In the tank: 290 t, and 500 t in the hold.',
      enough: true,
      seller: null,
    });
    expect(line!.help).not.toContain('seller');
  });

  it('counts what is still to go aboard, never past what a carrier holds', () => {
    const empty = { used_t: 5_000 };
    expect(said(empty)!.cost).toBe('about 290 t of tritium');
    expect(said(empty, 15_000)!.cost).toBe('about 420 t of tritium');
    expect(said(empty, 15_000)!.help).toContain('with this load aboard');
    expect(said(empty, 90_000)!.cost).toBe(said({ used_t: 25_000 })!.cost);
  });

  it('says what it can when something is not known', () => {
    // Before the plugin sends the tank: a full one is reckoned with.
    expect(
      said({ fuel_t: null, fuel_at: null, tritium_near: NEAR }),
    ).toMatchObject({
      cost: 'about 450 t of tritium',
      has: null,
      enough: null,
      seller: { station: 'Test Port' },
    });
    // How full it is is not known: the jumps and the tank alone.
    expect(said({ used_t: null })).toMatchObject({
      cost: null,
      has: 'In the tank: 290 t.',
      enough: null,
    });
    expect(said({ used_t: null, fuel_t: null })).toBeNull();
    // It is there already, or nobody knows where it is.
    expect(said({ distance_ly: 0 })).toBeNull();
    expect(said({ distance_ly: null })).toBeNull();
    expect([jumpsTo(0), jumpsTo(null)]).toEqual([null, null]);
  });

  it('says so of a seller with no large pad known', () => {
    const { help } = said({ tritium_near: { ...NEAR, largest_pad: 'M' } })!;
    expect(help).toContain('to the carrier, with no large pad known. It had');
  });
});
