// What is said of rare stars and Earth-like worlds, and of how far that is known. The
// site's list is its own answer round Sol, and round Eta Carinae where it has none
// (tests/test_rare_stars.py); what is changed in it is said here.
import { describe, expect, it } from 'vitest';
import type { OnMapFound, RareStars } from '$lib/api/client';
import rareStars from '../../../../cypress/fixtures/journeys/rare-stars.json';
import {
  nearestOfEach,
  rareLine,
  rareNote,
  rareSystems,
  rareToDo,
  type RareOf,
} from './rare-stars';

const NEAR = rareStars.near as RareStars;
const OUTSIDE = rareStars.outside as RareStars;
const SOL = NEAR.shown[0].system_id64;
const DWARF = NEAR.shown[1].system_id64;
const ME = { id64: SOL, name: 'Sol', x: 0, y: 0, z: 0, star: null };
/** A real neutron star with an Earth-like world, as their own scans name it. */
const THAILE = '31639717276';
const OWN: Pick<OnMapFound, 'rare' | 'places'> = {
  places: {
    [THAILE]: {
      name: 'Thaile HW-V e2-7',
      x: 10124.09,
      y: -339.16,
      z: 4641.09,
      star: 'N',
    },
  },
  rare: {
    systems: 1,
    shown: [
      {
        system_id64: THAILE,
        kinds: [
          { kind: 'neutron', many: 1, arrival: true },
          { kind: 'earth-like', many: 1, arrival: false },
        ],
      },
    ],
  },
};
const note = (more: Partial<RareStars> = {}) =>
  rareNote(ME, { ...NEAR, ...more }, 'there', null)!;
const neutron: RareOf = {
  kind: 'neutron',
  many: 1,
  arrival: true,
  listed: true,
  scanned: false,
};

describe('which systems', () => {
  it('are those of the list and those they scanned, each once, and who says so', () => {
    const both = rareSystems(NEAR, OWN);
    expect(both.map(({ name }) => name)).toEqual([
      'Sol',
      'LP 634-1',
      'Thaile HW-V e2-7',
    ]);
    expect(both[1].kinds).toEqual([
      {
        kind: 'white-dwarf',
        many: 1,
        arrival: true,
        listed: true,
        scanned: false,
      },
    ]);
    expect(both[2]).toMatchObject({ star: 'N', place: { x: 10124.09 } });
    expect(
      both[2].kinds.map(({ listed, scanned }) => [listed, scanned]),
    ).toEqual([
      [false, true],
      [false, true],
    ]);
  });

  it('a system on both is one, with what either knows', () => {
    const list = {
      ...NEAR,
      shown: [
        {
          ...NEAR.shown[1],
          kinds: [{ kind: 'white-dwarf' as const, many: 1, arrival: null }],
        },
      ],
    };
    const [one, ...others] = rareSystems(list, {
      places: {},
      rare: {
        systems: 1,
        shown: [
          {
            system_id64: DWARF,
            kinds: [
              { kind: 'white-dwarf', many: 2, arrival: true },
              { kind: 'earth-like', many: 1, arrival: false },
            ],
          },
        ],
      },
    });
    expect(others).toEqual([]);
    expect(one.kinds).toEqual([
      {
        kind: 'white-dwarf',
        many: 2,
        arrival: true,
        listed: true,
        scanned: true,
      },
      {
        kind: 'earth-like',
        many: 1,
        arrival: false,
        listed: false,
        scanned: true,
      },
    ]);
  });

  it('has the nearest of each kind, by where they are', () => {
    const near = nearestOfEach(rareSystems(NEAR, OWN), ME);
    expect(
      near.map(({ one, system, ly }) => [
        one.kind,
        system.id64,
        Math.round(ly),
      ]),
    ).toEqual([
      ['earth-like', SOL, 0],
      ['white-dwarf', DWARF, 38],
      ['neutron', THAILE, 11142],
    ]);
    expect(nearestOfEach(rareSystems(NEAR, OWN), null)).toEqual([]);
  });
});

describe('the card', () => {
  const says = (one: Partial<RareOf>) =>
    rareLine({ ...neutron, ...one }).says.join('. ');

  it('never says what a jet gives without that it is risky', () => {
    for (const kind of ['neutron', 'white-dwarf'] as const) {
      expect(says({ kind })).toMatch(
        /With a fuel scoop fitted, fly through one of its jets in supercruise and your next jump goes further\. Risky: .*Drop out of supercruise in one and it can wreck the ship$/u,
      );
      // How much further is not the same for every ship.
      expect(says({ kind })).not.toMatch(/\d|times|half|%/u);
      expect(rareToDo({ ...neutron, kind })).toMatch(
        /: with a fuel scoop, a jet boosts the next jump\. Risky$/u,
      );
    }
    for (const kind of ['black-hole', 'earth-like'] as const) {
      expect(says({ kind })).not.toMatch(/jump|jet/u);
      expect(rareToDo({ ...neutron, kind })).not.toMatch(/jump|jet/u);
    }
  });

  it('says where in the system it is only as far as that is known', () => {
    expect(says({})).toMatch(/^The star you arrive at\. /u);
    expect(says({ arrival: false })).toMatch(/^Not the star you arrive at/u);
    expect(says({ arrival: null })).toMatch(
      /^Whether it is the star you arrive at is not known/u,
    );
    expect(says({ kind: 'earth-like', arrival: false })).toBe(
      'From ED-Finder’s list',
    );
  });

  it('of several it says of none what is known of one', () => {
    const two = { many: 2, scanned: true };
    expect(says(two)).toMatch(
      /^One of them is the star you arrive at\. You scanned one or more of them\. .*one of their jets/u,
    );
    expect(says({ ...two, arrival: false })).toMatch(
      /^None of them is the star you arrive at: they are further in\. /u,
    );
    expect(says({ ...two, arrival: null })).toMatch(
      /^Whether one of them is the star you arrive at is not known\. /u,
    );
    expect(says({ ...two, kind: 'earth-like', arrival: false })).toBe(
      'You scanned one or more of them',
    );
  });

  it('says who says so, and how many there are', () => {
    expect(says({ scanned: true })).toContain('You scanned it');
    expect(says({})).toContain('From ED-Finder’s list');
    expect(rareLine(neutron).title).toBe('Neutron star');
    expect(rareLine({ ...neutron, many: 2 }).title).toBe('2 neutron stars');
    expect(rareLine({ ...neutron, kind: 'earth-like' }).title).toBe(
      'Earth-like world',
    );
  });
});

describe('how far it is known', () => {
  it('near people it is the list, and elsewhere what they scanned', () => {
    expect(note()).toBe(
      'Within 50 ly of Sol, from ED-Finder’s list. Elsewhere: only those you scanned in these days.',
    );
  });

  it('names the system it was asked for, and not where they have gone on to', () => {
    expect(rareNote(ME, NEAR, 'there', 'Achenar')).toMatch(
      /^Within 50 ly of Achenar, /u,
    );
  });

  it('where the list ends before them nothing near them is known, and that is said', () => {
    expect(rareNote(ME, OUTSIDE, 'there', 'Eta Carinae')).toBe(
      'Eta Carinae is 3,756 ly from where people live, and ED-Finder’s list ends at 500 ly. So what is near it is not known. On the map: only those you scanned in these days.',
    );
  });

  it('at its edge it says that there is more it does not know', () => {
    expect(note({ people_ly: 450 })).not.toContain('not known');
    expect(note({ people_ly: 451 })).toContain(
      'as far as ED-Finder’s list goes: 500 ly from where people live. What is past that is not known.',
    );
  });

  it('a list that is being written again is never told as an empty place', () => {
    expect(note({ updating: true })).toContain(
      'The list is being written again, so some can be missing.',
    );
    const gone = { ...OUTSIDE, kept: false, people_ly: null };
    expect(rareNote(ME, gone, 'there', null)).toBe(
      'ED-Finder is writing its list of stars again, so what is near Sol is not known yet. On the map: only those you scanned in these days.',
    );
  });

  it('says how many have no star on record, and how many there are more of', () => {
    expect(note({ systems: 14_210, not_known: 1_204 })).toContain(
      '1,204 of the 14,210 systems there have no star on record.',
    );
    expect(note({ systems: 20, not_known: 1 })).toContain(
      '1 of the 20 systems there has no star on record.',
    );
    expect(
      note({
        totals: [
          { kind: 'white-dwarf', systems: 431 },
          { kind: 'earth-like', systems: 1 },
        ],
      }),
    ).toContain('On the map: 1 of 431 white dwarfs.');
  });

  it('says so where it could not be read, or they are nowhere', () => {
    expect(rareNote(ME, null, 'failed', null)).toContain('could not be read');
    expect(rareNote(ME, null, 'waiting', null)).toBeNull();
    expect(rareNote(null, null, 'waiting', null)).toContain(
      'Where you are is not known',
    );
  });
});
