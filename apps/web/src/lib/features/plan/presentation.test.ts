import { describe, expect, it } from 'vitest';
import type { PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import realPlan from './__fixtures__/plan-propose-real.json';
import realEvaluation from './__fixtures__/plan-evaluate-real.json';
import {
  earnsWhenFinished,
  needsMorePoints,
  ordinal,
  pointsShort,
  portNumberWords,
  previewReasonLabel,
  restatesStatus,
  stepReasonLabel,
  whenFinishedWords,
} from './presentation';

// A real system's 50-site plan and Plan's own check of it.
const answer = realEvaluation.answer as unknown as PlanEvaluationV1;
const facilities = realPlan.facilities as PlanFacilityV1[];
const step = (id: string) => answer.steps.find((item) => item.site_id === id)!;
const facility = (id: string) =>
  facilities.find((item) => item.id === step(id).facility_id);

describe('facility preview reason labels', () => {
  it.each([
    ['INSUFFICIENT_T2', 'Needs more Tier 2 points.'],
    ['INSUFFICIENT_T3', 'Needs more Tier 3 points.'],
    [
      'PREREQUISITE_MISSING',
      'A required facility must be completed earlier in the build order.',
    ],
    ['NOT_PLACED', 'Choose a body or belt for this build.'],
    ['SLOTS_UNKNOWN', 'Enter the available slot count for this location.'],
    ['NO_FREE_SLOT', 'No slot of the required kind is free at this location.'],
    ['NOT_LANDABLE', 'This surface facility needs a landable body.'],
    ['LANDABLE_UNKNOWN', 'It is not yet known whether this body is landable.'],
    [
      'NOT_RINGED',
      'This facility needs a location with rings or an asteroid belt.',
    ],
    ['RINGED_UNKNOWN', 'It is not yet known whether this location has rings.'],
    [
      'BELT_ASTEROID_BASE_ONLY',
      "A star's asteroid belt only takes an asteroid base.",
    ],
  ])('explains %s using the existing plan wording', (reason, label) => {
    expect(previewReasonLabel(reason)).toBe(label);
  });

  it.each(['FUTURE_REASON', 'A supplied explanation.', 'toString', ''])(
    'preserves unknown reason %j verbatim',
    (reason) => {
      expect(previewReasonLabel(reason)).toBe(reason);
    },
  );
});

describe('a shortfall of points, said one way', () => {
  it('says how many more points of a tier a step needs', () => {
    expect(needsMorePoints(1, 2)).toBe('Needs 1 more Tier 2 point');
    expect(needsMorePoints(12, 3)).toBe('Needs 12 more Tier 3 points');
  });

  it('works out how many a blocked step is short, from the check', () => {
    // site-26, a Space Bar: costs 1 Tier 2 point, with none left.
    expect(pointsShort(step('site-26'), 2)).toBe(1);
    expect(pointsShort(step('site-26'), 3)).toBeNull();
    // site-48, a Dodecahedron at 18 Tier 3 points, with 6 to spend.
    expect(pointsShort(step('site-48'), 3)).toBe(12);
    // A step that is not blocked is short of nothing.
    expect(pointsShort(step('site-17'), 2)).toBeNull();
  });

  it('says a step’s reason with the number where it is points, as Build order does', () => {
    expect(stepReasonLabel(step('site-26'), 'INSUFFICIENT_T2')).toBe(
      'Needs 1 more Tier 2 point.',
    );
    expect(stepReasonLabel(step('site-48'), 'INSUFFICIENT_T3')).toBe(
      'Needs 12 more Tier 3 points.',
    );
    expect(stepReasonLabel(step('site-26'), 'NOT_PLACED')).toBe(
      'Choose a body or belt for this build.',
    );
  });
});

describe('what a step being built will earn', () => {
  it('is the catalogue’s reward, for a step being built only', () => {
    // site-13, a Security Station being built: the check gives it 0 now.
    expect(step('site-13')).toMatchObject({ reward_t2: 0, reward_t3: 0 });
    expect(earnsWhenFinished(step('site-13'), facility('site-13'))).toEqual({
      t2: 0,
      t3: 1,
    });
    // site-15, a Scientific outpost being built.
    expect(earnsWhenFinished(step('site-15'), facility('site-15'))).toEqual({
      t2: 1,
      t3: 0,
    });
    // Finished and planned steps have it in their own figures already.
    for (const id of ['site-04', 'site-17'])
      expect(earnsWhenFinished(step(id), facility(id))).toBeNull();
    expect(earnsWhenFinished(step('site-13'), undefined)).toBeNull();
  });

  it('is said with a plus, its tier and "when finished"', () => {
    expect(whenFinishedWords({ t2: 0, t3: 1 })).toBe('+1 T3 when finished');
    expect(whenFinishedWords({ t2: 1, t3: 2 })).toBe(
      '+1 T2 · +2 T3 when finished',
    );
  });
});

describe('other shared words', () => {
  it('drops "Counted" and "Ignored" where the status already says them', () => {
    expect(restatesStatus('complete', 'COUNTED')).toBe(true);
    expect(restatesStatus('building', 'COUNTED')).toBe(true);
    expect(restatesStatus('demolished', 'IGNORED')).toBe(true);
    expect(restatesStatus('planned', 'BLOCKED')).toBe(false);
  });

  it('says a port’s number for pricing as a place', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '23rd',
    ]);
    expect(portNumberWords(1)).toBe('Port number for pricing: 1st');
  });
});
