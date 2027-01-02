import { economyPercent } from '$lib/features/plan/economy-presentation';
import { cleanup, render } from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import type { EconomyFindContext, EconomySystem } from '$lib/api/client';
import { plannerToRecord } from '$lib/features/plan/model';
import { colonyProjects } from '$lib/persistence/stores';
import EconomySummary from './EconomySummary.svelte';
import EconomyWhy from './EconomyWhy.svelte';
import {
  RECORDED_NAMES,
  recorded,
  recordedSystemEconomies,
} from './economy-fixtures';
import {
  upToWords,
  BASE_WORDS,
  bodiesKnownWords,
  bodyKindWords,
  bodyOfThis,
  buildWords,
  economiesLabel,
  economyLabel,
  facilityWords,
  goodToKnow,
  groundSum,
  itemSum,
  landableWords,
  LEVEL_WORDS,
  mainWay,
  NUMBER_WORDS,
  orbitalWords,
  placeWords,
  reasonWords,
  reserveRangeWords,
  signalsWords,
  signedPercent,
  SPECIALISED_PORT_WORDS,
  watchOut,
  WAY_WORDS,
} from './economy-words';

afterEach(cleanup);

const said = (element: Element | null): string =>
  (element?.textContent ?? '').replace(/\s+/gu, ' ').trim();

function show(system: EconomySystem, context: EconomyFindContext) {
  const { container } = render(EconomyWhy, { props: { system, context } });
  const why = container.querySelector(
    `[data-economy-why="${system.id64}"]`,
  ) as HTMLElement;
  expect(why).not.toBeNull();
  return { why, container };
}

/** What is on the page before any fold is opened. */
const onOpening = (element: Element): string => {
  const copy = element.cloneNode(true) as Element;
  for (const fold of copy.querySelectorAll('details:not([open])'))
    for (const child of [...fold.children])
      if (child.tagName !== 'SUMMARY') child.remove();
  // Chips beside each other are apart on the page, whatever the markup.
  for (const child of copy.querySelectorAll('*')) child.after(' ');
  return said(copy);
};

/** A pick as the page names its body: without the system's name. */
const short = <Pick extends { body: { name: string } }>(
  pick: Pick,
  system: EconomySystem,
): Pick => ({
  ...pick,
  body: { ...pick.body, name: bodyOfThis(pick.body.name, system.name) },
});

const answers = RECORDED_NAMES.map((name) => ({ name, ...recorded(name) }));

describe('"Why here?"', () => {
  it.each(answers.map((answer) => [answer.name, answer] as const))(
    'says how every number of every card is made up: %s',
    (_name, answer) => {
      expect(answer.results.length).toBeGreaterThan(0);
      for (const system of answer.results) {
        const { why } = show(system, answer.economy);
        const sections = [...why.querySelectorAll('[data-why-pick]')];
        expect(sections).toHaveLength(system.card!.picks.length);
        system.card!.picks.forEach((pick, position) => {
          const section = sections[position] as HTMLElement;
          expect(said(section.querySelector('h3'))).toBe(
            `${economiesLabel(pick.economies)} at ${bodyOfThis(pick.body.name, system.name)}`,
          );
          expect(said(section.querySelector('[data-why-kind]'))).toContain(
            bodyKindWords(pick.body),
          );
          for (const numbers of pick.numbers) {
            const block = section.querySelector(
              `[data-why-economy="${numbers.economy}"]`,
            ) as HTMLElement;
            const text = said(block);
            expect(text).toContain(
              `Each facility adds ${economyPercent(numbers.each_facility_adds)}.`,
            );
            // Each way a facility can add to the port, with its sum.
            const ways = [...block.querySelectorAll('[data-way]')];
            expect(ways.map((way) => way.getAttribute('data-way'))).toEqual(
              numbers.ways.map((way) => way.where),
            );
            numbers.ways.forEach((way, index) => {
              const line = said(ways[index]);
              expect(line).toContain(
                `${WAY_WORDS[way.where]}: ${economyPercent(way.value)}.`,
              );
              expect(line).toContain(
                `That is ${itemSum(way, BASE_WORDS.way)}.`,
              );
              const built = facilityWords(way.facility_ids);
              if (built) expect(line).toContain(`Built as: ${built}.`);
              expect(ways[index].getAttribute('data-best')).toBe(
                String(way.best),
              );
            });
            // The best way is the number the card quotes.
            expect(
              Math.max(...numbers.ways.map((way) => way.value)),
            ).toBeCloseTo(numbers.each_facility_adds, 6);
            expect(text).toContain(
              `A port here starts with ${economyPercent(numbers.port_starts_with)}.`,
            );
            expect(text).toContain(
              numbers.port_start
                ? `That is ${itemSum(numbers.port_start, 'from the body')}.`
                : `This body does not give a port ${economyLabel(numbers.economy)}`,
            );
            expect(text).toContain(`Up to ${upToWords(numbers.ground_part)}:`);
            const sum = groundSum(numbers);
            if (sum) expect(text).toContain(`plus ${sum} for a facility on`);
            const reserves = block.querySelector('[data-why-reserves]');
            expect(reserves !== null).toBe(numbers.if_reserve != null);
            if (reserves)
              // The number shown is the one with the best reserves.
              expect(said(reserves)).toBe(
                `Reserves are not known, so they count as pristine, the best there is: ${reserveRangeWords(numbers)}.`,
              );
          }
          // The port's other economies, each with where it would sit.
          const others = [...section.querySelectorAll('[data-why-other]')];
          expect(others).toHaveLength(pick.also_at_that_port.length);
          pick.also_at_that_port.forEach((other, index) => {
            const line = said(others[index]);
            expect(line).toContain(
              `${economyLabel(other.economy)} ${economyPercent(other.value)}.`,
            );
            expect(line).toContain(`It ${placeWords(other)}.`);
          });
          if (pick.also_at_that_port.length === 0)
            expect(said(section)).toContain('Nothing else at that port.');
          // The guide's table is spoken of only where it has something to
          // say: of an economy that would sit lower than second.
          const marked = pick.also_at_that_port.some(
            (other) => other.marks.length > 0,
          );
          expect(said(section).includes("the guide's table says")).toBe(marked);
          // Which ports "port starts with" is true of, once for each body.
          expect(said(section.querySelector('[data-why-colony-port]'))).toBe(
            SPECIALISED_PORT_WORDS,
          );
          // No signals on record: said here, and never as "not scanned".
          const signals = section.querySelector('[data-why-signals]');
          expect(signals !== null).toBe(pick.unknowns.includes('signals'));
          if (signals)
            expect(said(signals)).toBe(signalsWords(short(pick, system)));
        });
        // The room, for the whole system.
        const room = said(why.querySelector('[data-why-room]'));
        if (system.card!.room.bodies_known === 0)
          expect(room).toContain('None of its bodies are known yet');
        else {
          expect(room).toContain(
            `${bodiesKnownWords(system.card!.room)}. ${landableWords(system.card!.room)}`,
          );
          expect(room).toContain(orbitalWords(system.card!.room));
        }
        if (system.card!.picks.length > 0)
          expect(said(why)).toMatch(
            /Your first port goes where the game's flag stands: see the system map\. If that is not .+, build this one second\./u,
          );
        if (system.level_with_previous)
          expect(said(why)).toContain(LEVEL_WORDS[system.level_with_previous]);
        cleanup();
      }
    },
  );

  it.each(answers.map((answer) => [answer.name, answer] as const))(
    'answers in short on opening, with the rest folded: %s',
    (_name, answer) => {
      for (const system of answer.results) {
        const { why } = show(system, answer.economy);
        const { picks } = system.card!;
        for (const fold of why.querySelectorAll('details'))
          expect(fold.open).toBe(false);
        const sections = [...why.querySelectorAll('[data-why-pick]')];
        picks.forEach((pick, position) => {
          const section = sections[position];
          expect(said(section.querySelector('[data-why-verdict]'))).toBe(
            `${buildWords(short(pick, system))} ${reasonWords(short(pick, system))}`,
          );
          for (const numbers of pick.numbers) {
            const sum = section.querySelector(
              `[data-why-sum="${numbers.economy}"]`,
            )!;
            const text = said(sum);
            expect(text).toContain(
              `Port's start: ${economyPercent(numbers.port_starts_with)}`,
            );
            expect(text).toContain(`= up to ${upToWords(numbers.ground_part)}`);
            const sumOnGround = groundSum(numbers)?.replace(
              ' × ',
              ` ground build${numbers.ground_slots_used === 1 ? '' : 's'} on this body × `,
            );
            if (sumOnGround) expect(text).toContain(`+ ${sumOnGround}`);
            // A block for each ground slot counted, and one for the start.
            const slots = groundSum(numbers) ? numbers.ground_slots_used : 0;
            expect(sum.querySelectorAll('.strength-bar span')).toHaveLength(
              slots ? slots + (numbers.port_starts_with > 0 ? 1 : 0) : 0,
            );
            // Every bonus and penalty is a chip with its sign, in order.
            const modifiers = [
              ...(numbers.port_start?.modifiers ?? []),
              ...(mainWay(numbers)?.modifiers ?? []),
            ];
            const chips = [...sum.querySelectorAll('[data-chip]')];
            expect(chips).toHaveLength(modifiers.length);
            modifiers.forEach((modifier, index) => {
              expect(
                said(chips[index]).startsWith(signedPercent(modifier.delta)),
              ).toBe(true);
              expect(chips[index].getAttribute('data-chip')).toBe(
                modifier.delta < 0 ? 'penalty' : 'bonus',
              );
            });
          }
          // Its lines are there; one about the body may be with the pick
          // above, where that is at the same body.
          for (const point of [
            ...goodToKnow(short(pick, system)),
            ...watchOut(short(pick, system)),
          ]) {
            const same =
              point.ofBody && picks[0].body.id === pick.body.id ? why : section;
            expect(
              [...same.querySelectorAll('[data-why-point]')].map(said),
            ).toContain(point.words);
          }
        });
        // Two economies that each count all of one body's ground slots: it
        // is one or the other, and that is said before either.
        const oneBody =
          picks.length > 1 &&
          picks.every((pick) => pick.body.id === picks[0].body.id);
        const either = why.querySelector('[data-why-alternatives]');
        expect(either !== null).toBe(
          oneBody &&
            picks.some((pick) => pick.numbers[0].ground_slots_used > 0),
        );
        // What a number means stands where it is added up, and not on opening.
        expect(why.querySelectorAll('[data-why-number]')).toHaveLength(
          picks.length,
        );
        expect(onOpening(why)).not.toContain(NUMBER_WORDS);
        // What a port there is from day one is right under what to build.
        for (const verdict of why.querySelectorAll('[data-why-verdict]'))
          expect(verdict.nextElementSibling).toHaveAttribute('data-port-start');
        // Short: at most 240 words an economy or pair, names counted too.
        expect(
          onOpening(why).match(/[^\s]*[\p{L}\d][^\s]*/gu)!.length /
            Math.max(1, picks.length),
        ).toBeLessThan(240);
        cleanup();
      }
    },
  );

  it('folds each economy of a system’s own page but the first', () => {
    const { card, context } = recordedSystemEconomies('sol-economies.json');
    const { container } = render(EconomyWhy, {
      props: {
        system: {
          id64: answers[0].results[0].id64,
          level_with_previous: 'level',
          card: { ...card, in_step: false },
        },
        context,
        inList: false,
      },
    });
    const picks = [
      ...container.querySelectorAll<HTMLDetailsElement>('[data-why-pick]'),
    ];
    expect(picks.map((pick) => pick.open)).toEqual([
      true,
      ...Array.from({ length: 6 }, () => false),
    ]);
    // Each fold says all of its own, and nothing is said of a list.
    picks.forEach((pick, index) => {
      const lines = [...pick.querySelectorAll('[data-why-point]')].map(said);
      for (const point of [
        ...goodToKnow(card.picks[index]),
        ...watchOut(card.picks[index]),
      ])
        expect(lines).toContain(point.words);
    });
    expect(container.querySelector('[data-why-fold="place"]')).toBeNull();
    expect(said(container)).not.toMatch(/in (this|the) list/u);
    // Persephone is icy, which is bad for farms: a minus, in words.
    expect(
      [
        ...container.querySelectorAll(
          '[data-why-sum="Agriculture"] [data-chip="penalty"]',
        ),
      ].map(said),
    ).toContain('−40% icy body');
  });

  it('says where the first port goes only while none stands', () => {
    const [answer] = answers;
    const [system] = answer.results;
    const first = (portsStand?: boolean) => {
      const { container } = render(EconomyWhy, {
        props: { system, context: answer.economy, portsStand },
      });
      const found = container.querySelector('[data-why-first-port]');
      cleanup();
      return found !== null;
    };
    expect([first(), first(false), first(true)]).toEqual([true, true, false]);
  });

  it('says where the rules are from, with every page a cited one has, and no rule by its name', () => {
    for (const answer of answers)
      for (const system of answer.results) {
        const { why } = show(system, answer.economy);
        const pages = new Set<number>();
        for (const pick of system.card!.picks)
          for (const id of [
            ...pick.numbers.flatMap((numbers) => [
              ...numbers.ways.flatMap((way) => way.rule_ids),
              ...(numbers.port_start?.rule_ids ?? []),
            ]),
            ...pick.also_at_that_port.flatMap((other) => other.rule_ids),
          ])
            for (const page of answer.economy.rules[id].pages ?? [])
              pages.add(page);
        const source = why.querySelector('[data-why-source]');
        // A system with no body to build on rests on no rule.
        expect(source !== null).toBe(system.card!.picks.length > 0);
        // "pages 49 to 52 and 72": each page is in one of the runs.
        const runs = [...said(source).matchAll(/(\d+)(?: to (\d+))?/gu)].map(
          ([, from, to]) => [Number(from), Number(to ?? from)],
        );
        for (const page of pages)
          expect(
            runs.some(([from, to]) => from <= page && page <= to),
            `page ${page}`,
          ).toBe(true);
        expect(said(why)).not.toMatch(/RB-\d/u);
        cleanup();
      }
  });

  it('has nothing to explain where the details could not be worked out', () => {
    // Every recorded system has its card: the first one, with it taken away.
    const answer = answers[0];
    const { why } = show({ ...answer.results[0], card: null }, answer.economy);
    expect(said(why)).toBe(
      'The details of this system could not be worked out, so there is nothing to explain here. Its place in the list still stands.',
    );
  });

  it.each(answers.map((answer) => [answer.name, answer] as const))(
    'has no accessibility violations: %s',
    async (_name, answer) => {
      const { container } = show(answer.results[0], answer.economy);
      const results = await axe.run(container, {
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(results.violations).toEqual([]);
    },
  );
});

// What the live site answered on 3 December 2026, written out by hand.
describe('"Why here?" checked by hand', () => {
  const whyOf = (name: Parameters<typeof recorded>[0], system: string) => {
    const answer = recorded(name);
    const row = answer.results.find((result) => result.name === system)!;
    expect(row).toBeDefined();
    return show(row, answer.economy).why;
  };
  const lines = (why: Element, selector: string) =>
    [...why.querySelectorAll(selector)].map((line) => said(line));

  /** Each economy's four figures, out of the full sums. */
  const figures = (why: Element) =>
    [...why.querySelectorAll('[data-why-economy]')].map((block) => {
      const text = said(block);
      return [
        block.getAttribute('data-why-economy'),
        /Each facility adds ([\d.]+%)\. /u.exec(text)?.[1],
        /A port here starts with ([\d.]+%)\. /u.exec(text)?.[1],
        /Up to ([\d.]+%): /u.exec(text)?.[1],
      ];
    });

  // What the live site answered on 3 December 2026, worked out by hand from
  // the game's rules: what each facility adds, what a port starts with, and
  // "up to".
  it.each([
    // Good reserves add 0.4 to the body's 1.0 and to a hub's 0.8. Seven
    // ground slots: 1.4 + 7 × 1.2.
    [
      'refinery-band',
      'HD 52057',
      ['Body 16 i: Rocky body · 5,921 ls from the main star'],
      [['Refinery', '120%', '140%', '980%']],
    ],
    // Biological signals give the port Agriculture 1.0 and add 0.4 to it and
    // to a large farm settlement's 0.8: 1.4 + 6 × 1.2.
    [
      'agriculture-near-sol',
      'HIP 40136',
      ['Body A 4: High metal content world · 1,115 ls from the main star'],
      [['Agriculture', '120%', '140%', '860%']],
    ],
    [
      'agriculture-near-colonia',
      'Eol Prou WY-P c6-0',
      ['Body B 5: High metal content world · 268,261 ls from the main star'],
      [['Agriculture', '120%', '140%', '860%']],
    ],
    // Orbiting an ammonia world adds 0.4 to both; the system's black hole
    // and its neutron star add 0.4 each to Tourism. Nothing is built on the
    // ground, so "up to" is the port's start.
    [
      'hightech-tourism-band',
      'Eol Prou GG-Y f32',
      ['Body B 5: Ammonia world · 19,280 ls from the main star'],
      [
        ['HighTech', '120%', '140%', '140%'],
        ['Tourism', '200%', '220%', '220%'],
      ],
    ],
    // 0.8 for the link and four bonuses of 0.4.
    [
      'tourism-purest-band',
      'Eol Prou PX-U e2-1579',
      ['Body B 1: Water world · 5,453 ls from the main star'],
      [['Tourism', '240%', '260%', '260%']],
    ],
    // Its biological signals add 0.4 to each High Tech and Tourism facility:
    // 5 ground slots × 1.2.
    [
      'none-near-sol',
      "Teegarden's star",
      [
        'Body 2: Icy body · 500 ls from the main star',
        'Body 2: Icy body · 500 ls from the main star',
      ],
      [
        ['HighTech', '120%', '0%', '600%'],
        ['Tourism', '120%', '0%', '600%'],
      ],
    ],
    // A white dwarf gives a port both, and adds 0.4 to Tourism. Nothing to
    // land on, so "up to" is the port's own.
    [
      'none-near-sol',
      'Charick Drift',
      [
        "Star A: White Dwarf (DC) Star · the system's main star",
        "Star A: White Dwarf (DC) Star · the system's main star",
      ],
      [
        ['Tourism', '120%', '140%', '140%'],
        ['HighTech', '80%', '100%', '100%'],
      ],
    ],
    // Two moons. Extraction: 1.8 and 2 ground slots × 1.6. Industrial: 1.4
    // and 3 ground slots × 1.2.
    [
      'none-near-sol',
      'Hermitage',
      [
        'Body 4 a: Icy body · 1,166 ls from the main star',
        'Body 1 a: Icy body · 158 ls from the main star',
      ],
      [
        ['Extraction', '160%', '180%', '500%'],
        ['Industrial', '120%', '140%', '500%'],
      ],
    ],
    // Each counts all six ground slots: 1.8 + 6 × 1.6, and 1.4 + 6 × 1.2.
    [
      'none-band',
      'Hypoae Ain RM-Z c27-18',
      [
        'Body A 3: High metal content world · 76 ls from the main star',
        'Body A 3: High metal content world · 76 ls from the main star',
      ],
      [
        ['Extraction', '160%', '180%', '999%'],
        ['Industrial', '120%', '140%', '860%'],
      ],
    ],
  ] as const)('every figure of %s, %s', (name, system, bodies, economies) => {
    const why = whyOf(name, system);
    expect(lines(why, '[data-why-kind]')).toEqual(bodies);
    expect(figures(why)).toEqual(economies);
  });

  it('two economies that cannot both have the ground', () => {
    const why = whyOf('none-band', 'Hypoae Ain RM-Z c27-18');
    expect(said(why.querySelector('[data-why-alternatives]'))).toBe(
      'Each "up to" takes every ground slot there: it is one or the other, not both.',
    );
  });

  it.each(answers.map((answer) => [answer.name, answer] as const))(
    'adds up as it is written, in per cent and with no figure left as 1.0: %s',
    (_name, answer) => {
      const number = (words: string) => Number(words.replace(/[,%]/gu, ''));
      let sums = 0;
      for (const system of answer.results) {
        const { why } = show(system, answer.economy);
        const text = said(why);
        // "That is 80% for the build itself, +40% for …": after what it comes to.
        for (const [, comes, sum] of text.matchAll(
          /(\d+%)\. That is ((?:[^.;]|\.(?=\d))+?)[.;]/gu,
        )) {
          const parts = [...sum.matchAll(/([−+]?)(\d+)%/gu)];
          if (text.includes(`${sum}; raised to`)) continue;
          expect(
            parts.reduce(
              (all, [, sign, part]) =>
                all + Number(part) * (sign === '−' ? -1 : 1),
              0,
            ),
            sum,
          ).toBe(number(comes));
          sums += 1;
        }
        // "Up to 980%: the port's 140%, plus 7 × 120%".
        for (const [, comes, port, slots, each, rest] of text.matchAll(
          /Up to (\d+%): the port's (\d+%), plus (\d+) × (\d+%)(.{0,200})/gu,
        )) {
          const all = number(port) + Number(slots) * number(each);
          expect(number(comes)).toBe(Math.min(all, 999));
          // Beside that very sum: it is said of the short one above it too.
          if (all > 999)
            expect(rest).toContain(
              `The game shows no more than 999%. The parts add up to ${economyPercent(all / 100)}.`,
            );
          sums += 1;
        }
        // People in billions, and shares of a production, are no strengths.
        expect(
          text
            .replace(/\d+\.\d+(?:%| billion| million)/gu, '')
            .match(/(?<![\d.])\d\.\d{1,2}(?![\d.])/gu) ?? [],
        ).toEqual([]);
        cleanup();
      }
      expect(sums).toBeGreaterThan(0);
    },
  );

  it('says what the parts add up to where the game would stop at 999%', () => {
    const why = whyOf('none-band', 'Hypoae Ain RM-Z c27-18');
    const extraction = why.querySelector('[data-why-sum="Extraction"]');
    expect(said(extraction)).toContain('= up to 999%');
    expect(said(extraction!.querySelector('[data-why-stops]'))).toBe(
      'The game shows no more than 999%. The parts add up to 1,140%.',
    );
    expect(
      why.querySelector('[data-why-sum="Industrial"] [data-why-stops]'),
    ).toBeNull();
  });

  it('two bodies that circle each other, with the warning', () => {
    expect(said(whyOf('hightech-tourism-band', 'Eol Prou GG-Y f32'))).toContain(
      'Take care in orbit: body B 5 is one of a pair of bodies circling each other. Where a pair is close together, sites around it can move out of reach, a bug in the game.',
    );
  });

  it('two systems nothing separates', () => {
    const why = whyOf('tourism-purest-band', 'Floarps AA-A g17');
    expect(said(why.querySelector('[data-why-fold="place"]'))).toBe(
      'Its place in the list Level with the system above: nothing Find can measure separates them. Their orbital slots will decide.',
    );
    // The game's count of its bodies is not on record: 59 are known.
    expect(said(why.querySelector('[data-why-room]'))).toContain(
      'The bodies known so far have room for 54 ground builds in total, across 41 landable bodies (about 1 each): our guess.',
    );
  });

  it('has each economy in its own colour', () => {
    const why = whyOf('none-near-sol', 'Hermitage');
    const colours = [...why.querySelectorAll<HTMLElement>('.why-sum')].map(
      (sum) => sum.style.getPropertyValue('--economy-colour'),
    );
    expect(colours.every((colour) => colour.length > 0)).toBe(true);
    expect(new Set(colours).size).toBe(2);
  });

  it('Refinery at a rocky body with good reserves', () => {
    const why = whyOf('refinery-band', 'HD 52057');
    expect(said(why.querySelector('h3'))).toBe('Refinery at body 16 i');
    expect(lines(why, '[data-way]')).toEqual([
      'On the ground: 120%. That is 80% for the build itself, +40% for major or pristine reserves in the system. Built as: Refinery hub.',
      'A small port nested in orbit beside the main one: 80%. That is 40% for the build itself, +40% for major or pristine reserves in the system. A small port passes its economy on to the main one.',
    ]);
    const text = said(why.querySelector('[data-why-economy="Refinery"]'));
    expect(text).toContain(
      'A port here starts with 140%. That is 100% from the body, +40% for major or pristine reserves in the system.',
    );
    expect(text).toContain(
      "Up to 980%: the port's 140%, plus 7 × 120% for a facility on each of the 7 ground slots at body 16 i.",
    );
    // Seven is where the slot rule stops; the guide says a few have more.
    expect(said(why)).toContain(
      'The ground-slot rule stops at 7 for one body; a few bodies have more, and then "up to" is higher.',
    );
    expect(said(why)).toContain(
      'Nothing else at that port. A port here starts with no other economy.',
    );
    expect(said(why.querySelector('[data-why-signals]'))).toBe(
      'No signals are on record for body 16 i: either it has none, or nobody has scanned it. The galaxy data cannot tell which. Biological and geological signals add economies to a port there and change what some facilities add, so scan it before you build.',
    );
    expect(said(why.querySelector('[data-why-room]'))).toBe(
      'Room in the whole system: 81 or more ground builds, all bodies together Body 16 i has room for 7 or more ground builds: our guess, count them in the game. All 51 bodies known. The whole system has room for 81 or more ground builds in total, across 33 landable bodies (about 2 each): our guess. Count them in the game. For the whole system, orbital slots probably 58 to 77 across these 51 bodies; check each body in game. About 8 systems in 10 fall inside such a range.',
    );
    // What "port starts with" is true of, with the guide's page.
    expect(said(why.querySelector('[data-why-colony-port]'))).toBe(
      '"Port starts with" is for a colony port: a Coriolis, an Orbis and the like. A specialised outpost (Industrial, Scientific, Military) starts with its own economy alone. The body can still add to it or take from it.',
    );
    expect(said(why.querySelector('[data-why-source]'))).toMatch(
      /^The rules are from players' Colonisation Mega Guide, pages [\d, toand]+\.$/u,
    );
  });

  it('names the body that the page of the system has first, here and on the card', () => {
    const { results, economy } = recorded('refinery-band');
    const row = results.find(({ name }) => name === 'HD 52057')!;
    const [pick] = row.card!.picks;
    // What the planner answers there for Extraction (tests/test_where_to_build.py).
    const other = {
      name: 'HD 52057 7',
      ground_slots: 5,
      ground_slots_at_limit: false,
      why: 'clean' as const,
    };
    for (const system_page of [other, null]) {
      const props = {
        system: {
          ...row,
          card: { ...row.card!, picks: [{ ...pick, system_page }] },
        },
        context: economy,
      };
      for (const show of [
        () => render(EconomySummary, { props }),
        () => render(EconomyWhy, { props }),
      ]) {
        const { container } = show();
        expect(
          [...container.querySelectorAll('[data-other-body]')].map(said),
        ).toEqual(
          system_page
            ? ['Or build at body 7: no other economy, room for 5.']
            : [],
        );
        cleanup();
      }
    }
  });

  it('Refinery at a glance: all that is said on opening', () => {
    const why = whyOf('refinery-band', 'HD 52057');
    expect(onOpening(why)).toBe(
      `Refinery at body 16 i Build your port at body 16 i, and put a Refinery hub on each of its 7 ground slots. Each one gets a bonus for the rich reserves. A Refinery port from day one, a clean market Your first port goes where the game's flag stands: see the system map. If that is not body 16 i, build this one second. Body 16 i has room for 7 or more ground builds: our guess, count them in the game. Good to know No other economy gets into that port. Facilities in orbit add more. The game shows how many fit. Watch out No signals are on record. Scan it before you build. How the 980% adds up More about this body and port Room in the whole system: 81 or more ground builds, all bodies together ${said(why.querySelector('[data-why-source]'))}`,
    );
  });

  it('Agriculture where the port has two more economies', () => {
    const why = whyOf('agriculture-near-sol', 'HIP 40136');
    expect(lines(why, '[data-way]')).toEqual([
      'In orbit: 80%. That is 40% for the build itself, +40% for biological signals on the body. Built as: Space farm.',
      'On the ground: 120%. That is 80% for the build itself, +40% for biological signals on the body. Built as: large agriculture settlement.',
    ]);
    expect(lines(why, '[data-why-other]')).toEqual([
      'Extraction 140%. That is 100% from the body, +40% for major or pristine reserves in the system. It would sit second, which does no harm.',
      "Terraforming 100%. That is 100% from the body. It would sit third or lower, where its own goods are not sure; the guide's table has it at odds with Agriculture; highly compatible with Extraction.",
    ]);
    // One of them sits lower than second, so the guide's table is named.
    expect(said(why)).toContain(
      "Also at that port. A port's top two economies always get on; the guide's table says how a third gets on with them. That table is its authors' best assessment, not a rule of the game.",
    );
  });

  it('Refinery where the port’s only other economy sits second', () => {
    const why = whyOf('refinery-band', 'Graea Hypue OM-H b15-19');
    expect(lines(why, '[data-why-other]')).toEqual([
      'Industrial 140%. That is 100% from the body, +40% for major or pristine reserves in the system. It would sit second, which does no harm.',
    ]);
    // Nothing sits lower than second: the guide's table has no part here.
    expect(said(why)).toContain(
      "Also at that port. A port's top two economies always get on.",
    );
    expect(said(why)).not.toContain("the guide's table");
  });

  it('a pair that shares one body’s ground slots', () => {
    const why = whyOf(
      'industrial-refinery-near-sol',
      'Col 285 Sector GD-F b26-1',
    );
    expect(
      said(why.querySelector('[data-why-economy="Industrial"]')),
    ).toContain(
      "Up to 500%: the port's 140%, plus 3 × 120% for a facility on its share of the ground slots at body 2 (3).",
    );
    expect(said(why.querySelector('[data-why-economy="Refinery"]'))).toContain(
      "Up to 620%: the port's 140%, plus 4 × 120% for a facility on its share of the ground slots at body 2 (4).",
    );
    expect(lines(why, '[data-why-economy="Industrial"] [data-way]')[0]).toBe(
      'On the ground: 120%. That is 80% for the build itself, +40% for major or pristine reserves in the system. Built as: Industrial hub or large industrial settlement.',
    );
  });

  it('a white dwarf: nothing on the ground, and the orbit warning', () => {
    const why = whyOf('none-near-sol', 'Charick Drift');
    expect(lines(why, 'h3')).toEqual([
      'Tourism at star A',
      'High Tech at star A',
    ]);
    const tourism = said(why.querySelector('[data-why-economy="Tourism"]'));
    expect(tourism).toContain(
      'A port here starts with 140%. That is 100% from the body, +40% for a white dwarf in the system.',
    );
    expect(tourism).toContain(
      "Up to 140%: the port's 140%; nothing can be built on the ground here. Facilities in orbit add to it.",
    );
    expect(said(why)).toContain(
      'Take care in orbit: sites around a white dwarf can move out of reach, a bug in the game.',
    );
    expect(said(why.querySelector('[data-why-room]'))).toContain(
      'All 2 bodies known. None of them can be landed on. For the whole system, orbital slots very uncertain with fewer than 7 bodies known; check in game.',
    );
  });

  it('a system none of whose bodies are known', () => {
    const why = whyOf('none-near-sol', "Witch's Reach");
    expect(why.querySelector('[data-why-pick]')).toBeNull();
    expect(said(why.querySelector('[data-why-room]'))).toBe(
      'None of its bodies are known yet, so nothing can be said of its room.',
    );
  });

  it('one star and nothing else: an economy the star does not give', () => {
    const why = whyOf('none-near-sol', 'EE Leonis');
    expect(lines(why, 'h3')).toEqual([
      'Military at EE Leonis',
      'High Tech at EE Leonis',
    ]);
    // A star gives a port Military. High Tech has to be brought, and with
    // nothing to land on its "up to" is 0.0, which is not all there is.
    const hightech = said(why.querySelector('[data-why-economy="HighTech"]'));
    expect(hightech).toContain(
      'In orbit: 80%. That is 80% for the build itself. Built as: Medical installation or Research station.',
    );
    expect(hightech).toContain(
      'A port here starts with 0%. This body does not give a port High Tech; facilities bring it.',
    );
    expect(hightech).toContain(
      "Up to 0%: the port's 0%; nothing can be built on the ground here. Facilities in orbit add to it.",
    );
    expect(said(why.querySelector('[data-why-room]'))).toContain(
      'Its 1 body is known. It cannot be landed on. For the whole system, orbital slots very uncertain with fewer than 7 bodies known; check in game.',
    );
  });

  it('a water world: four bonuses, each with its page, and what big ports hold there', () => {
    const why = whyOf('tourism-purest-band', 'Eol Prou PX-U e2-1579');
    expect(lines(why, '[data-way]')).toEqual([
      'In orbit: 240%. That is 80% for the build itself, +40% for a black hole in the system, +40% for orbiting a water world, +40% for a white dwarf in the system, +40% for a neutron star in the system. Built as: Space bar or Tourist installation.',
    ]);
    expect(lines(why, '[data-why-other]')).toEqual([
      'Agriculture 140%. That is 100% from the body, +40% for orbiting a water world. It would sit second, which does no harm.',
    ]);
    expect(said(why)).toContain(
      'People: at a water world, a Dodecahedron fills up to about 4.2 billion people, an Orbis or Ocellus to about 1.8 billion and a Coriolis to about 60 million. It takes over a year. More people means more goods.',
    );
  });

  it('a system with bodies nobody has found yet', () => {
    const why = whyOf('agriculture-near-colonia', 'Eol Prou WY-P c6-0');
    expect(said(why.querySelector('[data-why-room]'))).toContain(
      '51 of 56 bodies known. The bodies known so far have room for 87 ground builds in total, across 34 landable bodies (about 3 each): our guess. Count them in the game.',
    );
  });

  it('says why a system’s place in the list is not up to date', () => {
    // No recorded card is out of step with its place: the first recorded
    // one, told that it is.
    const answer = recorded('refinery-band');
    const system = answer.results[0];
    const { why } = show(
      { ...system, card: { ...system.card!, in_step: false } },
      answer.economy,
    );
    expect(said(why)).toContain(
      'The galaxy data for this system changed after it was last scored. Its place in this list is from before the change; the next scoring run puts it right.',
    );
  });
});

describe('the slots the member counted in the game', () => {
  afterEach(() => localStorage.clear());

  it('stand where the predicted ones would', () => {
    const { results, economy } = recorded('refinery-near-sol');
    const [system, next] = results;
    const { body } = system.card!.picks[0];
    const record = plannerToRecord({
      system_id64: system.id64,
      sites: [],
      slots: { [body.id]: { orbital_slots: 3, surface_slots: 4 } },
    });
    colonyProjects.set({
      version: 3,
      state: { projects: { [record.id]: record } },
    });
    const { why } = show(system, economy);
    const mine = why.querySelector('[data-you-counted]');
    // What they come to is worked out by the site (ByMyCounts.svelte).
    expect(said(mine)).toBe(
      'You counted 4 ground slots and 3 orbital slots at body 2.',
    );
    expect(said(why)).not.toContain('ody 2 has room for');
    expect(said(why.querySelector('[data-why-fold="room"]'))).toContain(
      'You counted 4 ground slots at 1 body and 3 orbital slots at 1.',
    );
    cleanup();
    // Another system, which the member counted nothing in, is as it was.
    expect(
      show(next, economy).why.querySelector('[data-you-counted]'),
    ).toBeNull();
  });

  it('say that the figure needs a slot in orbit where none was counted', () => {
    const { results, economy } = recorded('refinery-near-sol');
    const [system] = results;
    const { body } = system.card!.picks[0];
    const counting = (orbital_slots: number) => {
      cleanup();
      const record = plannerToRecord({
        system_id64: system.id64,
        sites: [],
        slots: { [body.id]: { orbital_slots, surface_slots: 4 } },
      });
      colonyProjects.set({
        version: 3,
        state: { projects: { [record.id]: record } },
      });
      return show(system, economy).why.querySelector('[data-you-counted]');
    };
    expect(body.is_landable).toBe(true);
    expect(said(counting(0))).toBe(
      'You counted 4 ground slots and no orbital slots at body 2. The sum below needs one free slot in orbit at body 2 for the port, and you counted none. With the port on the ground it takes one ground slot, and the figure is lower.',
    );
    expect(said(counting(1))).toBe(
      'You counted 4 ground slots and 1 orbital slot at body 2.',
    );
  });
});
