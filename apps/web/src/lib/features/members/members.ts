// Words for the owner's page of invites and members.
import { LANGUAGE } from '$lib/words/figures';
import { ApiError } from '@ed-finder/api-client/core';
import type { Member } from '$lib/api/client';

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
  const then = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(then)) return 'not known';
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const days = Math.round((today - then) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return days < 31 ? `${days} days ago` : dayOf(day);
}

export function nameOf(member: Member): string {
  return member.commander_names.join(' and ') || 'A member with no commander';
}

/** The API's own sentence for a refusal, or a plain one of ours. */
export function refusal(cause: unknown): string {
  if (cause instanceof ApiError) {
    const { body } = cause;
    if (
      body &&
      typeof body === 'object' &&
      'detail' in body &&
      typeof body.detail === 'string' &&
      cause.status !== 500
    )
      return body.detail;
    if (cause.status === 429) return 'Too many at once. Wait a while.';
  }
  return 'That did not work just now. Try again in a minute.';
}
