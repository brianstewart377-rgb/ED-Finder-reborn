// What a planet would bring the member's own codex, in a few words. The site
// says it (apps/api/src/edfinder_api/exobiology/codex_marks.py): for the
// account, and for each commander where there are more. It is a mark alone: no
// order and no figure goes by it.
import type {
  ExobiologyFind,
  ExobiologyNew,
  ExobiologyTarget,
} from '$lib/api/client';
import type { LastSeen } from '$lib/features/last-seen/last-seen.svelte';
import { kindName, listed } from './exobiology';

/** One of the member's commanders, when one is picked. */
export type Whose = Readonly<{ fid: string; commander: string }>;

/** The one the member picked, where they did; null for whoever plays. */
export function pickedOne(where: LastSeen): Whose | null {
  const one = where.picked === null ? null : where.of(where.picked);
  return one?.fid && one.commander
    ? { fid: one.fid, commander: one.commander }
    : null;
}

/** What is new, for the one who is picked or for the account. A list kept from
 * before this was told has nothing of it. */
const newTo = (
  of: Readonly<{ new_for_codex?: ExobiologyNew[] }>,
  whose: Whose | null,
): ExobiologyNew | undefined =>
  (of.new_for_codex ?? []).find(
    (one) => (one.commander ?? null) === (whose?.fid ?? null),
  );

const probably = (one: ExobiologyNew): string =>
  one.colour ? ` (probably ${one.colour.name})` : '';

/** "New colour for your codex here (probably Lime)", for one species. */
export function newInWords(
  find: ExobiologyFind,
  whose: Whose | null = null,
): string | null {
  const one = find.sampled_at ? undefined : newTo(find, whose);
  return (
    (one &&
      `New ${one.what} for ${whose ? `${whose.commander}’s` : 'your'} codex here${probably(one)}`) ||
    null
  );
}

/** The chip of a planet and what stands behind it; null where nothing that counts
 * there would be new. */
export function codexMark(
  target: ExobiologyTarget,
  whose: Whose | null = null,
): { text: string; help: string } | null {
  if (target.sampled_at) return null;
  const news = target.kinds.flatMap((kind) => {
    const one = newTo(kind, whose);
    return one
      ? [{ what: one.what, name: `${kindName(kind)}${probably(one)}` }]
      : [];
  });
  if (!news.length) return null;
  const said = (['species', 'colour'] as const).flatMap((what) => {
    const names = news
      .filter((one) => one.what === what)
      .map(({ name }) => name);
    if (!names.length) return [];
    const kind =
      names.length === 1
        ? `a new ${what}`
        : what === 'species'
          ? 'new species'
          : 'new colours';
    const all = listed(names, 'and');
    return [`${all.charAt(0).toUpperCase()}${all.slice(1)} would be ${kind}`];
  });
  return {
    text: news.some(({ what }) => what === 'species')
      ? 'Codex: new species'
      : 'Codex: new colour',
    help: `${said.join('. ')} for ${whose ? `${whose.commander}’s` : 'your'} codex in this region.`,
  };
}
