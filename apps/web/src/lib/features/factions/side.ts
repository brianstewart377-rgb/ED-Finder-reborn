// The factions of a system from the side of one of them: the faction a member
// follows. What is a worry for whoever runs the system may be this one's chance.
// The rules of what matters, and their sizes, are in factions.ts.
import type {
  FactionReading,
  MySystemFactions,
  SystemFaction,
} from '$lib/api/client';
import {
  type Change,
  conflicts,
  conflictText,
  DAY,
  day,
  isOld,
  LOOK,
  points,
  pressingFirst,
  type Reason,
  reasonsToLook,
  SAME,
  type Seen,
  soonLevel,
  standing,
} from './factions';

export interface Side {
  faction: SystemFaction;
  /** It is the one in control. */
  runs: boolean;
  /** By its share: 1 is the largest. */
  place: number;
  /** The one it is measured against: the strongest other while it is in
   * control, and the one in control while it is not. */
  rival: SystemFaction | null;
  /** How far ahead of the rival it is; under nothing is behind. */
  gap: number | null;
}

/** How the faction stands in a system; null where it is not. */
export function sideOf(
  factions: readonly SystemFaction[],
  name: string,
): Side | null {
  const faction = factions.find((one) => one.name === name);
  if (!faction) return null;
  const { controlling, next } = standing(factions);
  const runs = controlling === faction;
  const rival = runs ? next : controlling;
  return {
    faction,
    runs,
    place:
      1 +
      factions.filter(
        ({ influence }) => (influence ?? 0) > (faction.influence ?? 0) + SAME,
      ).length,
    rival,
    gap:
      faction.influence != null && rival?.influence != null
        ? faction.influence - rival.influence
        : null,
  };
}

/** The followed faction whose side is taken in a system where there may be two:
 * the one in control, or else the stronger. */
export function sideTaken(
  factions: readonly SystemFaction[],
  followed: readonly string[],
): string | null {
  const here = followed
    .flatMap((name) => sideOf(factions, name) ?? [])
    .sort(
      (a, b) =>
        Number(b.runs) - Number(a.runs) ||
        (b.faction.influence ?? 0) - (a.faction.influence ?? 0),
    );
  return here[0]?.faction.name ?? null;
}

function gapThen(before: FactionReading, name: string): number | null {
  const own = before.shares[name];
  const ruler = before.controlling;
  if (own === undefined || !ruler) return null;
  const against = Object.entries(before.shares).flatMap(([other, share]) =>
    (ruler === name ? other !== name : other === ruler) ? [share] : [],
  );
  return against.length > 0 ? own - Math.max(...against) : null;
}

/** How the gap has changed since the earlier reading; null when that is not
 * known. More is good for the faction, ahead or behind. */
export function gapChange(
  { factions, read_at, before }: Seen,
  name: string,
): Change | null {
  const gap = sideOf(factions, name)?.gap ?? null;
  const then = before ? gapThen(before, name) : null;
  if (!before || !read_at || gap === null || then === null) return null;
  return {
    lead: gap - then,
    leadThen: then,
    since: before.read_at,
    days: (Date.parse(read_at) - Date.parse(before.read_at)) / DAY,
  };
}

const PLACES = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'];
const ahead = (gap: number): string =>
  Math.abs(gap) < SAME
    ? 'level'
    : `${points(Math.abs(gap))} points ${gap > 0 ? 'ahead' : 'behind'}`;

/** "Runs it" or "Second": the first word of how it stands. */
export const placeText = ({ runs, place }: Side): string =>
  runs ? 'Runs it' : (PLACES[place - 1] ?? `Number ${place}`);

/** "Second, 3.1 points behind, and gaining". */
export function standsText(seen: Seen, name: string): string {
  const side = sideOf(seen.factions, name);
  if (!side) return '';
  if (side.gap === null)
    return side.runs && !side.rival
      ? 'Runs it, with no other'
      : placeText(side);
  const moved = gapChange(seen, name)?.lead ?? 0;
  const pace =
    Math.abs(moved) < LOOK.shrunkBy
      ? ''
      : moved > 0
        ? ', and gaining'
        : ', and losing';
  return `${placeText(side)}, ${ahead(side.gap)}${pace}`;
}

/** Why a system needs a look from the faction's side, the most pressing first. */
export function reasonsFor(name: string, seen: Seen, now: Date): Reason[] {
  const side = sideOf(seen.factions, name);
  const ruler = seen.factions.find(({ controlling }) => controlling);
  if (!side || !ruler || !seen.read_at) return [];
  const { faction, runs, rival, gap } = side;
  const reasons: Reason[] = [];
  const before = seen.before?.controlling;
  if (before && before !== ruler.name)
    reasons.push(
      runs
        ? {
            key: 'taken',
            badge: 'Now in control',
            text: `${name} took over from ${before}`,
            tone: 'good',
          }
        : {
            key: 'taken',
            badge: before === name ? 'Lost control' : 'New in control',
            text: `${ruler.name} took over from ${before}`,
            tone: before === name ? 'bad' : 'plain',
          },
    );
  const old = isOld(seen.read_at, now);
  const fights = old
    ? []
    : conflicts(seen.factions).filter(({ between }) => between.includes(name));
  for (const fight of fights) {
    const other = fight.between.find((one) => one !== name);
    const text = other ? `against ${other}` : 'it is not known against whom';
    reasons.push({
      key: 'conflict',
      badge: conflictText(fight),
      text: fight.forControl ? `For control, ${text}` : text,
      tone: !fight.forControl
        ? 'plain'
        : !runs
          ? 'good'
          : fight.coming
            ? 'plain'
            : 'bad',
    });
  }
  const going = (states: string[]) => !old && states.includes('Retreat');
  if (going(faction.active) || going(faction.coming))
    reasons.push({
      key: 'retreat',
      badge: going(faction.active) ? 'Retreat' : 'Retreat coming',
      text: `${name} may have to leave`,
      tone: 'bad',
    });
  if (runs)
    // Its lead is the lead of the one in control: the same rules.
    reasons.push(
      ...reasonsToLook(seen, now).filter(
        ({ key }) => key === 'behind' || key === 'shrinking',
      ),
    );
  else if (
    gap !== null &&
    rival !== null &&
    // Said already, by the conflict between the two.
    !fights.some(({ forControl }) => forControl)
  ) {
    const canMeet =
      Math.min(faction.influence ?? 0, rival.influence ?? 0) >=
      LOOK.conflictShare;
    const changed = gapChange(seen, name);
    const from = changed
      ? `, was ${ahead(changed.leadThen)} on ${day(changed.since)}`
      : '';
    if (gap > -SAME && canMeet)
      reasons.push({
        key: 'ahead',
        badge: gap < SAME ? 'Level' : 'Ahead',
        text:
          gap < SAME
            ? `the same share as ${rival.name}, in control`
            : `${points(gap)} points more than ${rival.name}, in control`,
        tone: 'good',
      });
    else if (
      changed &&
      canMeet &&
      changed.lead >= LOOK.shrunkBy &&
      soonLevel(-gap, changed)
    )
      reasons.push({
        key: 'closing',
        badge: 'Catching up',
        text: ahead(gap) + from,
        tone: 'good',
      });
    else if (changed && changed.lead <= -LOOK.smallLead)
      reasons.push({
        key: 'losing',
        badge: 'Losing ground',
        text: ahead(gap) + from,
        tone: 'plain',
      });
  }
  return pressingFirst(reasons);
}

/** Why a system needs a look: from the side of a followed faction that is in it,
 * and otherwise of the one in control. */
export function reasonsToMember(
  seen: Seen,
  followed: readonly string[],
  now: Date,
): Reason[] {
  const name = sideTaken(seen.factions, followed);
  return name === null ? reasonsToLook(seen, now) : reasonsFor(name, seen, now);
}

/** A faction to choose from. */
export interface Choosable {
  name: string;
  /** How many of the member's systems it is in, and runs. */
  here: number;
  runs: number;
}
/** Each faction in the member's systems, and any they follow: those first, then
 * the ones in most of them. */
export function factionsIn(
  systems: readonly Pick<MySystemFactions, 'factions'>[],
  followed: readonly string[],
): Choosable[] {
  const found = new Map<string, Choosable>(
    followed.map((name) => [name, { name, here: 0, runs: 0 }]),
  );
  for (const { factions } of systems)
    for (const { name, controlling } of factions) {
      const one = found.get(name) ?? { name, here: 0, runs: 0 };
      found.set(name, {
        name,
        here: one.here + 1,
        runs: one.runs + Number(controlling),
      });
    }
  return [...found.values()].sort(
    (a, b) =>
      Number(followed.includes(b.name)) - Number(followed.includes(a.name)) ||
      b.here - a.here ||
      b.runs - a.runs ||
      a.name.localeCompare(b.name),
  );
}

export const SIDE_HELP = {
  look: `It took or lost control, is in a conflict or has one coming, may have to leave, is level with the one in control or catching up, or is losing its lead or much ground. Up to ${Math.round(LOOK.smallLead * 100)} points, or what would be gone within ${LOOK.goneWithinDays} days, counts as close.`,
  gap: 'How many points it is ahead of the next one where it is in control, and how many it is ahead of or behind the one in control where it is not.',
  change:
    'How much that has changed since a reading about a week older, or the last one before. More is good for it.',
} as const;
