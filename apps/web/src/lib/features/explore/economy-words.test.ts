import { economyPercent } from '$lib/features/plan/economy-presentation';
import { describe, expect, it } from 'vitest';
import type {
  EconomyCardPick,
  EconomyRule,
  EconomySystem,
} from '$lib/api/client';
import {
  hd52057,
  RECORDED_NAMES,
  recorded,
  recordedSystemEconomies,
} from './economy-fixtures';
import {
  economyLabel,
  alternativesWords,
  upToWords,
  arrivalWords,
  BODY_KIND_WORDS,
  bodyKindWords,
  COLOUR_WORDS,
  CONDITION_WORDS,
  CONDITION_BRIEF,
  conditionWords,
  economiesLabel,
  economyHeading,
  emptyWords,
  facilityWords,
  HELP,
  HOW_TO_READ,
  groundSlotsWords,
  groundSum,
  inWords,
  itemSum,
  keyWords,
  goodToKnow,
  buildWords,
  landableWords,
  reasonWords,
  watchOut,
  LEVEL_WORDS,
  marksWords,
  modifierWords,
  nothingElseWords,
  orbitalWords,
  PICKER_HELP,
  orderWords,
  otherBrief,
  outOfStepWords,
  placeWords,
  populationWords,
  reserveRangeWords,
  reserveRows,
  roomLines,
  scopeWords,
  signalsWords,
  signedPercent,
  sourceWords,
  SPECIALISED_PORT_WORDS,
  summaryPlaces,
  systemGroundWords,
  unknownNames,
  unknownLines,
  warningWords,
  worstColour,
} from './economy-words';

// Every system of every recorded answer, with its card. The sentences are
// held to these real cards. Where a sentence has a turn that no recorded
// card takes, what the function is given is written out in the test, and
// the test says so.
const answers = RECORDED_NAMES.map((name) => recorded(name));
const systems: EconomySystem[] = answers.flatMap((answer) => [
  ...answer.results,
]);
const picks: EconomyCardPick[] = systems.flatMap((system) => [
  ...(system.card?.picks ?? []),
]);
const context = answers[0].economy;
/** The recorded pick at a body, by the body's name. */
const pickAt = (body: string): EconomyCardPick => {
  const found = picks.find((pick) => pick.body.name === body);
  if (!found) throw new Error(`No recorded pick at ${body}`);
  return found;
};
/** A recorded system's room, by the system's name. */
const roomOf = (system: string) => {
  const found = systems.find((each) => each.name === system);
  if (!found?.card) throw new Error(`No recorded card for ${system}`);
  return found.card.room;
};

describe('numbers and lists, as the guide writes them', () => {
  it('writes a game number with one decimal, or two where it needs them', () => {
    expect(
      [1.2, 6, 0, 0.05, 2.45, 7.4000000001, 9.99, 11.4].map(upToWords),
    ).toEqual(['120%', '600%', '0%', '5%', '245%', '740%', '999%', '999%']);
    expect([0.4, -0.4, 0.05].map(signedPercent)).toEqual([
      '+40%',
      '−40%',
      '+5%',
    ]);
  });

  it('joins names the way a sentence does', () => {
    expect(inWords([])).toBe('');
    expect(inWords(['a'])).toBe('a');
    expect(inWords(['a', 'b'])).toBe('a or b');
    expect(inWords(['a', 'b', 'c'], 'and')).toBe('a, b and c');
    expect(economiesLabel(['HighTech', 'Tourism'])).toBe('High Tech + Tourism');
  });

  it('says where the rules are from, each page once, and nothing without pages', () => {
    const rule = (id: string, pages: number[] | null) =>
      ({ id, title: '', statement: '', pages }) as unknown as EconomyRule;
    expect(
      sourceWords([
        rule('RB-0015', [50, 49]),
        rule('RB-0018', [72, 51, 50]),
        rule('RB-0012', null),
      ]),
    ).toBe(
      "The rules are from players' Colonisation Mega Guide, pages 49 to 51 and 72.",
    );
    expect(sourceWords([rule('RB-0012', [56])])).toContain('Guide, page 56.');
    expect(sourceWords([rule('RB-0012', null)])).toBe('');
  });
});

describe('bodies', () => {
  it('has plain words for each kind, and uses the game’s class where on record', () => {
    for (const [kind, words] of Object.entries(BODY_KIND_WORDS)) {
      expect(words).not.toContain('_');
      expect(words).not.toBe(kind);
    }
    expect(picks.length).toBeGreaterThan(0);
    for (const pick of picks) {
      const words = bodyKindWords(pick.body);
      expect(words).toBe(
        pick.body.body_class ?? BODY_KIND_WORDS[pick.body.kind],
      );
      expect(words).not.toContain('_');
    }
    expect(bodyKindWords({ kind: 'white_dwarf', body_class: null })).toBe(
      'white dwarf',
    );
  });

  it('counts ground slots, or says why there are none to count', () => {
    const body = {
      name: 'Sol 9',
      kind: 'rocky_body',
      is_landable: true,
      ground_slots: 3,
      ground_slots_at_limit: false,
    } as const;
    expect(groundSlotsWords(body)).toBe(
      'Sol 9 has room for 3 ground builds: our guess, count them in the game',
    );
    expect(groundSlotsWords({ ...body, ground_slots: 1 })).toBe(
      'Sol 9 has room for 1 ground build: our guess, count them in the game',
    );
    // The slot rule stops at 7; the guide says a few bodies have more.
    expect(
      groundSlotsWords({
        ...body,
        ground_slots: 7,
        ground_slots_at_limit: true,
      }),
    ).toBe(
      'Sol 9 has room for 7 or more ground builds: our guess, count them in the game',
    );
    expect(groundSlotsWords({ ...body, ground_slots: null })).toBe(
      'not known how much room for ground builds Sol 9 has: count it in the game',
    );
    expect(groundSlotsWords({ ...body, is_landable: false })).toBe(
      'Sol 9 has nothing to land on',
    );
    expect(groundSlotsWords({ ...body, is_landable: null })).toBe(
      'not known whether Sol 9 can be landed on',
    );
    // A star or a gas giant is never landed on, whatever is on record.
    for (const kind of ['white_dwarf', 'other_star', 'gas_giant'] as const)
      expect(groundSlotsWords({ ...body, kind, is_landable: null })).toBe(
        'Sol 9 has nothing to land on',
      );
    // And every recorded body gets one of these, never a code.
    for (const pick of picks) {
      const words = groundSlotsWords(pick.body);
      // The body is named beside every number.
      expect(words).toContain(pick.body.name);
      expect(words.replace(pick.body.name, 'It')).toMatch(
        /^(It has room for \d+( or more)? ground builds?: our guess, count them in the game|It has nothing to land on|not known how much room for ground builds It has: count it in the game|not known whether It can be landed on)$/u,
      );
    }
  });

  it('says how far a body is from the main star', () => {
    expect(
      arrivalWords({ distance_from_arrival_ls: 101986.86, is_main_star: null }),
    ).toBe('101,987 ls from the main star');
    expect(
      arrivalWords({ distance_from_arrival_ls: 0, is_main_star: null }),
    ).toBe('at the main star');
    expect(
      arrivalWords({ distance_from_arrival_ls: 0, is_main_star: true }),
    ).toBe("the system's main star");
    expect(
      arrivalWords({ distance_from_arrival_ls: null, is_main_star: null }),
    ).toBeNull();
  });
});

describe('how a number is made up', () => {
  it('has words for every bonus and penalty the recorded cards carry', () => {
    const conditions = new Set<string>();
    for (const pick of picks) {
      for (const numbers of pick.numbers) {
        for (const way of numbers.ways)
          for (const modifier of way.modifiers)
            conditions.add(modifier.condition);
        for (const modifier of numbers.port_start?.modifiers ?? [])
          conditions.add(modifier.condition);
      }
      for (const other of pick.also_at_that_port)
        for (const modifier of other.modifiers)
          conditions.add(modifier.condition);
    }
    expect(conditions.size).toBeGreaterThan(0);
    // Its own words, not the code with its underscores taken out.
    const withoutWords = [...conditions].filter(
      (condition) => CONDITION_WORDS[condition] === undefined,
    );
    expect(withoutWords).toEqual([]);
    for (const condition of conditions)
      expect(conditionWords(condition)).toBe(CONDITION_WORDS[condition]);
    // One not in the rulebook yet is still shown readably.
    expect(conditionWords('orbiting_a_new_thing')).toBe('orbiting a new thing');
  });

  it('writes a bonus as the design does: how much, what it is for, the page', () => {
    expect(
      modifierWords({
        condition: 'system_with_white_dwarf',
        delta: 0.4,
      }),
    ).toBe('+40% for a white dwarf in the system');
    expect(
      modifierWords({
        condition: 'on_or_orbiting_icy_body',
        delta: -0.4,
      }),
    ).toBe('−40% for an icy body');
    // What is orbited is said as that: nothing is built on such a world.
    expect(
      modifierWords({
        condition: 'orbiting_earth_like_world',
        delta: 0.4,
      }),
    ).toBe('+40% for orbiting an Earth-like world');
  });

  it('adds every way of every recorded card up to the number shown', () => {
    let ways = 0;
    for (const pick of picks)
      for (const numbers of pick.numbers)
        for (const way of numbers.ways) {
          ways += 1;
          const sum = itemSum(way, 'for the build itself');
          expect(
            sum.startsWith(`${economyPercent(way.base)} for the build itself`),
          ).toBe(true);
          for (const modifier of way.modifiers)
            expect(sum).toContain(modifierWords(modifier));
          // Raised to the least a build can add: the words say so.
          expect(sum.includes('the least a build can add')).toBe(way.floored);
          if (!way.floored)
            expect(
              way.base + way.modifiers.reduce((all, one) => all + one.delta, 0),
            ).toBeCloseTo(way.value, 6);
        }
    expect(ways).toBeGreaterThan(0);
  });

  it('names the facilities of every recorded way in words', () => {
    let named = 0;
    for (const pick of picks)
      for (const numbers of pick.numbers)
        for (const way of numbers.ways) {
          const words = facilityWords(way.facility_ids);
          expect(words).not.toContain('_');
          // A small nested port is the only way with no facility to name.
          expect(words === '').toBe(way.facility_ids.length === 0);
          expect(way.facility_ids.length === 0).toBe(way.where === 'nested');
          named += way.facility_ids.length;
        }
    expect(named).toBeGreaterThan(0);
    expect(facilityWords(['refinery'])).toBe('Refinery hub');
    // The three sizes of one settlement are one name.
    expect(
      facilityWords([
        'hightech_research',
        'surface_hub_scientific',
        'surface_settlement_research_bio_t1_m',
        'surface_settlement_research_bio_t1_s',
        'surface_settlement_research_bio_t2_l',
      ]),
    ).toBe('High Tech hub, Scientific hub or Bio research settlement');
  });

  it('says what "up to" adds up from, for every recorded number', () => {
    for (const pick of picks)
      for (const numbers of pick.numbers) {
        const sum = groundSum(numbers);
        if (numbers.ground_adds == null || numbers.ground_slots_used === 0) {
          expect(sum).toBeNull();
          expect(numbers.ground_part).toBeCloseTo(numbers.port_starts_with, 6);
        } else {
          expect(sum).toBe(
            `${numbers.ground_slots_used} × ${economyPercent(numbers.ground_adds)}`,
          );
          expect(
            numbers.port_starts_with +
              numbers.ground_slots_used * numbers.ground_adds,
          ).toBeCloseTo(numbers.ground_part, 6);
        }
      }
  });

  it('gives a pair all of the body’s ground slots between them, and none where there are none', () => {
    const pairs = picks.filter((pick) => pick.numbers.length > 1);
    let onTheGround = 0;
    let inOrbitOnly = 0;
    for (const pick of pairs) {
      const [first, second] = pick.numbers;
      const shared = first.ground_slots_used + second.ground_slots_used;
      if (pick.body.is_landable === true) {
        onTheGround += 1;
        expect(shared).toBe(pick.body.ground_slots);
      } else {
        // An ammonia world: nothing to land on, so nothing to share out.
        inOrbitOnly += 1;
        expect(shared).toBe(0);
      }
    }
    expect(onTheGround).toBeGreaterThan(0);
    expect(inOrbitOnly).toBeGreaterThan(0);
  });

  it('counts no ground slot only where none is predicted', () => {
    let without = 0;
    for (const pick of picks) {
      const counted = pick.numbers.some((each) => each.ground_slots_used > 0);
      if (!counted) without += 1;
      expect(counted).toBe((pick.body.ground_slots ?? 0) > 0);
    }
    expect(without).toBeGreaterThan(0);
  });

  it('says two economies at one body cannot both have all its ground slots', () => {
    const either =
      'Each "up to" takes every ground slot there: it is one or the other, not both.';
    // Where no economy was asked for, a card has two picks.
    const cards = answers
      .filter((answer) => answer.economy.economies.length === 0)
      .flatMap((answer) => answer.results.map((system) => system.card!));
    let said = 0;
    for (const card of cards) {
      const lines = card.picks.map((pick) => pick.numbers[0]);
      const oneBody =
        new Set(card.picks.map((pick) => pick.body.id)).size === 1;
      if (card.picks.length < 2 || !oneBody) continue;
      const words = alternativesWords(card.picks);
      const onGround = lines.some((each) => each.ground_slots_used > 0);
      expect(words).toBe(onGround ? either : null);
      // Each of the two was given every ground slot the body has.
      if (onGround)
        for (const each of lines)
          expect(each.ground_slots_used).toBe(card.picks[0].body.ground_slots);
      said += onGround ? 1 : 0;
    }
    expect(said).toBeGreaterThan(0);
    // One line has nothing to be the other of.
    expect(alternativesWords([pickAt('HD 52057 16 i')])).toBeNull();
  });

  it('says so of two at the same body only, where the others are elsewhere', () => {
    const { picks: seven } = hd52057().card;
    const at = (body: string) =>
      seven.filter((pick) => pick.body.name === `HD 52057 ${body}`);
    expect(at('6').length + at('16 i').length).toBe(7);
    // Body 6 and body 16 i can both be built up.
    expect(alternativesWords([at('6')[0], at('16 i')[0]])).toBeNull();
    expect(alternativesWords(seven)).toBe(
      'Each "up to" takes every ground slot of its body. Of two at the same body it is one or the other, not both.',
    );
    expect(alternativesWords(at('6'))).toMatch(/slot there: it is one or/u);
  });

  it('gives the numbers both ways where reserves are not known', () => {
    const unknown = picks.flatMap((pick) =>
      pick.numbers.filter((numbers) => numbers.if_reserve),
    );
    const known = picks.flatMap((pick) =>
      pick.numbers.filter((numbers) => !numbers.if_reserve),
    );
    expect(known.length).toBeGreaterThan(0);
    for (const numbers of known) expect(reserveRangeWords(numbers)).toBeNull();
    for (const numbers of unknown) {
      const range = numbers.if_reserve!;
      // The number shown lies between the worst and the best.
      expect(range.low.ground_part).toBeLessThanOrEqual(numbers.ground_part);
      expect(range.high.ground_part).toBeGreaterThanOrEqual(
        numbers.ground_part,
      );
      expect(reserveRangeWords(numbers)).toBe(
        `with the worst reserves each facility adds ${economyPercent(range.low.each_facility_adds)} (up to ${upToWords(range.low.ground_part)}); with the best, ${economyPercent(range.high.each_facility_adds)} (up to ${upToWords(range.high.ground_part)})`,
      );
    }
  });
});

describe("the port's other economies", () => {
  const others = picks.flatMap((pick) => [...pick.also_at_that_port]);

  it('says where each would sit, and marks only those lower than second', () => {
    expect(others.length).toBeGreaterThan(0);
    for (const other of others) {
      const brief = otherBrief(other);
      const words = placeWords(other);
      expect(
        brief.startsWith(
          `${economiesLabel([other.economy])} ${economyPercent(other.value)} (`,
        ),
      ).toBe(true);
      if (other.place === 'second') {
        // The top two of a port always get on: no mark, no colour.
        expect(other.marks).toEqual([]);
        expect(brief.endsWith('(second)')).toBe(true);
        expect(words).toBe('would sit second, which does no harm');
      } else {
        expect(brief).toContain(
          other.place === 'second_or_lower'
            ? 'second or lower'
            : 'third or lower',
        );
        const worst = worstColour(other);
        for (const mark of other.marks)
          if (mark.colour) expect(words).toContain(COLOUR_WORDS[mark.colour]);
        expect(words.includes("the guide's table")).toBe(worst !== null);
      }
    }
  });

  it('writes the marks in words, worst first, and says none does harm', () => {
    expect(
      marksWords({
        marks: [
          { against: 'HighTech', colour: 'red' },
          { against: 'Tourism', colour: 'green' },
        ],
      }),
    ).toBe('at odds with High Tech; highly compatible with Tourism');
    expect(
      marksWords({
        marks: [
          { against: 'Refinery', colour: 'red' },
          { against: 'Extraction', colour: 'red' },
        ],
      }),
    ).toBe('at odds with Refinery and Extraction');
    expect(
      worstColour({
        marks: [
          { against: 'HighTech', colour: 'yellow' },
          { against: 'Tourism', colour: 'orange' },
          { against: 'Refinery', colour: null },
        ],
      }),
    ).toBe('orange');
    expect(worstColour({ marks: [] })).toBeNull();
    expect(Object.values(COLOUR_WORDS)).toEqual([
      'highly compatible with',
      'compatible with',
      'a little at odds with',
      'at odds with',
    ]);
  });

  it('calls a port with nothing else a pure market, or a pure pair', () => {
    expect(nothingElseWords({ economies: ['Refinery'] })).toBe(
      'Nothing else at that port: a pure market.',
    );
    expect(nothingElseWords({ economies: ['HighTech', 'Tourism'] })).toBe(
      'Nothing else at that port: a pure pair.',
    );
  });
});

describe('what is not known, and what to take care with', () => {
  it('says of signals only where none are on record', () => {
    for (const pick of picks)
      expect(signalsWords(pick) !== null).toBe(
        pick.unknowns.includes('signals'),
      );
  });

  it('names what is not known of several picks once each, without the numbers', () => {
    // WISE 2056+1459: reserves not on record for Industrial and Extraction,
    // volcanism not on record for Extraction.
    const system = systems.find((each) => each.name === 'WISE 2056+1459')!;
    expect(system.card!.picks.map((pick) => pick.unknowns)).toEqual([
      ['reserve'],
      ['reserve', 'volcanism'],
    ]);
    expect(unknownNames(system.card!.picks)).toEqual(['reserves', 'volcanism']);
    // Signals alone are left to "Why here?", here too.
    expect(unknownNames([{ unknowns: ['signals'] }])).toEqual([]);
    expect(unknownNames([])).toEqual([]);
    // Reserves are counted, and not left out as the rest is.
    // One thing a line, each with what it does to the numbers. The rows that
    // reserves bear on are named, in the table's order: no other row is lower.
    const rows = reserveRows(system.card!.picks);
    expect(rows).toHaveLength(2);
    expect(unknownLines(['reserves', 'volcanism'], rows)).toEqual([
      `Reserves: not known. ED-Finder counts them as rich. If they are poorer, the numbers above for ${rows[0]} and ${rows[1]} are too high.`,
      'Volcanism: not known, so left out of the numbers above.',
    ]);
    expect(unknownLines(['volcanism', 'tidal lock'])).toEqual([
      'Volcanism and tidal lock: not known, so left out of the numbers above.',
    ]);
    expect(unknownLines(['reserves'], ['Refinery'])).toEqual([
      'Reserves: not known. ED-Finder counts them as rich. If they are poorer, the number above for Refinery is too high.',
    ]);
    expect(
      unknownLines(['reserves'], ['Extraction', 'Industrial', 'Refinery']),
    ).toEqual([
      'Reserves: not known. ED-Finder counts them as rich. If they are poorer, the numbers above for Extraction, Industrial and Refinery are too high.',
    ]);
    // A real card with rows of both sorts: a row that reserves do not bear on
    // is not named, as its numbers would be no lower.
    const mixed = systems
      .flatMap((each) => (each.card ? [each.card.picks] : []))
      .find(
        (all) =>
          all.some((pick) => pick.numbers[0].if_reserve) &&
          all.some((pick) => !pick.numbers[0].if_reserve),
      )!;
    const [line] = unknownLines(['reserves'], reserveRows(mixed));
    for (const pick of mixed) {
      const name = economyLabel(pick.economies[0]);
      expect(line.includes(name), name).toBe(
        Boolean(pick.numbers[0].if_reserve),
      );
    }
    expect(unknownLines([])).toEqual([]);
  });

  it('never says a body was not scanned: the data cannot tell', () => {
    const pick = picks.find((each) => each.unknowns.includes('signals'))!;
    const words = signalsWords(pick)!;
    expect(words).toContain(`No signals are on record for ${pick.body.name}`);
    expect(words).toContain('either it has none, or nobody has scanned it');
    expect(words).not.toMatch(/not scanned|unscanned/iu);
  });

  it('says each warning gently', () => {
    // Each said of a recorded pick that carries it.
    const dwarf = pickAt('Charick Drift A');
    expect(dwarf.warnings).toEqual(['orbit_drift_star']);
    expect(warningWords('orbit_drift_star', dwarf)).toBe(
      'Take care in orbit: sites around a white dwarf can move out of reach, a bug in the game.',
    );
    const hole = pickAt('Floarps AA-A g17 A');
    expect(hole.warnings).toEqual(['orbit_drift_star']);
    expect(warningWords('orbit_drift_star', hole)).toBe(
      'Take care in orbit: sites around a black hole can move out of reach, a bug in the game.',
    );
    const paired = pickAt('Eol Prou GG-Y f32 B 5');
    expect(paired.warnings).toEqual(['orbit_drift_pair']);
    expect(warningWords('orbit_drift_pair', paired)).toBe(
      'Take care in orbit: Eol Prou GG-Y f32 B 5 is one of a pair of bodies circling each other. Where a pair is close together, sites around it can move out of reach, a bug in the game.',
    );
    const farm = pickAt('HIP 40136 A 4');
    expect(farm.warnings).toEqual(['planetary_farm_port_bug']);
    expect(warningWords('planetary_farm_port_bug', farm)).toBe(
      "Take care: on a planet's surface, an Agriculture port sells beer, wine and liquor, but only about half of them sell grain, tea, coffee or fruit, and none sells meat or fish. In orbit it sells them all.",
    );
    // A warning this page has no words for yet is shown as the API names
    // it, never as one of the others.
    expect(warningWords('some_new_bug' as never, farm)).toBe(
      'Take care: some new bug.',
    );
  });

  it('says what big ports hold at a water world and an Earth-like world, and nowhere else', () => {
    let said = 0;
    for (const pick of picks) {
      const kind = pick.body.kind;
      expect(populationWords(pick) !== null).toBe(
        kind === 'water_world' || kind === 'earth_like_world',
      );
      said += populationWords(pick) === null ? 0 : 1;
    }
    expect(said).toBeGreaterThan(0);
    // By hand: 140, 60 and 2 million, times 30.
    expect(populationWords(pickAt('Eol Prou PX-U e2-1579 B 1'))).toBe(
      'People: at a water world, a Dodecahedron fills up to about 4.2 billion people, an Orbis or Ocellus to about 1.8 billion and a Coriolis to about 60 million. It takes over a year. More people means more goods.',
    );
    // No recorded answer has an Earth-like world: times 50.
    expect(
      populationWords({
        body: { ...pickAt('HD 52057 16 i').body, kind: 'earth_like_world' },
      }),
    ).toBe(
      'People: at an Earth-like world, a Dodecahedron fills up to about 7 billion people, an Orbis or Ocellus to about 3 billion and a Coriolis to about 100 million. It takes over a year. More people means more goods.',
    );
  });
});

describe("the system's room, and its place in the list", () => {
  it('sums up every recorded system’s room', () => {
    const totals = { all: 0, some: 0, notOnRecord: 0 };
    for (const system of systems) {
      const room = system.card!.room;
      const known = room.bodies_known;
      const total = room.bodies_total ?? null;
      const all = total !== null && total <= known;
      if (total === null) totals.notOnRecord += 1;
      else if (all) totals.all += 1;
      else totals.some += 1;
      // "The whole system" is said only where every body of it is known.
      expect(systemGroundWords(room)).toMatch(
        room.landable_bodies === 0
          ? all
            ? /^nothing to land on in the system$/u
            : /^nothing to land on among its known bodies$/u
          : all
            ? /^the whole system has room for [\d,]+( or more)? ground builds?(, all on the one landable body: our guess| in total, across \d+ landable bodies \((about \d+|fewer than 1) each\): our guess)$/u
            : /^the bodies known so far have room for [\d,]+( or more)? ground builds?(, all on the one landable body: our guess| in total, across \d+ landable bodies \((about \d+|fewer than 1) each\): our guess)$/u,
      );
      const orbital = orbitalWords(room);
      if (room.orbital_slots)
        expect(orbital).toBe(
          `orbital slots probably ${room.orbital_slots.low} to ${room.orbital_slots.high} across these ${known} bodies; check each body in game`,
        );
      else expect(orbital).toContain('very uncertain');
    }
    // The recorded answers have systems of all three sorts.
    expect(totals.all).toBeGreaterThan(0);
    expect(totals.some).toBe(1);
    expect(totals.notOnRecord).toBeGreaterThan(0);
  });

  it('says of a system only what its known bodies can tell', () => {
    // Every body known: HD 52057, 51 of 51.
    expect(roomLines(roomOf('HD 52057'))).toEqual([
      'On the ground: the whole system has room for 81 or more ground builds in total, across 33 landable bodies (about 2 each): our guess.',
      'In orbit: probably 58 to 77 orbital slots across these 51 bodies. Check each body in the game.',
    ]);
    expect(landableWords(roomOf('HD 52057'))).toBe(
      'The whole system has room for 81 or more ground builds in total, across 33 landable bodies (about 2 each): our guess. Count them in the game.',
    );
    // Five bodies nobody has found yet: Eol Prou WY-P c6-0, 51 of 56.
    const partly = roomOf('Eol Prou WY-P c6-0');
    expect(roomLines(partly)).toEqual([
      'On the ground: the bodies known so far have room for 87 ground builds in total, across 34 landable bodies (about 3 each): our guess.',
      'In orbit: probably 58 to 77 orbital slots across these 51 bodies. Check each body in the game.',
      'Only 51 of its 56 bodies are known, so it may be better than this.',
    ]);
    expect(landableWords(partly)).toBe(
      'The bodies known so far have room for 87 ground builds in total, across 34 landable bodies (about 3 each): our guess. Count them in the game.',
    );
    // The game's count is not on record: Eol Prou NH-V d2-183, 44 known.
    const uncounted = roomOf('Eol Prou NH-V d2-183');
    expect(uncounted.bodies_total).toBeNull();
    expect(roomLines(uncounted)).toEqual([
      'On the ground: the bodies known so far have room for 46 ground builds in total, across 22 landable bodies (about 2 each): our guess.',
      'In orbit: probably 50 to 67 orbital slots across these 44 bodies. Check each body in the game.',
    ]);
    // Two stars and nothing else: Charick Drift, 2 of 2.
    // The orbit is one line of its own: what is known, and what to do.
    expect(roomLines(roomOf('Charick Drift'))).toEqual([
      'On the ground: nothing to land on in the system.',
      'In orbit: cannot be said, as fewer than 7 bodies are known. Count the orbital slots in the game.',
    ]);
    expect(landableWords(roomOf('Charick Drift'))).toBe(
      'None of them can be landed on.',
    );
    // One star: EE Leonis.
    expect(landableWords(roomOf('EE Leonis'))).toBe('It cannot be landed on.');
    // No recorded system has one known body of several, nor one body that
    // can be landed on: EE Leonis's room, given eight more bodies not found
    // yet, and then given ground.
    const one = roomOf('EE Leonis');
    expect(roomLines({ ...one, bodies_total: 9 })).toEqual([
      'On the ground: nothing to land on among its known bodies.',
      'In orbit: cannot be said, as fewer than 7 bodies are known. Count the orbital slots in the game.',
      'Only 1 of its 9 bodies is known, so it may be better than this.',
    ]);
    expect(landableWords({ ...one, landable_bodies: 1, ground_slots: 3 })).toBe(
      'The whole system has room for 3 ground builds, all on the one landable body: our guess. Count them in the game.',
    );
    expect(
      systemGroundWords({
        ...one,
        landable_bodies: 1,
        ground_slots: 7,
        ground_slots_at_limit: true,
      }),
    ).toBe(
      'the whole system has room for 7 or more ground builds, all on the one landable body: our guess',
    );
    expect(
      systemGroundWords({ ...one, landable_bodies: 1, ground_slots: 1 }),
    ).toBe(
      'the whole system has room for 1 ground build, all on the one landable body: our guess',
    );
    // Fewer slots than bodies: no average of nought.
    expect(
      systemGroundWords({ ...one, landable_bodies: 3, ground_slots: 2 }),
    ).toBe(
      'the whole system has room for 2 ground builds in total, across 3 landable bodies (fewer than 1 each): our guess',
    );
  });

  it('says why a system’s place in the list is not up to date', () => {
    // No recorded answer was taken while Find's facts were being worked out
    // again, so that one is the recorded answer told that they are.
    expect(context.facts.updating).toBe(false);
    expect(outOfStepWords(context)).toBe(
      'The galaxy data for this system changed after it was last scored. Its place in this list is from before the change; the next scoring run puts it right.',
    );
    expect(
      outOfStepWords({ facts: { ...context.facts, updating: true } }),
    ).toBe(
      "Find's facts are being worked out again, and this system's place in the list is still the old one. It is put right as that work reaches it.",
    );
  });

  it('says what put a system below the one above it', () => {
    expect(Object.keys(LEVEL_WORDS).sort()).toEqual([
      'asteroid_base',
      'bodies_known',
      'ground_slots',
      'level',
    ]);
    for (const words of Object.values(LEVEL_WORDS))
      expect(words).toMatch(/level with the system above/iu);
    expect(LEVEL_WORDS.level).toContain('orbital slots will decide');
  });
});

describe('the search, in words', () => {
  it('heads the results by what was asked for and where', () => {
    const one = { economies: ['Refinery'], order: 'strongest' };
    const pair = { economies: ['HighTech', 'Tourism'], order: 'pair' };
    expect(economyHeading(one, 'Sol')).toBe(
      'Refinery near Sol: highest number',
    );
    expect(economyHeading(pair, 'Sol')).toBe(
      'High Tech + Tourism near Sol: cleanest market',
    );
    expect(economyHeading({ economies: [], order: 'nearest' }, 'Sol')).toBe(
      'Near Sol',
    );
    expect(economyHeading(one, null)).toBe('Refinery: highest number');
    expect(economyHeading(pair, null)).toBe(
      'High Tech + Tourism: cleanest market',
    );
    expect(economyHeading({ economies: [], order: 'ground_slots' }, null)).toBe(
      'Most ground to build on',
    );
  });

  it('says above the results what each card names and what "up to" counts', () => {
    expect(keyWords({ economies: ['Refinery'] })).toBe(
      'Each result names the body to build at, and what a port there is from day one. "Up to" is what a port there starts with, plus a facility on every ground slot it has. Your first port\'s place is fixed by the game: the flag in the system map.',
    );
    // A pair is built at one body, and its ground slots are shared out.
    expect(keyWords({ economies: ['Industrial', 'Refinery'] })).toBe(
      'Each result names one body for both economies. "Up to" is what a port there starts with, plus a facility on every ground slot the economy is given. Your first port\'s place is fixed by the game: the flag in the system map.',
    );
    expect(keyWords({ economies: [] })).toBe(
      'Each result names its strongest economies, and the body where each does best. "Up to" is what a port there starts with, plus a facility on every ground slot it has. Your first port\'s place is fixed by the game: the flag in the system map.',
    );
  });

  it('says how the systems are ordered', () => {
    // The heading has said it of one economy, and of a pair.
    expect(orderWords({ economies: ['Refinery'], order: 'strongest' })).toBe(
      '',
    );
    // Purest is the fewest economies in third place or lower. A second one
    // does no harm, so a port with one is level with a pure market: of the
    // ten recorded Refinery results in that order, none is a pure market.
    expect(
      economyHeading({ economies: ['Refinery'], order: 'purest' }, null),
    ).toBe('Refinery: cleanest market');
    const purest = recorded('refinery-purest-near-sol');
    expect(
      purest.results.map((system) =>
        system.card!.picks[0].also_at_that_port.map((other) => other.place),
      ),
    ).toEqual(Array.from({ length: 10 }, () => ['second']));
    expect(
      orderWords({ economies: ['HighTech', 'Tourism'], order: 'pair' }),
    ).toBe('one body for both');
    expect(orderWords({ economies: [], order: 'nearest' })).toBe(
      'nearest first',
    );
    expect(orderWords({ economies: [], order: 'ground_slots' })).toBe(
      'most ground slots first',
    );
  });

  it('says where a search looks, and how deep its list goes', () => {
    const refinery = { economies: ['Refinery'], order: 'strongest' };
    const sol = { name: 'Sol', radius: 250 };
    const band = { near: null, reach: 250, depth: 20000, filtered: false };
    expect(
      scopeWords({
        ...refinery,
        near: sol,
        reach: 500,
        depth: null,
        filtered: true,
      }),
    ).toBe('Within 250 ly of Sol');
    // Across the band, the list's depth is said once an answer has given it.
    expect(scopeWords({ ...refinery, ...band, depth: null })).toBe(
      'Up to 250 ly from where people live',
    );
    expect(scopeWords({ ...refinery, ...band })).toBe(
      'Up to 250 ly from where people live · the best 20,000 for Refinery',
    );
    // Body filters thin the list after it is read: said, where they are on.
    expect(
      scopeWords({ ...refinery, ...band, reach: 500, filtered: true }),
    ).toBe(
      'Up to 500 ly from where people live · the best 20,000 for Refinery, then your body filters',
    );
    expect(
      scopeWords({
        economies: [],
        order: 'ground_slots',
        ...band,
        filtered: true,
      }),
    ).toBe(
      'Up to 250 ly from where people live · the 20,000 systems with the most ground slots, then your body filters',
    );
    expect(
      scopeWords({
        economies: [],
        order: 'nearest',
        near: sol,
        reach: 250,
        depth: null,
        filtered: false,
      }),
    ).toBe('Within 250 ly of Sol · nearest first');
    // The recorded answers across the band all read a list 20,000 deep.
    for (const answer of answers)
      if (answer.economy.scope === 'band')
        expect(answer.economy.lists?.depth).toBe(20000);
  });

  it('says why a search found nothing, and blames the filters only where they are on', () => {
    const near = { name: 'Sol', radius: 250 };
    const rest =
      ' Find lists only systems that are free to claim and within 250 ly of where people live.';
    expect(
      emptyWords({
        economies: ['Refinery'],
        near,
        reach: 250,
        filtered: false,
      }),
    ).toBe(`No system within 250 ly of Sol suits Refinery.${rest}`);
    // With filters on, it is not said that nothing suits the economy.
    expect(
      emptyWords({ economies: ['Refinery'], near, reach: 250, filtered: true }),
    ).toBe(
      `No system within 250 ly of Sol both suits Refinery and passes your body filters.${rest}`,
    );
    expect(
      emptyWords({ economies: [], near, reach: 250, filtered: false }),
    ).toBe(`No system within 250 ly of Sol can be listed.${rest}`);
    expect(
      emptyWords({ economies: [], near, reach: 250, filtered: true }),
    ).toBe(`No system within 250 ly of Sol passes your body filters.${rest}`);
    expect(
      emptyWords({
        economies: ['HighTech', 'Tourism'],
        near: null,
        reach: 500,
        filtered: true,
      }),
    ).toBe(
      'None of the best systems for High Tech + Tourism passes your body filters. Find lists only systems that are free to claim and within 500 ly of where people live.',
    );
    expect(
      emptyWords({ economies: [], near: null, reach: 250, filtered: true }),
    ).toBe(
      `None of the systems with the most ground slots passes your body filters.${rest}`,
    );
    expect(
      emptyWords({
        economies: ['Refinery'],
        near: null,
        reach: 250,
        filtered: false,
      }),
    ).toBe(`None of the best systems for Refinery can be listed.${rest}`);
  });

  it('says that only what can be claimed now is looked for, and what to try when there is none', () => {
    const refinery = { economies: ['Refinery'], claimable: true, reach: 250 };
    const sol = (radius: number) => ({ near: { name: 'Sol', radius } });
    expect(
      scopeWords({
        ...refinery,
        ...sol(100),
        order: 'strongest',
        depth: null,
        filtered: false,
      }),
    ).toBe('Within 100 ly of Sol · only what can be claimed now');
    expect(
      scopeWords({
        ...refinery,
        near: null,
        order: 'strongest',
        depth: 20000,
        filtered: false,
      }),
    ).toBe(
      'Up to 250 ly from where people live · only what can be claimed now · the best 20,000 for Refinery',
    );
    expect(emptyWords({ ...refinery, ...sol(100), filtered: false })).toBe(
      'No system within 100 ly of Sol suits Refinery and can be claimed now. Look further away, or see what can be claimed later.',
    );
    expect(emptyWords({ ...refinery, ...sol(250), filtered: true })).toBe(
      'No system within 250 ly of Sol suits Refinery, passes your body filters and can be claimed now. Search near another system, or see what can be claimed later.',
    );
    expect(emptyWords({ ...refinery, near: null, filtered: true })).toBe(
      'None of the best systems for Refinery passes your body filters and can be claimed now. Ask less of the bodies, or see what can be claimed later.',
    );
    expect(emptyWords({ ...refinery, near: null, filtered: false })).toBe(
      'None of the best systems for Refinery can be claimed now. See what can be claimed later.',
    );
  });

  it('says which ports "port starts with" is true of', () => {
    expect(SPECIALISED_PORT_WORDS).toBe(
      '"Port starts with" is for a colony port: a Coriolis, an Orbis and the like. A specialised outpost (Industrial, Scientific, Military) starts with its own economy alone. The body can still add to it or take from it.',
    );
  });

  /** As EconomySummary.svelte shows them. */
  const summaryWords = (places: ReturnType<typeof summaryPlaces>): string =>
    places
      .map(
        ({ body, items }) =>
          `${items
            .map(
              ({ economies, upTo }) =>
                `${economies.map(economyLabel).join(' or ')} up to ${upToWords(upTo)}`,
            )
            .join(' · ')} at ${body.name}`,
      )
      .join(' · ');

  it('says a result in one line: each economy, how far it goes, and where', () => {
    const line = (answer: string, system: string) =>
      summaryWords(
        summaryPlaces(
          recorded(answer as never).results.find(
            (each) => each.name === system,
          )!.card!.picks,
        ),
      );
    // One economy.
    expect(line('refinery-band', 'HD 52057')).toBe(
      'Refinery up to 980% at HD 52057 16 i',
    );
    // A pair: one body, each economy with its share of the ground slots.
    expect(
      line('industrial-refinery-near-sol', 'Col 285 Sector GD-F b26-1'),
    ).toBe(
      'Industrial up to 500% · Refinery up to 620% at Col 285 Sector GD-F b26-1 2',
    );
    // None asked for: both at one body, said once.
    expect(line('none-band', 'Hypoae Ain RM-Z c27-18')).toBe(
      'Extraction up to 999% · Industrial up to 860% at Hypoae Ain RM-Z c27-18 A 3',
    );
    // Two that stand level, with the same numbers: one item.
    expect(line('none-near-sol', "Teegarden's star")).toBe(
      "High Tech or Tourism up to 600% at Teegarden's star 2",
    );
    // Each at its own body.
    expect(line('none-near-sol', 'Hermitage')).toBe(
      'Extraction up to 500% at Hermitage 4 a · Industrial up to 500% at Hermitage 1 a',
    );
    // Nothing to say where nothing suits.
    expect(summaryPlaces([])).toEqual([]);
    expect(summaryWords([])).toBe('');
  });

  it('puts every economy that stands level in one item', () => {
    // Since 3 December the API sends the economies level with the second
    // as picks of their own. No recorded answer has that yet: Teegarden's
    // star's card, with Military made a third that stands level too.
    const card = recorded('none-near-sol').results.find(
      (each) => each.name === "Teegarden's star",
    )!.card!;
    const [, second] = card.picks;
    const third = {
      ...second,
      economies: ['Military'],
      numbers: [{ ...second.numbers[0], economy: 'Military' }],
      level_with_previous: true,
    } as typeof second;
    expect(summaryWords(summaryPlaces([...card.picks, third]))).toBe(
      "High Tech or Tourism or Military up to 600% at Teegarden's star 2",
    );
  });

  it('has plain help for each word a result uses, and a short guide', () => {
    expect(Object.keys(HELP).sort()).toEqual([
      'each_facility_adds',
      'port_starts_with',
      'room',
    ]);
    for (const words of [
      ...Object.values(HELP),
      ...Object.values(PICKER_HELP),
    ]) {
      expect(words.length).toBeLessThan(260);
      expect(words).toMatch(/^[A-Z].*\.$/u);
    }
    expect(HOW_TO_READ.map((point) => point.lead)).toEqual([
      'The gauge',
      'The words.',
      'The blocks',
      'The order.',
      '“Why here?”',
      'A dotted line',
    ]);
    // No point says "it" of something that was not named before.
    for (const point of HOW_TO_READ)
      expect(`${point.lead} ${point.words}`).not.toMatch(/\b[Pp]ress it\b/u);
    // Each point reads as a sentence after its lead word.
    for (const point of HOW_TO_READ) expect(point.words).toMatch(/\.$/u);
  });
});

describe('"Why here?" in short', () => {
  const short = (body: string) => {
    const pick = pickAt(body);
    return `${buildWords(pick)} ${reasonWords(pick)}`;
  };

  it('has a brief name for every bonus and penalty that has a long one', () => {
    expect(Object.keys(CONDITION_BRIEF).sort()).toEqual(
      Object.keys(CONDITION_WORDS).sort(),
    );
  });

  it('says what to build, where, and the main reason', () => {
    expect(short('HD 52057 16 i')).toBe(
      'Build your port at HD 52057 16 i, and put a Refinery hub on each of its 7 ground slots. Each one gets a bonus for the rich reserves.',
    );
    // Nothing to land on, and four bonuses.
    expect(short('Eol Prou PX-U e2-1579 B 1')).toBe(
      'Build your port at Eol Prou PX-U e2-1579 B 1, and put a Space bar in orbit there. Each one gets a bonus for the black hole, water world, white dwarf and neutron star.',
    );
    // A pair: the shares are the API's.
    const pair = picks.find(
      (pick) =>
        pick.numbers.length === 2 &&
        pick.body.name === 'Col 285 Sector GD-F b26-1 2',
    )!;
    expect(buildWords(pair)).toBe(
      'Build your port at Col 285 Sector GD-F b26-1 2, and put an Industrial hub on 3 of its ground slots and a Refinery hub on 4 of its ground slots.',
    );
    // No bonus: the port's own start is the reason.
    expect(short('EE Leonis')).toBe(
      'Build your port at EE Leonis, and put a Military installation in orbit there. The body itself gives a port Military.',
    );
    // Only a small port brings it.
    expect(short('LHS 1047 1')).toBe(
      'Build your port at LHS 1047 1, and put a small Industrial port in orbit there. The body itself gives a port Industrial.',
    );
  });

  it('sends nobody to build on none of its ground slots', () => {
    // As at LP 634-1 1 a, where Find gives both slots to Refinery: no recorded
    // pair has it, so here a recorded one is given such a share.
    const pair = picks.find((pick) => pick.numbers.length === 2)!;
    const share = (industrial: number, refinery: number, starts = 1.4) => ({
      ...pair,
      numbers: pair.numbers.map((numbers) => ({
        ...numbers,
        ...(numbers.economy === 'Industrial'
          ? { ground_slots_used: industrial, port_starts_with: starts }
          : { ground_slots_used: refinery }),
      })),
    });
    const port = `Build your port at ${pair.body.name}`;
    expect(`${buildWords(share(0, 2))} ${reasonWords(share(0, 2))}`).toBe(
      `${port}, and put a Refinery hub on each of its 2 ground slots. No ground slot goes to Industrial: it is only what the port starts with. Each one gets a bonus for the rich reserves.`,
    );
    // Where the port does not start with it, nothing is said of a start.
    expect(buildWords(share(0, 1, 0))).toBe(
      `${port}, and put a Refinery hub on its 1 ground slot. No ground slot goes to Industrial.`,
    );
    // Nobody knows how many there are: that is no choice of Find's.
    const unknown = share(0, 0);
    expect(
      buildWords({
        ...unknown,
        body: { ...unknown.body, ground_slots: null },
      }),
    ).toBe(`${port}. We could not guess its ground slots, so none is counted.`);
    for (const pick of picks) expect(buildWords(pick)).not.toMatch(/ on 0 /u);
  });

  it('names a penalty as a penalty, and says a pair apart where its reasons differ', () => {
    // Persephone's Agriculture (Sol, recorded 5 December): an icy body.
    const farm = recordedSystemEconomies('sol-economies.json').card.picks.find(
      (pick) => pick.economies[0] === 'Agriculture',
    )!;
    expect(reasonWords(farm)).toBe('Each one gets a penalty for the icy body.');
    // No recorded way has this one: the rulebook's (RB-0018), written out.
    const locked = {
      ...farm.numbers[0],
      ways: farm.numbers[0].ways.map((way) => ({
        ...way,
        modifiers: [
          {
            condition: 'on_or_orbiting_planet_tidally_locked_to_star',
            delta: -0.4,
          } as (typeof way.modifiers)[number],
        ],
      })),
    };
    expect(reasonWords({ numbers: [locked] })).toBe(
      'Each one gets a penalty for the tidal lock.',
    );
    // No recorded pair's two differ: a recorded pick given a second economy.
    const refinery = pickAt('HD 52057 16 i').numbers[0];
    expect(reasonWords({ numbers: [refinery, farm.numbers[0]] })).toBe(
      'Refinery gets a bonus for the rich reserves; Agriculture gets a penalty for the icy body.',
    );
  });

  it('puts every fact worth knowing in one of two lists, a line each', () => {
    const lines = (body: string) => {
      const pick = pickAt(body);
      return [goodToKnow(pick), watchOut(pick)].map((points) =>
        points.map((point) => point.words),
      );
    };
    expect(lines('HIP 40136 A 4')).toEqual([
      [
        'Extraction 140% comes too, in second place: no harm.',
        'Facilities in orbit add more. The game shows how many fit.',
      ],
      [
        'A farm port on the ground sells beer and wine, but only half sell grain. In orbit it sells both.',
        'Terraforming 100% comes too, third or lower: its own goods are not sure. The top two keep theirs.',
      ],
    ]);
    // Level with others: whichever sits second does no harm.
    expect(lines("Teegarden's star 2")[1]).toContain(
      'Industrial 100% comes too: unless it sits second, its own goods are not sure.',
    );
    expect(lines('Col 285 Sector UB-I b24-1 A 3')[1]).toContain(
      'Reserves are not on record, so they count as pristine. With the worst: up to 300%.',
    );
    for (const pick of picks) {
      const good = goodToKnow(pick);
      const care = watchOut(pick);
      // Every unknown and every warning, and each other economy just once.
      for (const key of [...pick.unknowns, ...pick.warnings])
        expect(care.map((point) => point.key)).toContain(key);
      for (const other of pick.also_at_that_port)
        expect(
          [...good, ...care].filter((point) => point.key === other.economy),
        ).toHaveLength(1);
      // A clash is in "Watch out", and nothing else about economies is.
      for (const other of pick.also_at_that_port)
        expect(care.some((point) => point.key === other.economy)).toBe(
          other.place !== 'second' &&
            ['red', 'orange'].includes(worstColour(other) ?? ''),
        );
      for (const point of [...good, ...care])
        expect(point.words.length).toBeLessThanOrEqual(110);
    }
    // Neither is in a recorded answer: a recorded pick, given each.
    const pick = pickAt('HD 52057 16 i');
    expect(
      watchOut({ ...pick, unknowns: ['tidal_lock'] }).map((each) => each.words),
    ).toEqual(['Tidal lock is not known. Locked would be worse for farms.']);
    expect(
      watchOut({
        ...pick,
        unknowns: [],
        body: { ...pick.body, ground_slots: null },
      }).map((each) => each.words),
    ).toEqual(['We could not guess its ground slots: none is counted.']);
    const [old] = watchOut({
      ...pick,
      unknowns: [],
      body: {
        ...pick.body,
        landable_by_todays_rules: true,
        source_updated_at: '2021-08-31T17:21:19+00:00',
      },
    }).map((each) => each.words);
    expect(old).toMatch(/^Landable by today’s rules\. .* from 2021, /u);
    expect(old!.length).toBeLessThanOrEqual(110);
    // A thing this page has no name for yet is shown as the API names it,
    // not dropped.
    expect(
      watchOut({ ...pick, unknowns: ['something_new' as never] }).map(
        (each) => each.words,
      ),
    ).toEqual(['Not known, so not counted: something new.']);
  });
});
