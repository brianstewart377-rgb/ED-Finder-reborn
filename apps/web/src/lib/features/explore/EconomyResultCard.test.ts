import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import type { EconomyFindContext, EconomySystem } from '$lib/api/client';
import EconomyResultCard from './EconomyResultCard.svelte';
import { RECORDED_NAMES, recorded } from './economy-fixtures';
import {
  amount,
  bodyKindWords,
  economiesLabel,
  economyLabel,
  groundSlotsWords,
  inWords,
  LEVEL_WORDS,
  otherBrief,
  roomLineWords,
  unknownNames,
  unknownWords,
  warningWords,
  worstColour,
} from './economy-words';

afterEach(cleanup);

/** The text of an element as one line. */
const said = (element: Element | null): string =>
  (element?.textContent ?? '').replace(/\s+/gu, ' ').trim();

function show(system: EconomySystem, context: EconomyFindContext) {
  const { container } = render(EconomyResultCard, {
    props: { system, context },
  });
  const card = container.querySelector(`[data-economy-card="${system.id64}"]`)!;
  expect(card).not.toBeNull();
  return { card, container };
}

// Each recorded answer of a search that names an economy or a pair, and the
// ones that name none.
const answers = RECORDED_NAMES.map((name) => ({ name, ...recorded(name) }));
const named = answers.filter((answer) => answer.economy.economies.length > 0);
const unnamed = answers.filter(
  (answer) => answer.economy.economies.length === 0,
);

describe('a result of Find by economy', () => {
  it.each(named.map((answer) => [answer.name, answer] as const))(
    'names the body to build on and the numbers for each economy asked: %s',
    (_name, answer) => {
      expect(answer.results.length).toBeGreaterThan(0);
      for (const system of answer.results) {
        const { card } = show(system, answer.economy);
        const picks = system.card!.picks;
        // One body for one economy, and one body for both of a pair.
        expect(picks).toHaveLength(1);
        const [pick] = picks;
        const section = card.querySelector('[data-card-pick]')!;
        expect(section.getAttribute('data-card-pick')).toBe(
          answer.economy.economies.join('+'),
        );
        expect(said(section.querySelector('.kit-chip'))).toBe(
          economiesLabel(answer.economy.economies),
        );
        expect(said(section.querySelector('.build-at'))).toBe(
          `Build at ${pick.body.name}, ${bodyKindWords(pick.body)}`,
        );
        expect(said(section.querySelector('.body-facts'))).toContain(
          groundSlotsWords(pick.body),
        );
        // The table: an economy a line, the game's two numbers, and "up to".
        // It is named by the line above it.
        const table = within(section as HTMLElement).getByRole('table', {
          name: `Build at ${pick.body.name}, ${bodyKindWords(pick.body)}`,
        });
        expect(
          within(table)
            .getAllByRole('columnheader')
            .map((cell) => said(cell)),
        ).toEqual([
          'Economy',
          'Each facility adds',
          'Port starts with',
          'Up to',
        ]);
        const lines = within(table).getAllByRole('row').slice(1);
        expect(lines).toHaveLength(answer.economy.economies.length);
        lines.forEach((line, index) => {
          const numbers = pick.numbers[index];
          expect(said(within(line).getByRole('rowheader'))).toBe(
            economyLabel(numbers.economy),
          );
          expect(
            within(line)
              .getAllByRole('cell')
              .map((cell) => said(cell)),
          ).toEqual([
            amount(numbers.each_facility_adds),
            amount(numbers.port_starts_with),
            amount(numbers.ground_part),
          ]);
        });
        // For a pair, a line under the table says how many of the body's
        // ground slots each economy got: that is what its "up to" counts.
        // Where no ground slot is counted at all, a line says that instead.
        const onGround = pick.numbers.some(
          (numbers) => numbers.ground_slots_used > 0,
        );
        const shares = section.querySelector('[data-card-shares]');
        expect(shares !== null).toBe(pick.numbers.length > 1 && onGround);
        if (shares)
          for (const numbers of pick.numbers)
            expect(said(shares)).toContain(
              `${numbers.ground_slots_used} for ${economyLabel(numbers.economy)}`,
            );
        expect(section.querySelector('[data-card-no-ground]') !== null).toBe(
          !onGround,
        );
        cleanup();
      }
    },
  );

  it.each(unnamed.map((answer) => [answer.name, answer] as const))(
    'shows the two strongest economies, and where to build each, where none was asked: %s',
    (name, answer) => {
      expect(answer.results.length).toBeGreaterThan(0);
      let twoBodies = 0;
      for (const system of answer.results) {
        const { card } = show(system, answer.economy);
        const picks = system.card!.picks;
        expect(picks.length).toBeLessThanOrEqual(2);
        if (picks.length === 0) {
          expect(card.querySelector('[data-card-empty]')).not.toBeNull();
          expect(card.querySelector('table')).toBeNull();
          cleanup();
          continue;
        }
        // The body to build on is said once where both do best at one body.
        const bodies = [...new Set(picks.map((pick) => pick.body.id))];
        if (bodies.length > 1) twoBodies += 1;
        const tables = within(card as HTMLElement).getAllByRole('table');
        expect(tables).toHaveLength(bodies.length);
        expect(
          [...card.querySelectorAll('.build-at')].map((line) => said(line)),
        ).toEqual(
          bodies.map((id) => {
            const { body } = picks.find((pick) => pick.body.id === id)!;
            return `Build at ${body.name}, ${bodyKindWords(body)}`;
          }),
        );
        const lines = tables.flatMap((table) =>
          within(table).getAllByRole('row').slice(1),
        );
        expect(lines).toHaveLength(picks.length);
        lines.forEach((line, index) => {
          const pick = picks[index];
          const numbers = pick.numbers[0];
          // Each table is named for the body its lines are about.
          expect(line.closest('table')).toHaveAccessibleName(
            `Its strongest economies Build at ${pick.body.name}, ${bodyKindWords(pick.body)}`,
          );
          expect(said(within(line).getByRole('rowheader'))).toBe(
            index > 0 && pick.level_with_previous
              ? `${economiesLabel(pick.economies)} (level with ${economiesLabel(picks[index - 1].economies)})`
              : economiesLabel(pick.economies),
          );
          expect(
            within(line)
              .getAllByRole('cell')
              .map((cell) => said(cell)),
          ).toEqual([
            amount(numbers.each_facility_adds),
            amount(numbers.port_starts_with),
            amount(numbers.ground_part),
          ]);
        });
        // Under each body's table: that its two "up to" numbers cannot both
        // be had, or that no ground slot is counted there.
        for (const place of card.querySelectorAll('[data-card-place]')) {
          const here = picks.filter(
            (pick) => pick.body.id === place.getAttribute('data-card-place'),
          );
          const onGround = here.some(
            (pick) => pick.numbers[0].ground_slots_used > 0,
          );
          expect(place.querySelector('[data-card-no-ground]') !== null).toBe(
            !onGround,
          );
          expect(place.querySelector('[data-card-alternatives]') !== null).toBe(
            onGround && here.length > 1,
          );
        }
        // The economies level with the last one shown are named.
        const level = card.querySelector('[data-card-also-level]');
        expect(level !== null).toBe(system.card!.also_level.length > 0);
        for (const economy of system.card!.also_level)
          expect(said(level)).toContain(economyLabel(economy));
        cleanup();
      }
      // Near Sol two of the ten have their economies at two bodies; of the
      // ten with the most room across the band, none has.
      expect(twoBodies).toBe(name === 'none-near-sol' ? 2 : 0);
    },
  );

  it('lists the port’s other economies, marking those lower than second', () => {
    let others = 0;
    let pure = 0;
    for (const answer of named)
      for (const system of answer.results) {
        const { card } = show(system, answer.economy);
        const [pick] = system.card!.picks;
        const line = said(card.querySelector('.also'));
        if (pick.also_at_that_port.length === 0) {
          pure += 1;
          expect(line).toMatch(
            /^Nothing else at that port: a pure (market|pair)\.$/u,
          );
        } else {
          expect(line).toBe(
            `Also at that port: ${pick.also_at_that_port.map(otherBrief).join(', ')}.`,
          );
          const marked = [...card.querySelectorAll('.also .other')];
          expect(marked).toHaveLength(pick.also_at_that_port.length);
          pick.also_at_that_port.forEach((other, index) => {
            others += 1;
            // The colour is the guide's, and never stands alone: the words
            // beside it say the same.
            expect(marked[index].getAttribute('data-compatibility')).toBe(
              other.place === 'second' ? null : worstColour(other),
            );
          });
        }
        cleanup();
      }
    expect(others).toBeGreaterThan(0);
    expect(pure).toBeGreaterThan(0);
  });

  it('says what is not known, what to take care with, and the room', () => {
    for (const answer of answers)
      for (const system of answer.results) {
        const { card } = show(system, answer.economy);
        const room = system.card!.room;
        // Nothing can be said of the room of a system with no known bodies.
        if (room.bodies_known === 0)
          expect(card.querySelector('[data-card-room]')).toBeNull();
        else
          expect(said(card.querySelector('[data-card-room]'))).toBe(
            roomLineWords(room),
          );
        // "Not scanned" is never said: the data cannot tell (the note is in
        // "Why here?").
        expect(said(card)).not.toMatch(/scanned/iu);
        const unknown = card.querySelector('[data-card-unknown]');
        if (answer.economy.economies.length > 0) {
          const [pick] = system.card!.picks;
          expect(said(unknown)).toBe(
            unknownWords(pick).length
              ? `Not known, so not counted: ${inWords(unknownWords(pick), 'and')}.`
              : '',
          );
          const warnings = [...card.querySelectorAll('[data-card-warning]')];
          expect(warnings.map((warning) => said(warning))).toEqual(
            pick.warnings.map((warning) => warningWords(warning, pick)),
          );
        } else {
          // With no economy asked for, what is not known of either pick is
          // named once, without the numbers.
          const names = unknownNames(system.card!.picks);
          expect(said(unknown)).toBe(
            names.length
              ? `Not known, so not counted: ${inWords(names, 'and')}.`
              : '',
          );
        }
        const level = card.querySelector('[data-card-level]');
        expect(level !== null).toBe(system.level_with_previous !== null);
        if (system.level_with_previous)
          expect(said(level)).toBe(LEVEL_WORDS[system.level_with_previous]);
        expect(card.querySelector('[data-card-out-of-step]') !== null).toBe(
          !system.card!.in_step,
        );
        cleanup();
      }
  });

  it('says so when a system’s place in the list is not up to date', () => {
    // No recorded card is out of step with its place, so the first recorded
    // one is told that it is; and then that Find's facts are being worked
    // out again, which no recorded answer was taken during.
    const answer = named[0];
    const system = answer.results[0];
    expect(system.card!.in_step).toBe(true);
    const outOfStep = { ...system, card: { ...system.card!, in_step: false } };
    const first = show(outOfStep, answer.economy);
    expect(said(first.card.querySelector('[data-card-out-of-step]'))).toBe(
      'The galaxy data for this system changed after it was last scored. Its place in this list is from before the change; the next scoring run puts it right.',
    );
    cleanup();
    const second = show(outOfStep, {
      ...answer.economy,
      facts: { ...answer.economy.facts, updating: true },
    });
    expect(said(second.card.querySelector('[data-card-out-of-step]'))).toBe(
      "Find's facts are being worked out again, and this system's place in the list is still the old one. It is put right as that work reaches it.",
    );
  });

  it('still stands when its details could not be worked out', () => {
    // Every recorded system has its card: the first one, with it taken away.
    const answer = named[0];
    const { card } = show({ ...answer.results[0], card: null }, answer.economy);
    expect(said(card.querySelector('[data-card-missing]'))).toBe(
      'The details of this system could not be worked out. Its place in the list still stands.',
    );
    expect(card.querySelector('table')).toBeNull();
    expect(card.querySelector('[data-card-room]')).toBeNull();
  });

  it('says what its words mean, to a pointer, a tap or the keyboard', async () => {
    const answer = recorded('refinery-near-sol');
    show(answer.results[0], answer.economy);
    const term = screen.getByRole('button', { name: 'Up to' });
    expect(term).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByRole('tooltip')).toBeNull();
    // The pointer on it.
    await fireEvent.mouseEnter(term);
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      "How far the economy can be built up here: the port's start, plus a facility on every ground slot of the body.",
    );
    expect(term).toHaveAccessibleDescription(
      screen.getByRole('tooltip').textContent!,
    );
    await fireEvent.mouseLeave(term);
    expect(screen.queryByRole('tooltip')).toBeNull();
    // A tap, and a second tap.
    await fireEvent.click(term);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    await fireEvent.click(term);
    expect(screen.queryByRole('tooltip')).toBeNull();
    // The keyboard's focus, and Escape.
    await fireEvent.focus(screen.getByRole('button', { name: 'Room' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'How much there is to build on in the whole system',
    );
    await fireEvent.keyDown(screen.getByRole('button', { name: 'Room' }), {
      key: 'Escape',
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
    // Each column's word has its help.
    for (const word of ['Each facility adds', 'Port starts with', 'Up to'])
      expect(screen.getByRole('columnheader', { name: word })).toContainElement(
        screen.getByRole('button', { name: word }),
      );
  });

  it('says for a pair that "up to" counts the slots each economy is given', async () => {
    const answer = recorded('industrial-refinery-near-sol');
    show(answer.results[0], answer.economy);
    await fireEvent.mouseEnter(screen.getByRole('button', { name: 'Up to' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      "the port's start, plus a facility on each ground slot that economy is given. The body's ground slots are shared out between the two.",
    );
  });

  it('shows each economy in its own colour', () => {
    const answer = recorded('none-near-sol');
    const system = answer.results.find((each) => each.name === 'Hermitage')!;
    const { card } = show(system, answer.economy);
    const names = [...card.querySelectorAll('tbody th .economy')];
    expect(names.map((name) => said(name))).toEqual([
      'Extraction',
      'Industrial',
    ]);
    // Two economies, two colours; and the words say which is which.
    const colours = names.map((name) => (name as HTMLElement).style.color);
    expect(colours.every((colour) => colour.length > 0)).toBe(true);
    expect(new Set(colours).size).toBe(2);
  });

  it('has no accessibility violations, for an economy, a pair and none', async () => {
    for (const answer of [named[0], named.at(-1)!, unnamed[0]]) {
      const { container } = show(answer.results[0], answer.economy);
      const results = await axe.run(container, {
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(results.violations).toEqual([]);
      cleanup();
    }
  });
});

// What the live site answered on 3 December 2026, written out by hand from
// the game's rules and not through the page's own wording code. A change to
// the words or to how a card is laid out shows up here.
describe('cards checked by hand', () => {
  const cardOf = (name: Parameters<typeof recorded>[0], system: string) => {
    const answer = recorded(name);
    const row = answer.results.find((result) => result.name === system)!;
    expect(row).toBeDefined();
    return show(row, answer.economy).card;
  };
  const numbers = (card: Element) =>
    [...card.querySelectorAll('tbody tr')].map((line) =>
      [...line.querySelectorAll('th, td')].map((cell) => said(cell)),
    );
  /** Each "Build at" line with the body's facts beside it. */
  const where = (card: Element) =>
    [...card.querySelectorAll('.pick-head')].map((line) => [
      said(line.querySelector('.build-at')),
      said(line.querySelector('.body-facts')),
    ]);

  it('Refinery across the band: a rocky body with good reserves', () => {
    const card = cardOf('refinery-band', 'HD 52057');
    expect(said(card.querySelector('.build-at'))).toBe(
      'Build at HD 52057 16 i, Rocky body',
    );
    expect(said(card.querySelector('.body-facts'))).toBe(
      'HD 52057 16 i has room for 7 or more ground builds (predicted) · 5,921 ls from the arrival star',
    );
    // A rocky body gives a port Refinery 1.0; good reserves add 0.4 to it
    // and to a hub's 0.8. Seven ground slots: 1.4 + 7 × 1.2.
    expect(numbers(card)).toEqual([['Refinery', '1.2', '1.4', '9.8']]);
    expect(said(card.querySelector('.also'))).toBe(
      'Nothing else at that port: a pure market.',
    );
    // 51 bodies: (11 × 51 + 25) / 10 and (14 × 51 + 60) / 10, rounded down.
    expect(said(card.querySelector('[data-card-room]'))).toBe(
      'Room: the whole system has room for 81 or more ground builds in total, across 33 landable bodies (about 2 each, predicted); orbital slots probably 58 to 77 across these 51 bodies; check each body in game.',
    );
    // No signals on record there, which the card leaves to "Why here?".
    expect(card.querySelector('[data-card-unknown]')).toBeNull();
    expect(card.querySelector('[data-card-warning]')).toBeNull();
  });

  it('Agriculture near Sol: farms, with the port’s other two economies', () => {
    const card = cardOf('agriculture-near-sol', 'HIP 40136');
    expect(said(card.querySelector('.build-at'))).toBe(
      'Build at HIP 40136 A 4, High metal content world',
    );
    expect(said(card.querySelector('.body-facts'))).toBe(
      'HIP 40136 A 4 has room for 6 ground builds (predicted) · 1,115 ls from the arrival star',
    );
    // Biological signals give the port Agriculture 1.0 and add 0.4 to it
    // and to a large farm settlement's 0.8: 1.4 + 6 × 1.2.
    expect(numbers(card)).toEqual([['Agriculture', '1.2', '1.4', '8.6']]);
    // Extraction (the body's own, with good reserves) would sit second.
    // Terraforming would sit third, where the guide has it red with
    // Agriculture and green with Extraction: the worse of the two is shown.
    expect(said(card.querySelector('.also'))).toBe(
      'Also at that port: Extraction 1.4 (second), Terraforming 1.0 (third or lower, its goods not sure).',
    );
    expect(
      [...card.querySelectorAll('.also .other')].map((other) =>
        other.getAttribute('data-compatibility'),
      ),
    ).toEqual([null, 'red']);
    expect(
      [...card.querySelectorAll('[data-card-warning]')].map((note) =>
        said(note),
      ),
    ).toEqual([
      "Take care: on a planet's surface, an Agriculture port sells beer, wine and liquor, but only about half of them sell grain, tea, coffee or fruit, and none sells meat or fish. In orbit it sells them all.",
    ]);
    expect(said(card.querySelector('[data-card-room]'))).toBe(
      'Room: the whole system has room for 38 ground builds in total, across 19 landable bodies (about 2 each, predicted); orbital slots probably 33 to 45 across these 28 bodies; check each body in game.',
    );
  });

  it('Industrial + Refinery near Sol: one body for both, its ground shared out', () => {
    const card = cardOf(
      'industrial-refinery-near-sol',
      'Col 285 Sector GD-F b26-1',
    );
    expect(said(card.querySelector('.kit-chip'))).toBe('Industrial + Refinery');
    expect(said(card.querySelector('.build-at'))).toBe(
      'Build at Col 285 Sector GD-F b26-1 2, Rocky Ice world',
    );
    // A rocky ice body gives a port both, 1.4 each with good reserves. Its
    // seven ground slots are shared 3 and 4: 1.4 + 3 × 1.2 and 1.4 + 4 × 1.2.
    expect(numbers(card)).toEqual([
      ['Industrial', '1.2', '1.4', '5.0'],
      ['Refinery', '1.2', '1.4', '6.2'],
    ]);
    expect(said(card.querySelector('[data-card-shares]'))).toBe(
      'The ground slots of Col 285 Sector GD-F b26-1 2 are shared out: 3 for Industrial, 4 for Refinery.',
    );
    expect(said(card.querySelector('.also'))).toBe(
      'Nothing else at that port: a pure pair.',
    );
    expect(said(card.querySelector('[data-card-room]'))).toBe(
      'Room: the whole system has room for 15 or more ground builds in total, across 7 landable bodies (about 2 each, predicted); orbital slots probably 14 to 21 across these 11 bodies; check each body in game.',
    );
  });

  it('no economy near Sol: two economies level at one icy body', () => {
    const card = cardOf('none-near-sol', "Teegarden's star");
    // One body for both, so it is named once. Its biological signals add 0.4
    // to each High Tech and Tourism facility: 5 ground slots × 1.2 = 6.0.
    expect(where(card)).toEqual([
      [
        "Build at Teegarden's star 2, Icy body",
        "Teegarden's star 2 has room for 5 ground builds (predicted) · 500 ls from the arrival star",
      ],
    ]);
    expect(numbers(card)).toEqual([
      ['High Tech', '1.2', '0.0', '6.0'],
      ['Tourism (level with High Tech)', '1.2', '0.0', '6.0'],
    ]);
    expect(card.querySelector('[data-card-also-level]')).toBeNull();
    expect(said(card.querySelector('[data-card-room]'))).toBe(
      'Room: the whole system has room for 19 ground builds in total, across 7 landable bodies (about 3 each, predicted); orbital slots probably 11 to 17 across these 8 bodies; check each body in game.',
    );
  });

  it('no economy near Sol: a white dwarf, with the warning said once', () => {
    const card = cardOf('none-near-sol', 'Charick Drift');
    // A white dwarf gives a port High Tech and Tourism, and adds 0.4 to
    // Tourism. Nothing to land on, so "up to" is the port's own.
    expect(where(card)).toEqual([
      [
        'Build at Charick Drift A, White Dwarf (DC) Star',
        "Charick Drift A has nothing to land on · the system's main star",
      ],
    ]);
    expect(numbers(card)).toEqual([
      ['Tourism', '1.2', '1.4', '1.4'],
      ['High Tech', '0.8', '1.0', '1.0'],
    ]);
    expect(said(card.querySelector('[data-card-also-level]'))).toBe(
      'Level with High Tech here: Military.',
    );
    expect(
      [...card.querySelectorAll('[data-card-warning]')].map((note) =>
        said(note),
      ),
    ).toEqual([
      'Take care in orbit: sites around a white dwarf can move out of reach, a bug in the game.',
    ]);
    expect(said(card.querySelector('[data-card-room]'))).toBe(
      'Room: nothing to land on in the system; orbital slots very uncertain with fewer than 7 bodies known; check in game.',
    );
  });

  it('no economy near Sol: two economies, each at its own moon', () => {
    const card = cardOf('none-near-sol', 'Hermitage');
    // Extraction: the port's 1.8 and 2 ground slots × 1.6 = 5.0. Industrial:
    // the port's 1.4 and 3 ground slots × 1.2 = 5.0. The same "up to", and
    // Extraction first because each of its facilities adds more.
    expect(where(card)).toEqual([
      [
        'Build at Hermitage 4 a, Icy body',
        'Hermitage 4 a has room for 2 ground builds (predicted) · 1,166 ls from the arrival star',
      ],
      [
        'Build at Hermitage 1 a, Icy body',
        'Hermitage 1 a has room for 3 ground builds (predicted) · 158 ls from the arrival star',
      ],
    ]);
    expect(
      [...card.querySelectorAll('table')].map((table) =>
        [...table.querySelectorAll('tbody tr')].map((line) =>
          [...line.querySelectorAll('th, td')].map((cell) => said(cell)),
        ),
      ),
    ).toEqual([
      [['Extraction', '1.6', '1.8', '5.0']],
      [['Industrial', '1.2', '1.4', '5.0']],
    ]);
    expect(card.querySelector('[data-card-also-level]')).toBeNull();
    expect(said(card.querySelector('[data-card-room]'))).toBe(
      'Room: the whole system has room for 7 ground builds in total, across 3 landable bodies (about 2 each, predicted); orbital slots probably 12 to 18 across these 9 bodies; check each body in game.',
    );
  });

  it('no economy near Sol: a system none of whose bodies are known', () => {
    const card = cardOf('none-near-sol', "Witch's Reach");
    expect(said(card.querySelector('[data-card-empty]'))).toBe(
      'None of its bodies are known yet.',
    );
    expect(card.querySelector('table')).toBeNull();
    expect(card.querySelector('[data-card-room]')).toBeNull();
  });

  it('High Tech + Tourism across the band: an ammonia world, nothing to land on', () => {
    const card = cardOf('hightech-tourism-band', 'Eol Prou GG-Y f32');
    expect(where(card)).toEqual([
      [
        'Build at Eol Prou GG-Y f32 B 5, Ammonia world',
        'Eol Prou GG-Y f32 B 5 has nothing to land on · 19,280 ls from the arrival star',
      ],
    ]);
    // Orbiting an ammonia world adds 0.4 to both; the system's black hole
    // and its neutron star add 0.4 each to Tourism. Nothing is built on the
    // ground, so "up to" is the port's start and no slots are shared out.
    expect(numbers(card)).toEqual([
      ['High Tech', '1.2', '1.4', '1.4'],
      ['Tourism', '2.0', '2.2', '2.2'],
    ]);
    expect(card.querySelector('[data-card-shares]')).toBeNull();
    expect(said(card.querySelector('[data-card-no-ground]'))).toBe(
      'No ground slots are counted here, so "up to" is the port\'s start alone. Facilities in orbit add to it.',
    );
    expect(said(card.querySelector('.also'))).toBe(
      'Nothing else at that port: a pure pair.',
    );
    expect(
      [...card.querySelectorAll('[data-card-warning]')].map((note) =>
        said(note),
      ),
    ).toEqual([
      'Take care in orbit: Eol Prou GG-Y f32 B 5 is one of a pair of bodies circling each other. Where a pair is close together, sites around it can move out of reach, a bug in the game.',
    ]);
    expect(said(card.querySelector('[data-card-room]'))).toBe(
      'Room: the whole system has room for 48 ground builds in total, across 25 landable bodies (about 2 each, predicted); orbital slots probably 47 to 63 across these 41 bodies; check each body in game.',
    );
  });

  it('Tourism across the band, Purest: a water world, with what big ports hold there', () => {
    const card = cardOf('tourism-purest-band', 'Eol Prou PX-U e2-1579');
    expect(where(card)).toEqual([
      [
        'Build at Eol Prou PX-U e2-1579 B 1, Water world',
        'Eol Prou PX-U e2-1579 B 1 has nothing to land on · 5,453 ls from the arrival star',
      ],
    ]);
    // 0.8 for the link and four bonuses of 0.4: the water world orbited, and
    // a black hole, a white dwarf and a neutron star in the system.
    expect(numbers(card)).toEqual([['Tourism', '2.4', '2.6', '2.6']]);
    // Purest is not "nothing else": Agriculture sits second, harmlessly.
    expect(said(card.querySelector('.also'))).toBe(
      'Also at that port: Agriculture 1.4 (second).',
    );
    expect(card.querySelector('.also .other[data-compatibility]')).toBeNull();
    expect(said(card)).toContain(
      'People: at a water world, a Dodecahedron fills up to about 4.2 billion people, an Orbis or Ocellus to about 1.8 billion and a Coriolis to about 60 million. It takes over a year. More people means more goods.',
    );
  });

  it('Tourism across the band, Purest: two systems nothing separates', () => {
    const card = cardOf('tourism-purest-band', 'Floarps AA-A g17');
    expect(said(card.querySelector('[data-card-level]'))).toBe(
      'Level with the system above: nothing Find can measure separates them. Their orbital slots will decide.',
    );
    expect(where(card)).toEqual([
      [
        'Build at Floarps AA-A g17 A, Black Hole',
        "Floarps AA-A g17 A has nothing to land on · the system's main star",
      ],
    ]);
    // The game's count of its bodies is not on record: 59 are known.
    expect(said(card.querySelector('[data-card-room]'))).toBe(
      'Room: the bodies known so far have room for 54 ground builds in total, across 41 landable bodies (about 1 each, predicted); orbital slots probably 67 to 88 across these 59 bodies; check each body in game.',
    );
  });

  it('Agriculture near Colonia: a system with bodies nobody has found yet', () => {
    const card = cardOf('agriculture-near-colonia', 'Eol Prou WY-P c6-0');
    expect(where(card)).toEqual([
      [
        'Build at Eol Prou WY-P c6-0 B 5, High metal content world',
        'Eol Prou WY-P c6-0 B 5 has room for 6 ground builds (predicted) · 268,261 ls from the arrival star',
      ],
    ]);
    // Biological signals: 1.0 from them and 0.4 more; 6 farms at 0.8 + 0.4.
    expect(numbers(card)).toEqual([['Agriculture', '1.2', '1.4', '8.6']]);
    expect(said(card.querySelector('.also'))).toBe(
      'Also at that port: Extraction 1.4 (second), Terraforming 1.0 (third or lower, its goods not sure).',
    );
    expect(
      [...card.querySelectorAll('.also .other')].map((other) =>
        other.getAttribute('data-compatibility'),
      ),
    ).toEqual([null, 'red']);
    expect(said(card.querySelector('[data-card-room]'))).toBe(
      'Room: the bodies known so far have room for 87 ground builds in total, across 34 landable bodies (about 3 each, predicted); orbital slots probably 58 to 77 across these 51 bodies; check each body in game. Only 51 of its 56 bodies are known, so it may be better than this.',
    );
  });

  it('no economy across the band: two economies that cannot both have the ground', () => {
    const card = cardOf('none-band', 'Hypoae Ain RM-Z c27-18');
    expect(where(card)).toEqual([
      [
        'Build at Hypoae Ain RM-Z c27-18 A 3, High metal content world',
        'Hypoae Ain RM-Z c27-18 A 3 has room for 6 ground builds (predicted) · 76 ls from the arrival star',
      ],
    ]);
    // Each counts all six ground slots: 1.8 + 6 × 1.6, and 1.4 + 6 × 1.2.
    expect(numbers(card)).toEqual([
      ['Extraction', '1.6', '1.8', '11.4'],
      ['Industrial', '1.2', '1.4', '8.6'],
    ]);
    expect(said(card.querySelector('[data-card-alternatives]'))).toBe(
      'Each "up to" takes every ground slot there: it is one or the other, not both.',
    );
    expect(card.querySelector('[data-card-no-ground]')).toBeNull();
  });

  it('no economy near Sol: what is not known is named once', () => {
    const card = cardOf('none-near-sol', 'WISE 2056+1459');
    // Reserves are not on record for either economy, nor volcanism for
    // Extraction: each is counted as neither good nor bad.
    expect(said(card.querySelector('[data-card-unknown]'))).toBe(
      'Not known, so not counted: reserves and volcanism.',
    );
    expect(card.querySelectorAll('[data-card-unknown]')).toHaveLength(1);
  });
});
