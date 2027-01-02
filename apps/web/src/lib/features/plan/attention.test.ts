import { describe, expect, it } from 'vitest';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import realPlan from './__fixtures__/plan-propose-real.json';
import realCheck from './__fixtures__/plan-stats-real.json';
import changedPlans from './__fixtures__/plan-attention-real.json';
import {
  apartFromPoints,
  ATTENTION_REASONS,
  attentionCount,
  attentionItems,
  attentionLine,
  waitingWords,
  type AttentionItem,
} from './attention';
import { toPlanRequest, type PlannerModel, type PlannerSite } from './model';
import { reasonLabels } from './presentation';

// A real system's plan (20 sites complete, 5 being built, 24 planned and 1
// demolished) and Plan's own check of it, and two changed copies of it with
// the check's answers to them; each fixture says how it was made.
const bodies = realPlan.bodies as PlanBodiesV1;
const facilities = realPlan.facilities as PlanFacilityV1[];
const systemName = realPlan.system_name;
type Changed = keyof Omit<typeof changedPlans, 'source'>;

function check(answer: object): PlanEvaluationV1 {
  return {
    ...structuredClone(
      answer as Omit<PlanEvaluationV1, 'economies' | 'explanations' | 'cargo'>,
    ),
    // Left out of the fixtures: the Summary does not read them.
    economies: { now: [], after_plan: [], notes: [] },
    explanations: {},
    cargo: null,
  };
}
function realModel(): PlannerModel {
  return structuredClone({
    system_id64: bodies.system_id64,
    sites: realPlan.sites as PlannerSite[],
    slots: realPlan.slots,
  });
}
function changedModel(name: Changed): PlannerModel {
  return structuredClone({
    system_id64: bodies.system_id64,
    sites: changedPlans[name].sites as PlannerSite[],
    slots: changedPlans[name].slots,
  });
}
function items(
  model: PlannerModel,
  evaluation: PlanEvaluationV1 | null,
  view: 'now' | 'after_plan' = 'after_plan',
  catalogue = facilities,
): AttentionItem[] {
  return attentionItems({
    model,
    bodies,
    facilities: catalogue,
    evaluation,
    view,
    systemName,
  });
}
/** Each line as read: its words, then its steps by number or bodies by name. */
function lines(list: AttentionItem[]) {
  return list.map((item) => [
    item.message,
    item.pills.map((pill) =>
      pill.kind === 'site'
        ? `${pill.step} ${pill.name}${pill.short === undefined ? '' : ` (${pill.short} short)`}`
        : pill.name,
    ),
  ]);
}

describe('the changed real plans', () => {
  it.each(['broken', 'unplaced'] as const)(
    'were checked with the request the page sends for them (%s)',
    (name) => {
      expect(toPlanRequest(changedModel(name), bodies)).toEqual(
        changedPlans[name].request,
      );
    },
  );
});

describe('what needs attention', () => {
  it('lists every step blocked by points, each with how many it is short', () => {
    expect(lines(items(realModel(), check(realCheck.evaluation)))).toEqual([
      [
        'Needs more Tier 2 points:',
        [
          '26 Space bar (1 short)',
          '28 Large tourism settlement (1 short)',
          '30 Large tourism settlement (1 short)',
          '32 Large tourism settlement (1 short)',
        ],
      ],
      [
        'Needs more Tier 3 points:',
        ['48 Dodecahedron (12 short)', '50 Dodecahedron (12 short)'],
      ],
    ]);
  });

  it('says first how many points the view shown is short of', () => {
    const evaluation = check(realCheck.evaluation);
    // Now: 1 Tier 2 point and -12 Tier 3; after the plan: 5 and 6.
    expect(lines(items(realModel(), evaluation, 'now'))[0]).toEqual([
      '12 Tier 3 points short. Finish 12 more Tier 2 builds to earn them; a large settlement counts as 2.',
      [],
    ]);
    expect(
      items(realModel(), evaluation, 'after_plan').map((item) => item.key),
    ).not.toContain('short-t3');
    const broken = check(changedPlans.broken.evaluation);
    expect(lines(items(changedModel('broken'), broken))[0]).toEqual([
      'The whole plan is 3 Tier 3 points short. Add 3 more Tier 2 builds to earn them; a large settlement counts as 2.',
      [],
    ]);
  });

  it('says for each tier how to get the points, also where none is below zero', () => {
    const now = items(realModel(), check(realCheck.evaluation), 'now');
    // Four of the six wait for what Tier 1 builds bring: Tier 2 builds would not
    // help them.
    const waits = [
      '4 for Tier 2 points: finish more Tier 1 builds',
      '2 for Tier 3 points: finish more Tier 2 builds',
    ];
    expect(apartFromPoints(now)).toMatchObject({ waiting: 6, how: waits });
    expect(now.map(({ key }) => key)).toContain('short-t3');
    const none = now.filter(({ key }) => !key.startsWith('short-'));
    expect(apartFromPoints(none)).toMatchObject({ waiting: 6, how: waits });
    // Short of points, and no build waits for them.
    const short = now.filter(({ key }) => key === 'short-t3');
    expect(apartFromPoints(short)).toEqual({
      waiting: 0,
      how: [short[0].message],
      rest: [],
    });
  });

  it('writes one point as one point', () => {
    // How a number is written, not a figure of the game's.
    const evaluation = check(realCheck.evaluation);
    evaluation.after_plan = { t2: -1, t3: -2 };
    expect(lines(items(realModel(), evaluation)).slice(0, 2)).toEqual([
      [
        'The whole plan is 1 Tier 2 point short. Add 1 more Tier 1 build to earn it.',
        [],
      ],
      [
        'The whole plan is 2 Tier 3 points short. Add 2 more Tier 2 builds to earn them; a large settlement counts as 2.',
        [],
      ],
    ]);
  });

  it('groups every problem of a plan by what is wrong, most serious first', () => {
    const list = items(
      changedModel('broken'),
      check(changedPlans.broken.evaluation),
    );
    expect(lines(list)).toEqual([
      [
        'The whole plan is 3 Tier 3 points short. Add 3 more Tier 2 builds to earn them; a large settlement counts as 2.',
        [],
      ],
      ['Needs more Tier 2 points:', ['47 Asteroid base (3 short)']],
      [
        'Needs more Tier 3 points:',
        ['48 Dodecahedron (21 short)', '50 Dodecahedron (21 short)'],
      ],
      [
        'Missing a prerequisite (needs a Satellite):',
        [
          '17 Large tourism settlement',
          '19 Large tourism settlement',
          '28 Large tourism settlement',
          '30 Large tourism settlement',
          '32 Large tourism settlement',
          '34 Large tourism settlement',
        ],
      ],
      [
        'Missing a prerequisite (needs one of Medium agriculture settlement, Small agriculture settlement or Large agriculture settlement):',
        // The catalogue has more than one "Civilian": the picker's name.
        ['39 Civilian hub'],
      ],
      ['No free slot on its body:', ['36 Space farm']],
      [
        'On a body that cannot be landed on:',
        ['43 Large bio research settlement'],
      ],
      ['Needs a body with rings, or a belt:', ['47 Asteroid base']],
      [
        'On a belt, which takes only an asteroid base:',
        ['45 Commercial outpost'],
      ],
      ['1 body has more orbital builds than orbital slots:', ['14 b']],
      ['1 body has more surface builds than surface slots:', ['10 a']],
      ['More than five sites are under construction.', []],
      ['Not placed on a body:', ['44 Commercial outpost']],
      [
        'Not known whether its body can be landed on:',
        ['40 Large bio research settlement'],
      ],
      // Step 40 is on the main star's surface, but a star has no surface
      // slots to be unknown: only world 12 is listed (the check says what is
      // wrong with step 40).
      ['1 body still needs a slot count:', ['12']],
    ]);
    // The plan's own check keeps its rules.
    expect(
      list.find((item) => item.key === 'check-MORE_THAN_FIVE_BUILDING'),
    ).toMatchObject({ rule_ids: ['RB-0007'] });
  });

  it('lists a missing slot count once, by its body, with the steps that wait for it', () => {
    const evaluation = check(changedPlans.broken.evaluation);
    const waiting = (list: AttentionItem[]) =>
      list
        .filter((item) => /slot count/u.test(item.message))
        .map((item) =>
          item.pills.map((pill) =>
            pill.kind === 'body' ? [pill.name, waitingWords(pill)] : pill.name,
          ),
        );
    const model = changedModel('broken');
    expect(waiting(items(model, evaluation))).toEqual([
      [['12', 'waiting: 37 Space farm, 38 Space farm']],
    ]);
    // The check has no count for steps 40 and 43 either, but theirs is not one
    // to give: the lines about where they stand name them.
    const named = (key: string) =>
      items(model, evaluation)
        .find((item) => item.key === key)
        ?.pills.map((pill) => pill.kind === 'site' && pill.step);
    expect(named('info-LANDABLE_UNKNOWN')).toContain(40);
    expect(named('blocked-NOT_LANDABLE')).toContain(43);
    expect(named('info-SLOTS_UNKNOWN')).toBeUndefined();
    // Before the check is in, the gap shows already; nobody waits yet.
    expect(waiting(items(model, null))).toEqual([[['12', '']]]);
    // A build moved off it since the check waits for it no longer.
    const moved = structuredClone(model);
    moved.sites[36].body_ref = moved.sites[0].body_ref;
    expect(waiting(items(moved, evaluation))).toEqual([
      [['12', 'waiting: 38 Space farm']],
    ]);
  });

  it('asks no slot count for the first port, whose place the game chose', () => {
    const asked = (model: PlannerModel) =>
      items(model, null)
        .filter((item) => item.key === 'unknown-slots')
        .flatMap((item) => item.pills.map((pill) => pill.name));
    // The real plan, with the count of the first port's body not typed in.
    const model = realModel();
    const port = model.sites[0];
    expect([port.slot_kind, port.status]).toEqual(['orbital', 'complete']);
    const body = port.body_ref!;
    (model.slots as Record<string, object>)[body] = {
      ...model.slots[body as keyof typeof model.slots],
      orbital_slots: null,
    };
    const known = asked(realModel());
    // Another build is planned in orbit there (step 49): that one needs it.
    expect(model.sites[48]).toMatchObject({
      body_ref: body,
      slot_kind: 'orbital',
    });
    expect(asked(model)).toHaveLength(known.length + 1);
    // The port alone at its body: a slot is there, and nothing is asked.
    model.sites.splice(48, 1);
    expect(asked(model)).toEqual(known);
    // Any other build alone at a body with no count still needs it: step 49,
    // with the port put at another body.
    const other = realModel();
    (other.slots as Record<string, object>)[body] = {
      ...other.slots[body as keyof typeof other.slots],
      orbital_slots: null,
    };
    other.sites[0].body_ref = other.sites[5].body_ref;
    expect(asked(other)).toHaveLength(known.length + 1);
  });

  it('says how many once, in the one line a card has for it', () => {
    const lines = items(
      changedModel('broken'),
      check(changedPlans.broken.evaluation),
    ).map(attentionLine);
    expect(lines).toContain(
      'Not known whether its body can be landed on: 1 build',
    );
    // The sentence starts with the number: it is not given again at its end.
    expect(lines).toContain('1 body still needs a slot count');
  });

  it('gives each step and body the id that opens it', () => {
    const list = items(
      changedModel('broken'),
      check(changedPlans.broken.evaluation),
    );
    const pills = (key: string) => list.find((item) => item.key === key)?.pills;
    expect(pills('blocked-NO_FREE_SLOT')).toEqual([
      { kind: 'site', site_id: 'site-36', step: 36, name: 'Space farm' },
    ]);
    expect(pills('too-many-orbital')).toEqual([
      {
        kind: 'body',
        body_ref: '2485992071094806041',
        name: '14 b',
        title: `${systemName} 14 b`,
      },
    ]);
    expect(
      pills('unknown-slots')?.map(
        (pill) => pill.kind === 'body' && pill.body_ref,
      ),
    ).toEqual(['1837473724753454617']);
  });

  it('lists a step blocked two ways under both', () => {
    const list = items(
      changedModel('unplaced'),
      check(changedPlans.unplaced.evaluation),
    );
    const steps = (key: string) =>
      list
        .find((item) => item.key === key)
        ?.pills.map((pill) => pill.kind === 'site' && pill.step);
    expect(steps('blocked-INSUFFICIENT_T2')).toEqual([26, 28, 30, 32]);
    expect(steps('blocked-INSUFFICIENT_T3')).toEqual([48, 50]);
    // Every planned step, the blocked ones too, in build order.
    expect(steps('info-NOT_PLACED')).toEqual([
      17, 19, 24, 26, 28, 30, 32, 33, 34, 36, 37, 38, 39, 40, 41, 42, 43, 44,
      45, 46, 47, 48, 49, 50,
    ]);
  });

  it('greys only what the check said while a newer check is awaited', () => {
    const list = items(
      changedModel('broken'),
      check(changedPlans.broken.evaluation),
    );
    expect(
      list.filter((item) => !item.from_check).map((item) => item.key),
    ).toEqual(['too-many-orbital', 'too-many-surface', 'unknown-slots']);
  });

  it('leaves out a step no longer in the plan, and numbers the rest as they are now', () => {
    const model = realModel();
    model.sites.splice(25, 1); // step 26, a Space bar blocked by points
    expect(lines(items(model, check(realCheck.evaluation)))[0]).toEqual([
      'Needs more Tier 2 points:',
      [
        '27 Large tourism settlement (1 short)',
        '29 Large tourism settlement (1 short)',
        '31 Large tourism settlement (1 short)',
      ],
    ]);
  });

  it('still counts slots before the plan has been checked', () => {
    expect(items(realModel(), null)).toEqual([]);
    expect(lines(items(changedModel('broken'), null))).toEqual([
      ['1 body has more orbital builds than orbital slots:', ['14 b']],
      ['1 body has more surface builds than surface slots:', ['10 a']],
      ['1 body still needs a slot count:', ['12']],
    ]);
  });

  it('has a sentence for every reason the check gives', () => {
    expect([...ATTENTION_REASONS.keys()].sort()).toEqual(
      Object.keys(reasonLabels).sort(),
    );
  });
});

describe('a plan the check could not read', () => {
  it('lists first what stops it, each thing once, with the steps it is about', () => {
    const issue = (site_id: string | null, code: string, message: string) => ({
      site_id,
      code,
      message,
    });
    const list = attentionItems({
      model: realModel(),
      bodies,
      facilities,
      // The check's answer from before the change that broke it.
      evaluation: check(realCheck.evaluation),
      // Three of its own sentences (cpe/plan.py), and a step long gone.
      issues: [
        issue(
          'site-02',
          'UNKNOWN_BODY',
          'Site body reference must name a body in this plan.',
        ),
        issue(
          'site-02',
          'UNKNOWN_FACILITY',
          'Facility id must be in the planner catalogue.',
        ),
        issue(
          'site-26',
          'UNKNOWN_FACILITY',
          'Facility id must be in the planner catalogue.',
        ),
        issue(
          'no-longer-in-the-plan',
          'UNKNOWN_FACILITY',
          'Facility id must be in the planner catalogue.',
        ),
        issue(null, 'TOO_MANY_SITES', 'A plan may contain at most 300 sites.'),
      ],
      view: 'after_plan',
      systemName,
    });
    expect(lines(list).slice(0, 2)).toEqual([
      [
        'This stops the check. Site body reference must name a body in this plan:',
        [expect.stringMatching(/^2 /u)],
      ],
      [
        'This stops the check. Facility id must be in the planner catalogue:',
        [expect.stringMatching(/^2 /u), '26 Space bar'],
      ],
    ]);
    // It is of the plan as it is now, so it is not greyed with the figures.
    expect(list.slice(0, 2).every((item) => !item.from_check)).toBe(true);
    // The rest of the list stands after them, as it was.
    expect(list.slice(2)).toEqual(
      items(realModel(), check(realCheck.evaluation)),
    );
  });
});

describe('which prerequisite is missing', () => {
  it('does not count a demolished build', () => {
    // Step 18, the plan's only Satellite, was demolished: the Tourism
    // settlements that need one are blocked, and the line names it.
    const broken = changedModel('broken');
    expect(
      broken.sites
        .filter((site) => site.facility_id === 'orbital_installation_satellite')
        .map((site) => site.status),
    ).toEqual(['demolished']);
    expect(
      items(broken, check(changedPlans.broken.evaluation)).find(
        (item) =>
          item.key ===
          'blocked-PREREQUISITE_MISSING-orbital_installation_satellite',
      )?.message,
    ).toBe('Missing a prerequisite (needs a Satellite):');
  });

  it('says only that one is missing when the catalogue does not know the step', () => {
    const catalogue = facilities.filter(
      (facility) => facility.id !== 'surface_hub_civilian',
    );
    const list = items(
      changedModel('broken'),
      check(changedPlans.broken.evaluation),
      'after_plan',
      catalogue,
    );
    expect(
      lines(list).filter(([message]) =>
        String(message).startsWith('Missing a prerequisite'),
      ),
    ).toEqual([
      [
        'Missing a prerequisite (needs a Satellite):',
        expect.arrayContaining(['17 Large tourism settlement']),
      ],
      ['Missing a prerequisite:', ['39 surface_hub_civilian']],
    ]);
  });
});

describe('bodies with more builds than slots', () => {
  it('leaves out demolished builds, as the slot editor does', () => {
    // World 5 has 2 orbital slots and 3 orbital builds, one of them (step
    // 7) demolished.
    const model = realModel();
    const world5 = '396321843994895897';
    expect(
      model.sites.filter(
        (site) => site.body_ref === world5 && site.slot_kind === 'orbital',
      ),
    ).toHaveLength(3);
    expect(model.slots[world5].orbital_slots).toBe(2);
    expect(items(model, null)).toEqual([]);
    model.sites[6].status = 'planned';
    expect(lines(items(model, null))).toEqual([
      ['1 body has more orbital builds than orbital slots:', ['5']],
    ]);
  });

  it('counts every build, whatever its step came to', () => {
    // World 10 a: 2 surface slots and 3 surface builds; the check found a
    // slot for each that it did not block (step 32 is blocked).
    const broken = changedModel('broken');
    const tenA = '1116897784374175257';
    expect(
      broken.sites
        .map((site, index) => [index + 1, site] as const)
        .filter(
          ([, site]) => site.body_ref === tenA && site.slot_kind === 'surface',
        )
        .map(([step]) => step),
    ).toEqual([32, 34, 41]);
    const evaluation = check(changedPlans.broken.evaluation);
    expect(
      evaluation.steps
        .filter((step) => step.reasons.includes('NO_FREE_SLOT'))
        .map((step) => step.site_id),
    ).toEqual(['site-36']);
    expect(
      items(broken, evaluation).find((item) => item.key === 'too-many-surface')
        ?.pills,
    ).toMatchObject([{ body_ref: tenA }]);
  });

  it('counts a belt once, whichever of its names a build uses', () => {
    // The B Belt has one orbital slot and one build (step 45).
    const model = changedModel('broken');
    const overfull = () =>
      items(model, null)
        .find((item) => item.key === 'too-many-orbital')
        ?.pills.map((pill) => pill.name);
    expect(overfull()).toEqual(['14 b']);
    model.sites[45].body_ref = 'belt:2390557064870649594'; // step 46
    // In the order of System layout.
    expect(overfull()).toEqual(['14 b', 'B Belt']);
  });

  it('leaves out surface counts that cannot be entered', () => {
    // Step 43 was moved to world 10 d, which cannot be landed on: the
    // check says so, and no surface count is asked for there.
    const list = items(
      changedModel('broken'),
      check(changedPlans.broken.evaluation),
    );
    const bodiesListed = list
      .filter((item) => !item.from_check)
      .flatMap((item) => item.pills)
      .map((pill) => pill.kind === 'body' && pill.body_ref);
    expect(bodiesListed).not.toContain('1224984175431067161');
  });
});

describe('how much needs attention', () => {
  it('counts the six blocked steps of the real plan as six, as they are listed', () => {
    const evaluation = check(realCheck.evaluation);
    const list = items(realModel(), evaluation);
    // Two lines (Tier 2 short, Tier 3 short) holding six steps: six, the same
    // as the check's own count of blocked steps beside it, not two.
    expect(list).toHaveLength(2);
    expect(evaluation.summary.BLOCKED).toBe(6);
    expect(attentionCount(list)).toBe(6);
    // Now, the system is also 12 Tier 3 points short: one more, for that line.
    expect(attentionCount(items(realModel(), evaluation, 'now'))).toBe(7);
  });

  it('counts a step listed under two lines once', () => {
    const evaluation = check(changedPlans.unplaced.evaluation);
    const list = items(changedModel('unplaced'), evaluation);
    // Six of the 24 steps not placed are also short of points, so the lines
    // hold 30 buttons; the plan has 24 steps that need attention, which the
    // check counts as 6 blocked and 18 waiting for information.
    expect(list.reduce((sum, item) => sum + item.pills.length, 0)).toBe(30);
    expect(evaluation.summary.BLOCKED + evaluation.summary.NEEDS_INFO).toBe(24);
    expect(attentionCount(list)).toBe(24);
  });

  it('counts each step, each body and each line about the whole plan', () => {
    const evaluation = check(changedPlans.broken.evaluation);
    const list = items(changedModel('broken'), evaluation);
    // 13 blocked steps and 4 waiting for information, two of them (37 and 38)
    // named by the body whose slot count they wait for; three bodies (14 b
    // and 10 a overfull, 12 with no slot count); and two lines about the
    // whole plan (3 Tier 3 points short, more than five being built).
    expect(evaluation.summary.BLOCKED + evaluation.summary.NEEDS_INFO).toBe(17);
    expect(
      list
        .flatMap((item) => item.pills)
        .filter((pill) => pill.kind === 'body')
        .map((pill) => pill.name),
    ).toEqual(['14 b', '10 a', '12']);
    expect(list.filter((item) => !item.pills.length)).toHaveLength(2);
    expect(attentionCount(list)).toBe(17 - 2 + 3 + 2);
  });

  it('counts a build the check could not read once, with the steps listed already', () => {
    const unread = (...ids: string[]) =>
      attentionCount(
        attentionItems({
          model: realModel(),
          bodies,
          facilities,
          evaluation: check(realCheck.evaluation),
          issues: ids.map((site_id) => ({
            site_id,
            code: 'LOCATION_MISMATCH',
            message: 'Slot kind does not suit this facility.',
          })),
          view: 'after_plan',
        }),
      );
    // Step 26 is already listed (short of a Tier 2 point); step 1 is not.
    expect(unread('site-26')).toBe(6);
    expect(unread('site-01', 'site-26')).toBe(7);
    expect(attentionCount([])).toBe(0);
  });
});
