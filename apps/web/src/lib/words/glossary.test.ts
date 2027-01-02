import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import life from '../../../../api/src/edfinder_api/exobiology/rules.json';
import { CLAIM_REACH_LY } from '$lib/features/claims/can-claim';
import { LIKELY_FROM, MAYBE_FROM } from '$lib/features/exobiology/exobiology';
import { LONG_FLIGHT_LS } from '$lib/features/haul/haul';
import {
  ATTACKED_AT_LEAST,
  ATTACKED_FROM,
  QUIET_BELOW,
  REACH_LY,
} from '$lib/features/mining/rates';
import { HOW_SURE } from '$lib/features/plan/population';
import { SHIPYARD_FROM } from '$lib/features/plan/stats-presentation';
import { STRONGER } from '$lib/features/plan/stronger-here';
import { figure } from './figures';
import {
  GLOSSARY,
  WORD_PAGES,
  wordGroups,
  wordPageOf,
  type GlossaryEntry,
  type WordId,
} from './glossary';

const entries = Object.entries(GLOSSARY) as [WordId, GlossaryEntry][];
const says = (id: WordId) => GLOSSARY[id].says;
const rulebook = JSON.parse(
  readFileSync(
    resolve(process.cwd(), '../api/src/edfinder_api/cpe/data/rulebook.json'),
    'utf8',
  ),
) as { rules: { id: string; value: Record<string, unknown> }[] };
const rule = (id: string) => rulebook.rules.find((one) => one.id === id)!.value;
const percent = (share: number) => `${Math.round(share * 100)}%`;

describe('the glossary', () => {
  it('says each word once, in 40 words at most', () => {
    for (const [id, { word, says }] of entries) {
      expect(says.split(/\s+/u).length, id).toBeLessThanOrEqual(40);
      expect(says, id).toMatch(/^[“\p{Lu}].*\.$/u);
      expect(word.trim(), id).not.toBe('');
    }
    const words = entries.map(([, { word }]) => word.toLowerCase());
    expect(words).toHaveLength(new Set(words).size);
    const meanings = entries.map(([, { says }]) => says);
    expect(meanings).toHaveLength(new Set(meanings).size);
  });

  it('has the figures that the site itself goes by', () => {
    const links = rule('RB-0015').strong_by_tier as Record<string, number>;
    expect(says('strong-link')).toContain(
      `Tier 1 adds ${percent(links['1'])}, Tier 2 adds ${percent(links['2'])}`,
    );
    expect(says('weak-link')).toContain(
      `by ${percent(rule('RB-0016').weak as number)} each`,
    );
    expect(says('tech-level')).toContain(`about ${SHIPYARD_FROM}`);
    // What a sign on a body in Plan is good for.
    type Boosts = {
      economies: Record<string, { boosts: { condition: string }[] }>;
    };
    const { economies } = rule('RB-0018') as Boosts;
    for (const [what, condition] of [
      ['volcanism', 'on_or_orbiting_body_with_volcanism'],
      ['geologicals', 'on_or_orbiting_body_with_geologicals'],
      ['organics', 'on_or_orbiting_body_with_organics'],
      ['terraformable', 'on_or_orbiting_terraformable_body'],
    ] as const)
      expect(
        STRONGER[what]
          .replace(/ (is|are) stronger here\.$/u, '')
          .split(/, | and /u),
      ).toEqual(
        Object.entries(economies)
          .filter(([, { boosts }]) =>
            boosts.some((one) => one.condition === condition),
          )
          .map(([name]) => (name === 'HighTech' ? 'High Tech' : name))
          .toSorted(),
      );
    const ports = rule('RB-0003') as Record<
      'T2' | 'T3',
      { first_five: number[] }
    >;
    for (const [id, tier] of [
      ['t2', 'T2'],
      ['t3', 'T3'],
    ] as const) {
      const [first, second, third] = ports[tier].first_five;
      expect(says(id)).toContain(`${first} or more`);
      // "The first two have the lowest price."
      expect([second, third > second]).toEqual([first, true]);
    }
    expect(says('claims-in-a-row')).toContain(`reaches ${CLAIM_REACH_LY} ly`);
    expect(says('people-when-full')).toContain(
      `At ${HOW_SURE.withinTen} of ${HOW_SURE.colonies} real colonies this was within 10%`,
    );

    expect([LIKELY_FROM, MAYBE_FROM]).toEqual([8, 4]);
    expect(says('not-walked-on')).toContain('eight or more');
    expect(says('not-walked-on')).toContain('Maybe: four to seven.');

    expect(says('stronghold')).toContain(`within ${REACH_LY.Stronghold} ly`);
    expect(says('fortified')).toContain(`within ${REACH_LY.Fortified} ly`);
    expect(Object.keys(REACH_LY)).not.toContain('Exploited');
    expect([ATTACKED_FROM, QUIET_BELOW]).toEqual([0.5, 0.1]);
    expect(says('hard-pressed')).toContain(
      `From half and ${figure(ATTACKED_AT_LEAST)} points: hard pressed. Below a tenth: well ahead.`,
    );

    expect(life.bonus.multiplier).toBe(5);
    // The dearest there is, as an example that a member will meet.
    const dearest = Math.max(...life.species.map((one) => one.value_cr)) / 1e6;
    expect(says('first-time-bonus')).toContain(
      `five times as much, such as ${Math.round(dearest * 5)} M in place of ${Math.round(dearest)} M`,
    );
    expect(says('walked-on')).toContain(
      `about 1 time in ${Math.round(1 / life.bonus.if_walked)}`,
    );
    expect(life.time.far.from_ls).toBe(LONG_FLIGHT_LS);
    expect(says('ls')).toContain(
      `Over ${figure(LONG_FLIGHT_LS)} is a long flight, about ${life.time.far.minutes} minutes more`,
    );
    const plugin = readFileSync(
      resolve(process.cwd(), '../edmc-plugin/EDFinder/edfinder_life.py'),
      'utf8',
    );
    const heavy = Number(/^HEAVY_G = ([\d.]+)$/mu.exec(plugin)![1]);
    expect(says('g')).toContain(`From ${heavy} g ED-Finder calls`);
  });

  it('knows which part of the site an address is', () => {
    for (const [path, part] of [
      ['/', null],
      ['/find', 'find'],
      ['/system', 'find'],
      ['/system/factions', 'factions'],
      ['/build', 'plan'],
      ['/build/plan', 'plan'],
      ['/build/haul', 'haul'],
      ['/exobiology', 'exobiology'],
      ['/mining', 'mining'],
      ['/account', null],
      ['/builder', null],
    ] as const)
      expect(wordPageOf(path), path).toBe(part);
  });

  it('lists every word once, those of the page first', () => {
    for (const here of [null, ...Object.keys(WORD_PAGES)] as Parameters<
      typeof wordGroups
    >[0][]) {
      const groups = wordGroups(here);
      const listed = groups.flatMap(({ entries }) => entries);
      expect(listed, String(here)).toHaveLength(entries.length);
      expect(new Set(listed).size, String(here)).toBe(entries.length);
      if (here === null) {
        expect(groups[0].id).toBe('everywhere');
        continue;
      }
      expect(groups[0].id).toBe('here');
      expect(groups[0].entries.every(({ on }) => on.includes(here))).toBe(true);
      expect(groups.map(({ id }) => id)).not.toContain(here);
    }
  });
});
