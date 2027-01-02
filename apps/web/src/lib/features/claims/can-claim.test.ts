// The words of "Can I claim it?", on what the site answers for real systems
// (tests/test_can_claim.py writes the fixture and checks it).
import { describe, expect, it } from 'vitest';
import type { SystemClaimState } from '$lib/api/client';
import { claimLine, dayOf, lightYearsAway, sellerWords } from './can-claim';
import { CLAIM_STATES } from './fixtures';
import { buildWords, placeWords, planWords } from './my-place.svelte';

const NOW = Date.parse('2026-12-23T00:00:00Z');
const [NEAR, RUINS, FAR, SOL] = CLAIM_STATES;
const said = (
  state: SystemClaimState | null,
  more?: Parameters<typeof claimLine>[2],
) => claimLine(state, NOW, more);

describe('whether a system can be claimed, in words', () => {
  it('says yes, and from where, for one in reach', () => {
    const line = said(NEAR);
    expect(line).toMatchObject({
      tone: 'yes',
      words: 'You can claim it now',
      whole: 'You can claim it now: 4.8 ly from Wregoe ZN-X c28-28',
    });
    expect(line.seller?.station_name).toBe(NEAR.seller?.station_name);
    expect(line.behind.join(' ')).toContain('A claim reaches 15 ly.');
    expect(line.behind.join(' ')).toContain('Check it in the game');
  });

  it('says how far and at least how many claims beyond reach', () => {
    const line = said(FAR);
    expect(line).toMatchObject({
      tone: 'not-yet',
      words: 'Too far to claim: 7+ colonies first',
      whole: 'Too far to claim: 7+ colonies first, nearest seller 114 ly away',
    });
    expect(line.seller?.system_name).toBe('Deriv-Dar');
  });

  it('does not say yes where players report that the game refuses', () => {
    const line = said(RUINS);
    expect(line.tone).toBe('not-yet');
    expect(line.words).toBe('The game may not let you claim it');
    expect(line.whole).toBe(
      'The game may not let you claim it: something is there already',
    );
    expect(line.behind[0]).toMatch(/^It has Guardian signals\. Players/u);
    expect(line.mayBeRefused).toBe(true);
  });

  it('says yes where the only signal is a Human one, and what was seen behind it', () => {
    // Wregoe DB-W b57-2: one Human signal, of October 2023, and nothing else.
    // Bridger City in Wregoe BQ-X b56-5 sells claims 12.2 ly from it.
    const state: SystemClaimState = {
      ...NEAR,
      seller: {
        ...NEAR.seller!,
        station_name: 'Bridger City',
        system_name: 'Wregoe BQ-X b56-5',
        distance_ly: 12.160934,
      },
      seen_signals: [{ signal: 'Human', seen_at: '2023-10-21T03:45:53Z' }],
    };
    const line = said(state);
    expect(line).toMatchObject({
      tone: 'yes',
      words: 'You can claim it now',
      whole: 'You can claim it now: 12.2 ly from Wregoe BQ-X b56-5',
      inReach: NEAR.system_id64,
    });
    expect(line.mayBeRefused).toBeUndefined();
    expect(line.behind).toEqual([
      'It has a Human signal, last seen in October 2023. That is mostly a fleet carrier that was parked there, and such systems have been claimed. If the game put something there itself, it refuses the claim.',
      'A claim reaches 15 ly. The game can still refuse one, for a permit say. Check it in the game before you fly.',
    ]);
    // The ruins' own Human signals are not what stops a claim there.
    expect(RUINS.seen_signals).toEqual([
      { signal: 'Human', seen_at: '2026-12-22T22:01:05Z' },
    ]);
    expect(said({ ...RUINS, special_signals: [] }).behind[0]).toMatch(
      /^It has a Human signal, last seen in December 2026\./u,
    );
    // With no day on record it says so in fewer words.
    expect(
      said({ ...state, seen_signals: [{ signal: 'Human' }] }).behind[0],
    ).toMatch(/^It has a Human signal\. That is mostly/u);
  });

  it('says yes where Thargoids were last seen in the war', () => {
    // As Hyades Sector DQ-O b6-0: seen before players could claim.
    const line = said({
      ...NEAR,
      seen_signals: [{ signal: 'Thargoid', seen_at: '2023-08-14T10:00:00Z' }],
    });
    expect(line.tone).toBe('yes');
    expect(line.behind[0]).toBe(
      'Thargoids were here in the war, last seen in August 2023. Such systems have been claimed since.',
    );
    // Seen since, the site names them among what stops a claim.
    expect(said({ ...NEAR, special_signals: ['Thargoid'] }).whole).toBe(
      'The game may not let you claim it: something is there already',
    );
  });

  it('does not say yes where the game itself put a site, whatever the signals', () => {
    // DG Canum Venaticorum has an old INRA base and Human signals; Charick
    // Drift a generation ship and no signal on record.
    const base = said({
      ...NEAR,
      seen_signals: [{ signal: 'Human', seen_at: '2026-12-19T18:52:50Z' }],
      placed_site: 'inra_base',
    });
    expect(base).toMatchObject({
      tone: 'not-yet',
      words: 'The game will most likely not let you claim it',
      whole:
        'The game will most likely not let you claim it: an old base stands here',
      mayBeRefused: true,
      inReach: NEAR.system_id64,
    });
    expect(base.behind).toEqual([
      'An old base stands here. The game put it there, and nobody has a colony in any system known to have such a site.',
      'Check it in the game before you fly.',
    ]);
    expect(said({ ...NEAR, placed_site: 'generation_ship' }).whole).toBe(
      'The game will most likely not let you claim it: a generation ship is here',
    );
    expect(said({ ...NEAR, placed_site: 'abandoned_settlement' }).whole).toBe(
      'The game will most likely not let you claim it: an abandoned settlement stands here',
    );
    // Out of a claim's reach, that is what is said first.
    expect(said({ ...FAR, placed_site: 'inra_base' }).words).toMatch(
      /^Too far to claim/u,
    );
  });

  it('reads an answer from a site a moment older, which names neither', () => {
    const older = { ...NEAR };
    delete older.seen_signals;
    delete older.placed_site;
    expect(said(older)).toEqual(said(NEAR));
  });

  it('says that somebody lives there, with nothing behind it', () => {
    expect(said(SOL)).toMatchObject({
      tone: 'no',
      words: 'Somebody lives here',
      behind: [],
      seller: null,
    });
  });

  it('says what stands there and when it was seen', () => {
    const claimed: SystemClaimState = {
      ...NEAR,
      status: 'being_claimed',
      building: true,
      station_seen_at: '2026-12-20T00:00:00Z',
      seller: null,
      claims: null,
    };
    expect(said(claimed).words).toBe('Being claimed, seen 3 days ago');
    expect(said({ ...claimed, building: false }).words).toBe(
      'A station stands here, seen 3 days ago',
    );
  });

  it('asks whether an old claim has ended, and still says where one is sold', () => {
    const line = said({
      ...NEAR,
      status: 'claim_ended_unknown',
      station_seen_at: '2026-11-03T10:00:00Z',
    });
    expect(line.tone).toBe('not-yet');
    expect(line.whole).toBe(
      'Claim ended? A station was last seen here on 3 November',
    );
    expect(line.behind[0]).toContain('either finished or gave up');
    expect(line.seller).toEqual(NEAR.seller);
  });

  it('says that it is not known, and never yes, when the site cannot tell', () => {
    expect(said(null).tone).toBe('not-known');
    const nobody = said({
      ...NEAR,
      seller: null,
      claims: null,
      inhabited_ly: 4.3,
    });
    expect(nobody.tone).toBe('not-known');
    expect(nobody.behind[0]).toBe(
      'Somebody lives 4.3 ly away, but no station near is known to sell claims.',
    );
  });

  it('counts from the nearest people where nobody is known to sell', () => {
    const line = said({ ...FAR, seller: null, claims: 3 });
    expect(line.whole).toBe(
      'Too far to claim: 2+ colonies first, nearest people 37.9 ly away',
    );
    expect(line.behind[1]).toBe(
      'Nobody near it is known to sell claims. The nearest inhabited system is 37.9 ly away.',
    );
  });

  it('says that it is just over what a claim reaches, where the figure alone would not', () => {
    // Wregoe ZN-X c28-2 is 15.0008 ly from the nearest seller: 15.0 would be in
    // reach. Each further 15 ly takes one claim more, and has the same edge.
    const at = (distance_ly: number, claims: number) => {
      const line = said({
        ...FAR,
        claims,
        seller: { ...FAR.seller!, distance_ly },
      });
      return [line.whole, sellerWords(line.seller!, NOW).where];
    };
    expect(at(15.0008, 2)).toEqual([
      'Too far to claim: 1 colony or more first, nearest seller just over 15 ly away',
      'just over 15 ly away',
    ]);
    expect(at(30.04, 3)[1]).toBe('just over 30 ly away');
    expect(at(105.3, 8)[1]).toBe('just over 105 ly away');
    expect(at(15.06, 2)[1]).toBe('15.1 ly away');
    expect(at(29.96, 2)[1]).toBe('30.0 ly away');
    const nobody = said({
      ...FAR,
      seller: null,
      claims: 2,
      inhabited_ly: 15.0008,
    });
    expect(nobody.whole).toMatch(/nearest people just over 15 ly away$/u);
    expect(nobody.behind[1]).toMatch(/system is just over 15 ly away\.$/u);
    // In reach, to the last bit: nothing to add.
    expect(
      said({ ...NEAR, seller: { ...NEAR.seller!, distance_ly: 15 } }).whole,
    ).toBe('You can claim it now: 15.0 ly from Wregoe ZN-X c28-28');
  });

  it('says what has changed since a system was saved, and only then', () => {
    expect(said(SOL, { freeOn: '2026-12-20' })).toMatchObject({
      tone: 'news',
      words: 'Settled since you saved it (free on 20 December)',
    });
    expect(
      said({ ...SOL, status: 'being_claimed' }, { freeOn: '2025-12-20' }).words,
    ).toBe('Claimed since you saved it (free on 20 December 2025)');
    expect(said(NEAR, { freeOn: '2026-12-20' }).tone).toBe('yes');
  });

  it('calls the member’s own colony theirs, whatever the site says of it', () => {
    expect(said(SOL, { mine: true, freeOn: '2026-12-20' })).toMatchObject({
      tone: 'mine',
      words: 'Your colony',
    });
  });
});

describe('where the claim is sold, in words', () => {
  it('says what the station is, how far, and when it was last seen', () => {
    expect(sellerWords(NEAR.seller!, NOW)).toEqual({
      station: 'Planetary Port, 72 ls from its star',
      where: '4.8 ly away',
      seen: 'Last seen selling claims on 3 September.',
    });
    expect(
      sellerWords(
        {
          ...NEAR.seller!,
          station_type: null,
          distance_to_arrival_ls: null,
          seen_at: null,
        },
        NOW,
      ),
    ).toMatchObject({
      station: '',
      seen: 'Not known when it was last seen.',
    });
  });

  it('writes days and distances the same everywhere', () => {
    expect(dayOf('2025-12-03T23:30:00Z', NOW)).toBe('3 December 2025');
    expect(dayOf('not a day', NOW)).toBeNull();
    expect([4.79, 99.94, 114.4, 4993.2].map(lightYearsAway)).toEqual([
      '4.8 ly',
      '99.9 ly',
      '114 ly',
      '4,993 ly',
    ]);
  });
});

describe('what the member has in a system, in words', () => {
  const seen = { seen_at: '2026-12-22T22:00:00Z' };
  it.each([
    [
      { building: 2, complete: 4 },
      true,
      [seen],
      '4 finished. Your carrier is here, seen 2 hours ago.',
    ],
    // Its own line says what is being built.
    [{ building: 2, complete: 0 }, true, [], ''],
    [{ building: 0, complete: 0 }, true, [], 'Nothing built yet.'],
    // Nor is it so where some may be finished by now.
    [{ building: 0, complete: 0, may_be_finished: 3 }, true, [], ''],
    [
      { building: 1, complete: 0, may_be_finished: 3 },
      false,
      [],
      'Building sites you docked at: 1 being built, 3 may be finished.',
    ],
    [
      { building: 1, complete: 0 },
      false,
      [],
      'Building sites you docked at: 1 being built.',
    ],
    [null, false, [seen, seen], '2 of your carriers are here.'],
    // The other one is somewhere else.
    [
      null,
      false,
      [{ ...seen, name: 'BBB-000 (Test Commander Two)' }],
      'Your carrier BBB-000 (Test Commander Two) is here, seen 2 hours ago.',
    ],
    [null, false, [], ''],
  ])('%j, theirs: %s', (builds, mine, carriers, words) => {
    expect(placeWords(builds, mine, carriers, NOW)).toBe(words);
  });

  it('counts the plan, and names what is being built', () => {
    const counts = { complete: 20, building: 0, planned: 24, failed: 0 };
    expect(planWords(counts)).toBe('20 finished, 24 planned');
    const sites = ['Judson Depot', 'Womack Landing', 'Attlee City'].map(
      (name, at) => ({ market_id: at, name, progress: 0.624 - at / 10 }),
    );
    expect(buildWords(sites, 18_318)).toBe(
      'Judson Depot 62% and 2 more. 18,318 t still to deliver.',
    );
    expect(buildWords(sites, 18_318, { may_be_finished: 12 })).toBe(
      'Judson Depot 62% and 2 more. 18,318 t still to deliver. 12 more may be finished.',
    );
    expect(
      buildWords(sites, 18_318, { may_be_finished: 1, unticked: 2 }),
    ).toMatch(/deliver\. 1 more may be finished and 2 are unticked\.$/u);
    expect(buildWords(sites, 18_318, { unticked: 1 })).toMatch(
      /deliver\. 1 more is unticked\.$/u,
    );
    // The sites are not here yet, or could not be read.
    expect(buildWords([], 40)).toBe('40 t still to deliver.');
  });
});
