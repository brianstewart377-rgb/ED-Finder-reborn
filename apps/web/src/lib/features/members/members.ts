// Words for the owner's page of invites and members.
import { daysBefore, nearDay } from '$lib/words/ago';
import { LANGUAGE } from '$lib/words/figures';
import { ApiError } from '@ed-finder/api-client/core';
import type { Member } from '$lib/api/client';
import { inItsWords } from '$lib/api/in-its-words';

const DAY = new Intl.DateTimeFormat(LANGUAGE, {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** "5 January 2027", of a day or a moment. */
export function dayOf(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'not known' : DAY.format(date);
}

/** How long ago a day was, by the clock the days are kept in (UTC). */
export function lastHere(
  day: string | null | undefined,
  now = new Date(),
): string {
  if (!day) return 'never';
  const days = Math.max(0, daysBefore(day, now, 'UTC'));
  if (Number.isNaN(days)) return 'not known';
  return nearDay(days) ?? (days < 31 ? `${days} days ago` : dayOf(day));
}

export function nameOf(member: Member): string {
  return member.commander_names.join(' and ') || 'A member with no commander';
}

/** The API's own sentence for a refusal, or a plain one of ours. */
export function refusal(cause: unknown): string {
  if (cause instanceof ApiError) {
    const said = inItsWords(cause);
    if (said !== null && cause.status !== 500) return said;
    if (cause.status === 429) return 'Too many at once. Wait a while.';
  }
  return 'That did not work just now. Try again in a minute.';
}
