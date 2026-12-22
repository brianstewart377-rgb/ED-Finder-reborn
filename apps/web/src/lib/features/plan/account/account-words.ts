// The words for what is done with a member's plans.
import type { PlanNotice } from '$lib/persistence/storage';
import type { Loose } from './plan-bring';

const count = (number: number, one: string, more = `${one}s`): string =>
  `${number} ${number === 1 ? one : more}`;

/** "6 plans, 2 copies and 1 favourite". */
export function looseInWords(
  loose: Pick<Loose, 'copies' | 'stars' | 'counted'> & { plans: number },
): string {
  const parts = [
    loose.plans && count(loose.plans, 'plan'),
    loose.counted &&
      `slot counts for ${count(loose.counted, loose.plans ? 'more system' : 'system')}`,
    loose.copies && count(loose.copies, 'named copy', 'named copies'),
    loose.stars && count(loose.stars, 'favourite'),
  ].filter((part): part is string => !!part);
  return parts.length > 1
    ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
    : (parts[0] ?? 'nothing');
}

/** How many things there are, to choose between "it" and "them". */
export const looseCount = (loose: Loose): number =>
  loose.plans.length + loose.counted + loose.copies + loose.stars;

/** "Praea Euq, LP 634-1 and 4 more", the largest plans first. */
export function namesOf(plans: Loose['plans'], most = 4): string {
  const names = plans
    .toSorted((a, b) => b.builds - a.builds)
    .map((plan) => plan.name);
  if (names.length <= most)
    return names.length > 1
      ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
      : (names[0] ?? '');
  return `${names.slice(0, most - 1).join(', ')} and ${names.length - most + 1} more`;
}

export function noticeInWords(notice: PlanNotice): string {
  if (notice.kind === 'both')
    return `The plan for ${notice.name} was changed on another device too. The one here stays the plan, and the other is kept as a copy called “${notice.copy}”.`;
  if (notice.kind !== 'brought')
    return `The plan for ${notice.name} was abandoned on another device. It stays abandoned. What you had changed here is kept as a copy called “${notice.copy}”.`;
  const what = looseInWords({ ...notice, counted: 0 });
  const both = notice.both.map(
    ({ name, copy }) =>
      `For ${name}, this browser’s is a copy called “${copy}”.`,
  );
  return [
    what === 'nothing'
      ? 'They are on your account now.'
      : `On your account now: ${what}.`,
    ...(both.length
      ? [
          'Where your account had a different plan already, that one stays the plan.',
          ...both,
        ]
      : []),
  ].join(' ');
}
