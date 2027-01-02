import type {
  PlanBodiesV1,
  PlanEvaluationV1,
  PlanFacilityV1,
  PlanIssueV1,
  PlanStepV1,
} from '$lib/api';
import { facilityName, facilityShortName } from './facility-names';
import {
  countLocationSlots,
  locationAliases,
  locationSlots,
  type PlannerModel,
} from './model';
import { buildBodyTree, flattenBodyTree, placeName } from './locations';
import { pointsShort, previewReasonLabel } from './presentation';

/** A step of the build order, shown by its number and name. */
export interface AttentionSitePill {
  kind: 'site';
  site_id: string;
  /** Its number in the build order, from 1. */
  step: number;
  /** Its own name, or its facility's when it has none, as the picker
   * calls the facility ("Military outpost"). */
  name: string;
  /** How many points the step is short, for a step blocked by points. */
  short?: number;
}

/** A body or belt of System layout, shown by its short name. */
export interface AttentionBodyPill {
  kind: 'body';
  body_ref: string;
  name: string;
  /** Its full name. */
  title: string;
  /** The steps that wait for its slot count, where that is what it lacks. */
  waiting?: AttentionSitePill[];
}

export type AttentionPill = AttentionSitePill | AttentionBodyPill;

/** One problem: a short sentence and the steps or bodies it is about. */
export interface AttentionItem {
  key: string;
  message: string;
  pills: AttentionPill[];
  /** The rules a plan check cites. */
  rule_ids: string[];
  /** Read from the check of the plan, so greyed while a newer one is awaited. */
  from_check: boolean;
}

type Reason = PlanStepV1['reasons'][number];

/** What stops a step, most serious first; the sentence leads into its steps. */
const BLOCKING: readonly (readonly [Reason, string])[] = [
  ['INSUFFICIENT_T2', 'Needs more Tier 2 points:'],
  ['INSUFFICIENT_T3', 'Needs more Tier 3 points:'],
  ['PREREQUISITE_MISSING', 'Missing a prerequisite:'],
  ['NO_FREE_SLOT', 'No free slot on its body:'],
  ['NOT_LANDABLE', 'On a body that cannot be landed on:'],
  ['NOT_RINGED', 'Needs a body with rings, or a belt:'],
  ['BELT_ASTEROID_BASE_ONLY', 'On a belt, which takes only an asteroid base:'],
];

/** What the lines about points that are missing have in front of their key. */
const SHORT = 'short-';

/** How many points are missing, and what brings them: a finished Tier 1 build
 * gives one Tier 2 point, and a finished Tier 2 build one Tier 3 point, a large
 * settlement two (the glossary's T2 and T3). */
function shortWords(
  short: number,
  tier: 't2' | 't3',
  view: 'now' | 'after_plan',
): string {
  const them = short === 1 ? 'it' : 'them';
  const builds = plural(
    short,
    `more Tier ${tier === 't2' ? 1 : 2} build`,
    `more Tier ${tier === 't2' ? 1 : 2} builds`,
  );
  return `${view === 'now' ? '' : 'The whole plan is '}${plural(
    short,
    `Tier ${tier[1]} point`,
    `Tier ${tier[1]} points`,
  )} short. ${view === 'now' ? 'Finish' : 'Add'} ${builds} to earn ${them}${
    tier === 't3' ? '; a large settlement counts as 2' : ''
  }.`;
}

/** Of a system's card: what only waits for points, which the next builds bring,
 * apart from what the member has to put right. */
export function apartFromPoints(items: readonly AttentionItem[]): {
  /** How many planned builds wait for points. */
  waiting: number;
  /** How to get them, a line for each tier: how many wait for it and what brings
   * it, or how many points are missing where no build waits. */
  how: string[];
  rest: AttentionItem[];
} {
  const waits = (item: AttentionItem) =>
    item.key.startsWith('blocked-INSUFFICIENT_');
  const isShort = (item: AttentionItem) => item.key.startsWith(SHORT);
  const how = (['t2', 't3'] as const).flatMap((tier): string[] => {
    const wait = items.find(
      ({ key }) => key === `blocked-INSUFFICIENT_${tier.toUpperCase()}`,
    );
    if (wait)
      return [`${attentionCount([wait])} for ${POINTS_COME_FROM[tier]}`];
    const short = items.find(({ key }) => key === `${SHORT}${tier}`);
    return short ? [short.message] : [];
  });
  return {
    waiting: attentionCount(items.filter(waits)),
    how,
    rest: items.filter((item) => !waits(item) && !isShort(item)),
  };
}

/** What brings the points of a tier: a Tier 3 port is paid with what Tier 2
 * builds bring, and those with what Tier 1 builds bring. */
const POINTS_COME_FROM = {
  t2: 'Tier 2 points: finish more Tier 1 builds',
  t3: 'Tier 3 points: finish more Tier 2 builds',
} as const;

/** What a step is waiting to be told before it can be checked. */
const MISSING_INFORMATION: readonly (readonly [Reason, string])[] = [
  ['NOT_PLACED', 'Not placed on a body:'],
  ['SLOTS_UNKNOWN', "Its body's slot count is not known:"],
  ['LANDABLE_UNKNOWN', 'Not known whether its body can be landed on:'],
  ['RINGED_UNKNOWN', 'Not known whether its body has rings:'],
];

/** The sentence for every reason the check gives, in the order shown. */
export const ATTENTION_REASONS: ReadonlyMap<string, string> = new Map([
  ...BLOCKING,
  ...MISSING_INFORMATION,
]);

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "A", "A or B", "one of A, B or C". */
function anyOf(names: string[]): string {
  if (names.length === 1)
    return `${/^[aeiou]/i.test(names[0]) ? 'an' : 'a'} ${names[0]}`;
  return `one of ${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

/**
 * The prerequisite groups each blocked step still lacks. The check does not
 * say which, so this follows it: finished and building sites count wherever
 * they are, then each planned step in order, and a step that is not blocked
 * counts for the steps after it.
 */
function missingPrerequisites(
  steps: PlanStepV1[],
  facilities: Map<string, PlanFacilityV1>,
): Map<string, string[][]> {
  const available = new Set(
    steps
      .filter(
        (step) => step.status === 'complete' || step.status === 'building',
      )
      .map((step) => step.facility_id),
  );
  const missing = new Map<string, string[][]>();
  for (const step of steps) {
    if (step.status !== 'planned') continue;
    if (step.reasons.includes('PREREQUISITE_MISSING'))
      missing.set(
        step.site_id,
        (facilities.get(step.facility_id)?.prerequisites ?? []).filter(
          (group) => !group.some((id) => available.has(id)),
        ),
      );
    if (step.result !== 'BLOCKED') available.add(step.facility_id);
  }
  return missing;
}

/**
 * Everything in the plan that needs the member, most serious first: builds
 * the check could not read (then nothing else is worked out), points the plan
 * is short of, the blocked steps by what blocks them, bodies with
 * more builds than slots, the plan's own checks, the steps waiting for
 * information, and bodies whose slot counts are not known, each with the
 * steps that wait for it. A step blocked two ways is listed under both.
 */
export function attentionItems({
  model,
  bodies,
  facilities,
  evaluation,
  issues = [],
  view,
  systemName = '',
}: {
  model: PlannerModel;
  bodies: PlanBodiesV1;
  facilities: PlanFacilityV1[];
  evaluation: PlanEvaluationV1 | null;
  /** Why the check could not read the plan, when it could not. */
  issues?: readonly PlanIssueV1[];
  view: 'now' | 'after_plan';
  systemName?: string;
}): AttentionItem[] {
  const items: AttentionItem[] = [];
  const add = (
    key: string,
    message: string,
    pills: AttentionPill[],
    from_check: boolean,
    rule_ids: string[] = [],
  ) => items.push({ key, message, pills, rule_ids, from_check });
  const facilityById = new Map(facilities.map((item) => [item.id, item]));
  /** A facility's name as the picker and the site card give it. */
  const nameOf = (id: string) => {
    const facility = facilityById.get(id);
    return facility ? facilityName(facility, facilities) : id;
  };
  /** Beside its step's number, which tells it from any other. */
  const shortNameOf = (id: string) => {
    const facility = facilityById.get(id);
    return facility ? facilityShortName(facility, facilities) : id;
  };
  const stepNumber = new Map(
    model.sites.map((site, index) => [site.site_id, index + 1]),
  );
  // Only steps still in the plan, in build order.
  const steps = (evaluation?.steps ?? [])
    .filter((step) => stepNumber.has(step.site_id))
    .sort((a, b) => stepNumber.get(a.site_id)! - stepNumber.get(b.site_id)!);
  function pillOf(site_id: string): AttentionSitePill {
    const step = stepNumber.get(site_id)!;
    const site = model.sites[step - 1];
    return {
      kind: 'site',
      site_id,
      step,
      name: site.name || shortNameOf(site.facility_id),
    };
  }
  function sitePill(step: PlanStepV1, short?: number): AttentionSitePill {
    return {
      ...pillOf(step.site_id),
      ...(short === undefined ? {} : { short }),
    };
  }
  function withReason(reason: string): PlanStepV1[] {
    return steps.filter((step) => step.reasons.includes(reason));
  }

  // One line for each thing the check could not read, with the steps it is
  // about. What it says of the plan as a whole is said above the figures.
  const unread = new Map<string, string[]>();
  for (const { site_id, message } of issues)
    if (site_id !== null && stepNumber.has(site_id))
      unread.set(message, [...(unread.get(message) ?? []), site_id]);
  for (const [message, ids] of unread)
    add(
      `unread-${message}`,
      `This stops the check. ${message.replace(/\.$/u, '')}:`,
      [...new Set(ids)].map(pillOf),
      false,
    );

  const totals = evaluation?.[view];
  for (const tier of ['t2', 't3'] as const) {
    const balance = totals?.[tier] ?? 0;
    if (balance >= 0) continue;
    add(`${SHORT}${tier}`, shortWords(-balance, tier, view), [], true);
  }

  const missing = missingPrerequisites(evaluation?.steps ?? [], facilityById);
  for (const [reason, message] of BLOCKING) {
    if (reason === 'PREREQUISITE_MISSING') {
      // One line for each prerequisite lacking, in the order first needed.
      const groups = new Map<
        string,
        { names: string[]; steps: PlanStepV1[] }
      >();
      for (const step of withReason(reason)) {
        const lacking = missing.get(step.site_id) ?? [];
        for (const group of lacking.length ? lacking : [[]]) {
          const key = [...group].sort().join(' ');
          const entry = groups.get(key) ?? {
            names: [...new Set(group.map(nameOf))],
            steps: [],
          };
          entry.steps.push(step);
          groups.set(key, entry);
        }
      }
      for (const [key, { names, steps: needing }] of groups)
        add(
          `blocked-${reason}-${key}`,
          names.length
            ? `Missing a prerequisite (needs ${anyOf(names)}):`
            : message,
          needing.map((step) => sitePill(step)),
          true,
        );
      continue;
    }
    const blocked = withReason(reason);
    if (!blocked.length) continue;
    const tier = reason === 'INSUFFICIENT_T2' ? 't2' : 't3';
    add(
      `blocked-${reason}`,
      message,
      blocked.map((step) =>
        reason.startsWith('INSUFFICIENT_')
          ? sitePill(
              step,
              pointsShort(step, tier === 't2' ? 2 : 3) ?? undefined,
            )
          : sitePill(step),
      ),
      true,
    );
  }
  // A reason this page has no sentence for yet still shows, by its code.
  const unnamed = [...new Set(steps.flatMap((step) => step.reasons))].filter(
    (reason) => !ATTENTION_REASONS.has(reason),
  );
  for (const reason of unnamed.filter((reason) =>
    withReason(reason).some((step) => step.result === 'BLOCKED'),
  ))
    add(
      `blocked-${reason}`,
      `${previewReasonLabel(reason)}:`,
      withReason(reason).map((step) => sitePill(step)),
      true,
    );

  // Counted as the slot editors in System layout count them: every build
  // not demolished, whatever its step's result, and only the counts an
  // editor shows (no surface on a belt or a body that cannot be landed on).
  const tree = flattenBodyTree(buildBodyTree(bodies));
  const overfull = {
    orbital: [] as AttentionBodyPill[],
    surface: [] as AttentionBodyPill[],
  };
  const unknown: AttentionBodyPill[] = [];
  // By where each build is now: the check may be of the plan a moment ago.
  const noCount = withReason('SLOTS_UNKNOWN');
  function isAt(step: PlanStepV1, bodyRef: string): boolean {
    const at = model.sites[stepNumber.get(step.site_id)! - 1].body_ref;
    return at !== null && locationAliases(bodies, bodyRef).includes(at);
  }
  // The first port is where the game put it, so a slot is there whatever the
  // count: it makes no body need one (Plan's check says the same of its step).
  // A second build at that body does.
  const port = model.sites.at(0);
  const portHere = (bodyRef: string, kind: 'orbital' | 'surface'): number =>
    port?.body_ref != null &&
    port.slot_kind === kind &&
    locationAliases(bodies, bodyRef).includes(port.body_ref)
      ? 1
      : 0;
  for (const location of tree) {
    const used = countLocationSlots(model, bodies, location.body_ref);
    const slots = locationSlots(model, bodies, location.body_ref);
    const pill: AttentionBodyPill = {
      kind: 'body',
      body_ref: location.body_ref,
      name: placeName(location, systemName),
      title: location.name,
    };
    let unknownHere = false;
    for (const kind of ['orbital', 'surface'] as const) {
      if (
        kind === 'surface' &&
        (location.kind === 'belt' || location.is_landable === false)
      )
        continue;
      const count = used[`${kind}_slots`];
      const total = slots?.[`${kind}_slots`] ?? null;
      if (total === null)
        unknownHere ||= count - portHere(location.body_ref, kind) > 0;
      else if (count > total) overfull[kind].push(pill);
    }
    if (unknownHere)
      unknown.push({
        ...pill,
        waiting: noCount
          .filter((step) => isAt(step, location.body_ref))
          .map((step) => sitePill(step)),
      });
  }
  /** Its count is missing still, and its body is not in the list of those. */
  function unlisted(step: PlanStepV1): boolean {
    const { body_ref, slot_kind } =
      model.sites[stepNumber.get(step.site_id)! - 1];
    return (
      body_ref !== null &&
      !unknown.some((pill) => isAt(step, pill.body_ref)) &&
      (locationSlots(model, bodies, body_ref)?.[`${slot_kind}_slots`] ??
        null) === null
    );
  }
  for (const kind of ['orbital', 'surface'] as const)
    if (overfull[kind].length)
      add(
        `too-many-${kind}`,
        `${plural(overfull[kind].length, 'body has', 'bodies have')} more ${kind} builds than ${kind} slots:`,
        overfull[kind],
        false,
      );

  for (const check of evaluation?.plan_checks ?? [])
    add(`check-${check.code}`, check.message, [], true, check.rule_ids);

  for (const [reason, message] of MISSING_INFORMATION) {
    // A missing slot count is listed once, by its body, below. A build whose
    // body is not listed there is named here, when nothing else names it.
    const waiting =
      reason === 'SLOTS_UNKNOWN'
        ? noCount.filter((step) => step.reasons.length === 1 && unlisted(step))
        : withReason(reason);
    if (waiting.length)
      add(
        `info-${reason}`,
        message,
        waiting.map((step) => sitePill(step)),
        true,
      );
  }
  for (const reason of unnamed.filter(
    (reason) => !withReason(reason).some((step) => step.result === 'BLOCKED'),
  ))
    add(
      `info-${reason}`,
      `${previewReasonLabel(reason)}:`,
      withReason(reason).map((step) => sitePill(step)),
      true,
    );

  if (unknown.length)
    add(
      'unknown-slots',
      `${plural(unknown.length, 'body still needs', 'bodies still need')} a slot count:`,
      unknown,
      false,
    );
  return items;
}

/**
 * How much needs the member, counted as the lists show it: each step and
 * each body once, however many lines it is on (a step blocked two ways is
 * listed under both), and each line about the plan as a whole (points it is
 * short of, a plan check) as one. The Summary's Needs attention and the
 * Summary in short that opens it both give this number, so neither says "2"
 * beside six blocked steps listed under it.
 */
export function attentionCount(items: readonly AttentionItem[]): number {
  const named = new Set<string>();
  let plan = 0;
  for (const item of items) {
    if (!item.pills.length) plan += 1;
    for (const pill of item.pills)
      named.add(
        pill.kind === 'site' ? `site ${pill.site_id}` : `body ${pill.body_ref}`,
      );
  }
  return named.size + plan;
}

/** The steps that wait for a body's slot count, in one line beside the body:
 * "waiting: 37 Space farm, 38 Space farm". Empty when none does. */
export function waitingWords(pill: AttentionBodyPill): string {
  return pill.waiting?.length
    ? `waiting: ${pill.waiting.map(({ step, name }) => `${step} ${name}`).join(', ')}`
    : '';
}

/** An item in one line, for a system's card: its sentence with how many builds
 * or bodies it is about ("Needs more Tier 2 points: 4 builds", as 4 alone
 * would be read as the points). Some sentences start with the number. */
export function attentionLine({ message, pills }: AttentionItem): string {
  const words = message.replace(/:$/u, '');
  if (pills.length === 0 || /^\d/u.test(words)) return words;
  return `${words}: ${
    pills[0].kind === 'site'
      ? plural(pills.length, 'build', 'builds')
      : plural(pills.length, 'body', 'bodies')
  }`;
}
