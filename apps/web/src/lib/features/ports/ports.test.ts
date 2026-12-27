import { expect, it, onTestFinished, vi } from 'vitest';
import type { SeenPort, SystemPorts } from '$lib/api/client';
import told from '../../../../cypress/fixtures/journeys/ports/system-ports.json';
import {
  figuresSeen,
  seenWords,
  beside,
  dayWords,
  economiesWords,
  padWords,
  portOfStep,
  sameMain,
  seenHelp,
  serviceWords,
} from './ports';

// The site's own answer for a real colony; the names of its ports are replaced
// (tests/test_ports_seen.py makes it).
const system = told as SystemPorts;
const named = (name: string): SeenPort =>
  system.ports.find((port) => port.name === name)!;
const inOrbit = named('Test Port 3'); // docked at: the game's own figures
const onlyFiled = named('Test Port 7'); // only in the nightly file
const site = named('Test Port 1'); // a building site

it('writes the economies with the game’s figures, over 100% too', () => {
  expect(economiesWords(inOrbit)).toBe(
    'Extraction 695%, Refinery 365%, Industrial 315%, Military 100%, High Tech 20%, Agriculture 10%',
  );
});

it('says no more of the nightly file’s economies than it does: which is the main one', () => {
  expect(economiesWords(onlyFiled)).toBe(
    'Mainly Industrial. Also Agriculture, Extraction, High Tech, Military, Refinery',
  );
  const economies = onlyFiled.economies.slice(0, 3);
  expect(
    economiesWords({
      economies: [economies[0], { ...economies[1], rank: 2 }, economies[2]],
    }),
  ).toBe('Mainly Industrial, then Agriculture. Also Extraction');
  expect(economiesWords({ economies: economies.slice(1) })).toBe(
    'Agriculture, Extraction',
  );
});

it('words the day, the services, the pads and the people', () => {
  const now = new Date('2026-12-23T12:00:00Z');
  expect(dayWords('2026-12-20T12:00:00Z', now)).toBe('20 December');
  expect(dayWords('2025-12-20T12:00:00Z', now)).toBe('20 December 2025');
  expect(dayWords(null)).toBe('');
  expect(serviceWords(named('Test Port 4'))).toBe(
    'Outfitting, System Colonisation',
  );
  expect(serviceWords(named('Test Port 6'))).toBeNull();
  expect(serviceWords({ services: [] })).toMatch(/^None of the five/);
  expect(padWords(inOrbit)).toBe('Pads: 5 large, 11 medium, 8 small');
  expect(padWords(onlyFiled)).toBe('Largest pad: large');
  expect(padWords(site)).toBeNull();
});

it('says what "seen" stands for, and when the port was last reported if later', () => {
  expect(seenHelp(inOrbit)).toBe(
    "The day a player's docking first showed these figures.",
  );
  expect(
    seenHelp({ ...inOrbit, last_seen_at: '2026-12-20T12:00:00Z' }),
  ).toContain('last reported on 20 December');
  expect(seenHelp(onlyFiled)).toContain('gives us no percentages');
});

it('finds the port by its site’s number where it kept it, else by its name', () => {
  const step = { name: '' };
  const real = (market_id: number, site_name: string | null = null) => ({
    market_id,
    site_name,
  });
  // On a surface the finished port has its site's number.
  expect(
    portOfStep(step, real(Number(onlyFiled.market_id)), system.ports),
  ).toBe(onlyFiled);
  // In orbit it has another, and the same name.
  expect(portOfStep(step, real(3999999999, 'Test Port 3'), system.ports)).toBe(
    inOrbit,
  );
  // Never linked: by the name the step has, however it is typed.
  expect(portOfStep({ name: '  test  PORT 3 ' }, null, system.ports)).toBe(
    inOrbit,
  );
});

it('finds no port rather than a wrong one', () => {
  const ports = system.ports;
  expect(portOfStep({ name: '' }, null, ports)).toBeNull();
  expect(portOfStep({ name: 'Another' }, null, ports)).toBeNull();
  // The building site itself is not what it became.
  expect(
    portOfStep(
      { name: site.name },
      { market_id: Number(site.market_id), site_name: site.name },
      ports,
    ),
  ).toBeNull();
  // Two of one name: nobody can say which.
  const twin = { ...onlyFiled, name: inOrbit.name };
  expect(portOfStep({ name: inOrbit.name }, null, [...ports, twin])).toBeNull();
});

it('sets each economy beside the plan’s, with how far apart they are', () => {
  const rows = beside(inOrbit, [
    { name: 'Extraction', strength: 6.95 },
    { name: 'Refinery', strength: 3.7 },
    { name: 'Tourism', strength: 0.05 },
    { name: 'Colony', strength: 0 },
  ])!;
  expect(rows.map((row) => [row.name, row.game, row.plan, row.more])).toEqual([
    ['Extraction', 6.95, 6.95, 0],
    ['Refinery', 3.65, 3.7, -5],
    ['Industrial', 3.15, null, 315],
    ['Military', 1, null, 100],
    ['HighTech', 0.2, null, 20],
    ['Agriculture', 0.1, null, 10],
    ['Tourism', null, 0.05, -5],
  ]);
  // Without the game's figures there is nothing to set beside.
  expect(beside(onlyFiled, [{ name: 'Industrial', strength: 1 }])).toBeNull();
  expect(beside({ economies: [] }, [])).toBeNull();
});

it('without figures compares only the main economy', () => {
  const plan = [
    { name: 'Agriculture', strength: 1.4 },
    { name: 'Industrial', strength: 1.4 },
    { name: 'HighTech', strength: 0.2 },
  ];
  // Level with another in the plan: the game may put either first.
  expect(sameMain(onlyFiled, plan)).toBe(true);
  expect(sameMain(onlyFiled, plan.slice(0, 1))).toBe(false);
  expect(sameMain(onlyFiled, [])).toBeNull();
  expect(
    sameMain({ economies: onlyFiled.economies.slice(1) }, plan),
  ).toBeNull();
});

it('says yesterday where somebody docked yesterday and nothing had changed', () => {
  const now = new Date(2026, 11, 23, 9);
  const at = (day: number, hour = 12) =>
    new Date(2026, 11, day, hour).toISOString();
  expect(seenWords(at(23, 1), now)).toBe('today');
  expect(seenWords(at(22, 23), now)).toBe('yesterday');
  expect(seenWords(at(21), now)).toBe('21 December');
  expect(seenWords(null, now)).toBe('');
  const port = {
    economies_from: 'docking' as const,
    economies_at: at(10),
    last_seen_at: at(22),
    docked_at: at(22),
  };
  expect(figuresSeen(port)).toBe(at(22));
  // A day of another year is said with its year, and this goes by the clock.
  vi.useFakeTimers({ toFake: ['Date'], now });
  onTestFinished(() => void vi.useRealTimers());
  expect(seenHelp(port)).toBe(
    'The day a player last docked there. The figures have been these since 10 December.',
  );
  // The nightly file's economies are not vouched for by a docking.
  expect(figuresSeen({ ...port, economies_from: 'nightly' })).toBe(at(10));
  // Before the table is there.
  expect(figuresSeen({ ...port, docked_at: null })).toBe(at(10));
});
