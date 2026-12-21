import { describe, expect, it } from 'vitest';
import type { PlanEvaluationV1 } from '$lib/api';
import real from './__fixtures__/plan-stats-real.json';
import {
  STAT_ROWS,
  signedStat,
  statBarPercent,
  statDirection,
  statScale,
} from './stats-presentation';

// Plan's own check of a real system's plan (the fixture says how it was asked).
const stats: NonNullable<PlanEvaluationV1['stats']> = real.evaluation.stats;

describe('how a system stat is written', () => {
  it('signs each figure, with a true minus sign, and writes 0 plainly', () => {
    expect(signedStat(14)).toBe('+14');
    expect(signedStat(-29)).toBe('\u221229');
    expect(signedStat(0)).toBe('0');
    expect(signedStat(-0)).toBe('0');
  });

  it('gives one decimal place only when a figure is not whole', () => {
    // How a number is written, not a figure of the game's.
    expect(signedStat(2.5)).toBe('+2.5');
    expect(signedStat(-12.25)).toBe('\u221212.3');
    expect(signedStat(12.25)).toBe('+12.3');
    expect(signedStat(3.04)).toBe('+3');
    expect(signedStat(-0.04)).toBe('0');
    expect(statDirection(-0.04)).toBeNull();
  });
});

describe('the bars of the system stats', () => {
  it('has a row for each of the five stats the check sends', () => {
    expect(new Set(STAT_ROWS.map(([key]) => key))).toEqual(
      new Set(Object.keys(stats.now)),
    );
    expect(STAT_ROWS.map(([, label]) => label)).toEqual([
      'Security',
      'Tech level',
      'Wealth',
      'Standard of living',
      'Development level',
    ]);
  });

  it('draws every stat of both views on one scale, the largest figure either way', () => {
    // The largest is the tech level after the plan: 133.
    expect(stats.after_plan.tech_level).toBe(133);
    expect(statScale(stats)).toBe(133);
    expect(statBarPercent(stats.after_plan.tech_level, 133)).toBe(100);
    expect(statBarPercent(stats.now.tech_level, 133)).toBeCloseTo(
      (68 / 133) * 100,
    );
    // A minus figure's bar is as long as a plus one of the same size.
    expect(statBarPercent(stats.after_plan.security, 133)).toBeCloseTo(
      (6 / 133) * 100,
    );
    expect(statDirection(stats.after_plan.security)).toBe('minus');
    expect(statDirection(stats.after_plan.wealth)).toBe('plus');
  });

  it('draws no bar at all where every figure is 0', () => {
    const none = {
      ...stats.now,
      security: 0,
      tech_level: 0,
      wealth: 0,
      standard_of_living: 0,
      development_level: 0,
    };
    expect(statScale({ now: none, after_plan: none })).toBe(0);
    expect(statBarPercent(0, 0)).toBe(0);
  });
});
