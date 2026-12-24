// What the factions of a system come to: who runs it, by how much, who is in
// conflict, and whether it needs a look. The site sends only what was read in
// the game; every rule about what matters is in this file.
import { figure, LANGUAGE } from '$lib/words/figures';
import type {
  FactionReading,
  MySystemFactions,
  SystemFaction,
} from '$lib/api/client';

/**
 * When a system needs a look. Shares are parts of one: 0.05 is 5 points.
 *
 * From the game: a conflict starts when two factions stand at the same share,
 * and neither may be under 7% (Frontier's forum, "War and Civil War: BGS Guide,
 * Best Current Thinking", and the wiki's page on influence). It lasts at most a
 * week. In readings of real systems the two stood at exactly the same share
 * until it was over, and 4 points apart after it.
 *
 * Ours: how small a lead is small, and how soon is soon. A lead of 32 points
 * has been seen to go in eight days, so the size alone would warn too late.
 */
export const LOOK = {
  /** A faction under this cannot be in a conflict. */
  conflictShare: 0.07,
  /** A lead under this is small. */
  smallLead: 0.05,
  /** Or it is one that would be gone in this many days, at the pace it has. */
  goneWithinDays: 7,
  /** Less than this is not called shrinking. */
  shrunkBy: 0.01,
  /** A conflict read longer ago than this is over by now. */
  conflictDays: 7,
  /** A change is measured from the oldest reading of this many days before the
   * newest one, or from the last before that. The list of the member's systems
   * comes with that reading picked already (CHANGE_DAYS in the site's
   * factions.py). */
  changeDays: 7,
} as const;

/** Two shares this near are the same one: the game gives six figures. */
export const SAME = 0.0005;
export const DAY = 86_400_000;
const CONFLICTS = ['War', 'Civil War', 'Election'];

type Factions = readonly SystemFaction[];

export interface Standing {
  controlling: SystemFaction | null;
  /** The strongest of the others. */
  next: SystemFaction | null;
  /** How far ahead of it the controlling one is; under nothing is behind. */
  lead: number | null;
}

export function standing(factions: Factions): Standing {
  const share = (one: SystemFaction) => one.influence ?? -1;
  const controlling = factions.find((one) => one.controlling) ?? null;
  const next =
    factions
      .filter((one) => one !== controlling && one.influence != null)
      .sort((a, b) => share(b) - share(a))[0] ?? null;
  return {
    controlling,
    next,
    lead:
      controlling?.influence != null && next?.influence != null
        ? controlling.influence - next.influence
        : null,
  };
}

/** The lead of the faction in control in an earlier reading. */
function leadThen(reading: FactionReading): number | null {
  const held = reading.controlling && reading.shares[reading.controlling];
  const others = Object.entries(reading.shares)
    .filter(([name]) => name !== reading.controlling)
    .map(([, share]) => share);
  return typeof held === 'number' && others.length > 0
    ? held - Math.max(...others)
    : null;
}

export interface Conflict {
  /** War, Civil War or Election. */
  kind: string;
  coming: boolean;
  /** Two factions, or one when it is not known who the other is. */
  between: string[];
  /** One of them runs the system. */
  forControl: boolean;
}

/** The conflicts in a system. The site is not told who fights whom, but the two
 * stand at the same share for as long as it lasts. */
export function conflicts(factions: Factions): Conflict[] {
  const found: Conflict[] = [];
  for (const coming of [false, true])
    for (const kind of CONFLICTS) {
      const left = factions.filter((one) =>
        (coming ? one.coming : one.active).includes(kind),
      );
      const pairs: SystemFaction[][] = [];
      if (left.length === 2) pairs.push(left.splice(0));
      while (left.length > 0) {
        const [one] = left.splice(0, 1);
        const other = left.findIndex(
          ({ influence }) =>
            Math.abs((influence ?? 0) - (one.influence ?? 0)) < SAME,
        );
        pairs.push(other < 0 ? [one] : [one, ...left.splice(other, 1)]);
      }
      for (const pair of pairs)
        found.push({
          kind,
          coming,
          between: pair
            .sort((a, b) => Number(b.controlling) - Number(a.controlling))
            .map(({ name }) => name),
          forControl: pair.some(({ controlling }) => controlling),
        });
    }
  return found;
}

/** A conflict's name on a badge: "War", "Election coming". */
export const conflictText = ({ kind, coming }: Conflict): string =>
  coming ? `${kind} coming` : kind;

/** The reading to measure the change to `readAt` from, out of all of them, the
 * oldest first. */
export function measuredFrom(
  readings: readonly FactionReading[],
  readAt: string,
): FactionReading | null {
  const now = Date.parse(readAt);
  const earlier = readings.filter((one) => Date.parse(one.read_at) < now);
  const from = now - LOOK.changeDays * DAY;
  return (
    earlier.find((one) => Date.parse(one.read_at) >= from) ??
    earlier.at(-1) ??
    null
  );
}

export interface Change {
  /** How much the lead has changed: 0.012 is 1.2 points more. */
  lead: number;
  leadThen: number;
  since: string;
  days: number;
}

export type Seen = Pick<MySystemFactions, 'factions' | 'read_at' | 'before'>;

/** How the lead has changed since the earlier reading; null when there is none. */
export function change({ factions, read_at, before }: Seen): Change | null {
  const { lead } = standing(factions);
  const then = before ? leadThen(before) : null;
  if (!before || !read_at || lead === null || then === null) return null;
  return {
    lead: lead - then,
    leadThen: then,
    since: before.read_at,
    days: (Date.parse(read_at) - Date.parse(before.read_at)) / DAY,
  };
}

/** Whether two factions this far apart may soon stand level, at the pace they
 * come together. Shares move once a day in the game, so two readings on one day
 * are a day's change and no faster. */
export const soonLevel = (apart: number, changed: Change): boolean =>
  apart < LOOK.smallLead ||
  (apart / Math.abs(changed.lead)) * Math.max(1, changed.days) <=
    LOOK.goneWithinDays;

/** Whether a conflict seen in a reading from then is over by now. */
export const isOld = (readAt: string | null | undefined, now: Date): boolean =>
  !readAt || now.getTime() - Date.parse(readAt) > LOOK.conflictDays * DAY;

export interface Reason {
  key:
    | 'taken'
    | 'conflict'
    | 'behind'
    | 'shrinking'
    // From the side of a faction the member follows (side.ts).
    | 'retreat'
    | 'ahead'
    | 'closing'
    | 'losing';
  /** A word or two for the badge. */
  badge: string;
  text: string;
  /** Nothing is more pressing than a system that may change hands. Good is
   * only for the faction whose side is taken: its chance, not its worry. */
  tone: 'bad' | 'good' | 'plain';
}

/** Why a system needs a look, the most pressing first; none when it does not. */
export function reasonsToLook(seen: Seen, now: Date): Reason[] {
  const { controlling, next, lead } = standing(seen.factions);
  if (!controlling || !seen.read_at) return [];
  const reasons: Reason[] = [];
  const before = seen.before?.controlling;
  if (before && before !== controlling.name)
    reasons.push({
      key: 'taken',
      badge: 'New in control',
      text: `${controlling.name} took over from ${before}`,
      tone: 'bad',
    });
  const fights = isOld(seen.read_at, now) ? [] : conflicts(seen.factions);
  for (const fight of fights)
    reasons.push({
      key: 'conflict',
      badge: conflictText(fight),
      text: fight.between.join(' against '),
      tone: fight.forControl && !fight.coming ? 'bad' : 'plain',
    });
  const canMeet =
    next !== null &&
    Math.min(next.influence ?? 0, controlling.influence ?? 0) >=
      LOOK.conflictShare;
  // Said already, by the conflict between the two.
  const meeting = fights.some(
    ({ forControl, between }) =>
      forControl && (between.length < 2 || between.includes(next?.name ?? '')),
  );
  if (lead !== null && canMeet && !meeting) {
    const changed = change(seen);
    if (lead < SAME)
      reasons.push({
        key: 'behind',
        badge: lead > -SAME ? 'Level' : 'Behind',
        text:
          lead > -SAME
            ? `${next.name} has the same share`
            : `${next.name} has ${points(-lead)} points more`,
        tone: 'bad',
      });
    else if (
      changed &&
      changed.lead <= -LOOK.shrunkBy &&
      soonLevel(lead, changed)
    )
      reasons.push({
        key: 'shrinking',
        badge: 'Lead shrinking',
        text: `${points(lead)} points, was ${points(changed.leadThen)} on ${day(changed.since)}`,
        tone: 'plain',
      });
  }
  return pressingFirst(reasons);
}

const PRESSING = { bad: 0, good: 1, plain: 2 } as const;
export const pressingFirst = (reasons: Reason[]): Reason[] =>
  reasons.sort((a, b) => PRESSING[a.tone] - PRESSING[b.tone]);

/** The systems that need a look, the most pressing first, and the others, the
 * smallest lead first. `judge` says why one needs a look, and by how much it is
 * from changing hands: from the side of the faction in control, unless another
 * side is taken. */
export function sorted<T extends Seen & { system_name: string }>(
  systems: readonly T[],
  now: Date,
  judge: (system: T) => { reasons: Reason[]; gap: number | null } = (one) => ({
    reasons: reasonsToLook(one, now),
    gap: standing(one.factions).lead,
  }),
): { look: { system: T; reasons: Reason[] }[]; rest: T[] } {
  const all = systems
    .map((system) => {
      const { reasons, gap } = judge(system);
      return { system, reasons, gap: gap ?? Infinity };
    })
    .sort(
      (a, b) =>
        a.gap - b.gap ||
        a.system.system_name.localeCompare(b.system.system_name),
    );
  const urgent = ({ reasons }: { reasons: Reason[] }) =>
    PRESSING[reasons[0]?.tone ?? 'plain'];
  return {
    look: all
      .filter(({ reasons }) => reasons.length > 0)
      .sort((a, b) => urgent(a) - urgent(b)),
    rest: all
      .filter(({ reasons }) => reasons.length === 0)
      .map(({ system }) => system),
  };
}

export interface Chip {
  text: string;
  tone: 'bad' | 'plain' | 'quiet';
}

/** A faction's states in words, the ones it is in first. A conflict stands out,
 * unless the reading is too old for it to be on still. */
export function stateChips(
  one: Pick<SystemFaction, 'active' | 'coming' | 'ending'>,
  isOld: boolean,
): Chip[] {
  const tone = (state: string, lit: Chip['tone']) =>
    !isOld && CONFLICTS.includes(state) ? lit : 'quiet';
  return [
    ...one.active.map((state) => ({ text: state, tone: tone(state, 'bad') })),
    ...one.coming.map((state) => ({
      text: `${state} coming`,
      tone: tone(state, 'plain'),
    })),
    ...one.ending.map((state) => ({
      text: `${state} ending`,
      tone: 'quiet' as const,
    })),
  ];
}

/** "48.2%", and a dash of words when it is not known. */
export const percent = (share: number | null | undefined): string =>
  share == null ? 'not known' : `${(share * 100).toFixed(1)}%`;
/** "3.8": points are parts of a hundred, as the game shows them. */
export const points = (lead: number): string => (lead * 100).toFixed(1);
/** "+1.2", "−27.7" with a real minus sign, or "0.0". */
export function signed(lead: number): string {
  const text = points(Math.abs(lead));
  if (text === '0.0') return text;
  return `${lead < 0 ? '−' : '+'}${text}`;
}

const DAY_MONTH = new Intl.DateTimeFormat(LANGUAGE, {
  day: 'numeric',
  month: 'short',
});
export const day = (when: string): string => DAY_MONTH.format(new Date(when));
const CLOCK = new Intl.DateTimeFormat(LANGUAGE, {
  hour: '2-digit',
  minute: '2-digit',
});
export const clock = (when: string): string => CLOCK.format(new Date(when));

/** How long ago a system's factions were read: "12 minutes ago", "20 hours ago",
 * "3 days ago". */
export function readAgo(when: string | null | undefined, now: Date): string {
  const time = when ? Date.parse(when) : NaN;
  if (Number.isNaN(time)) return 'not known when';
  const ago = (count: number, what: string) =>
    `${figure(count)} ${what}${count === 1 ? '' : 's'} ago`;
  const minutes = Math.floor((now.getTime() - time) / 60_000);
  if (minutes < 2) return 'just now';
  if (minutes < 60) return ago(minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? ago(hours, 'hour') : ago(Math.floor(hours / 24), 'day');
}

const inPoints = (share: number) => `${Math.round(share * 100)}`;
export const HELP = {
  look: `Another faction took over, a conflict is on or coming, or the lead is shrinking and is under ${inPoints(LOOK.smallLead)} points or would be gone within ${LOOK.goneWithinDays} days. A conflict starts when two factions meet at the same share, from ${inPoints(LOOK.conflictShare)}% up.`,
  lead: 'How many points the faction in control is ahead of the next one. When two factions meet at the same share, a conflict can start.',
  change:
    'How much the lead has changed since a reading about a week older, or the last one before.',
  read: 'When a player was last there and their game sent the figures in. For the systems on your own list the site takes them over at once, for any other once a night.',
} as const;
