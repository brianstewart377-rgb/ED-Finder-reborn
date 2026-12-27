// What the signed-in member has marked: Exobiology's Done and Skip, which builds
// Haul adds up, and what they said of a claim. Offered to the app through ./client, like everything in
// this folder.
import type { MemberMarkChange } from './generated/types.gen';
import {
  changeMemberMarks,
  getMemberMarks as getMarks,
} from './generated/sdk.gen';
import { SHOWN_FOR } from './shown-for';

export type MarkKind = MemberMarkChange['kind'];
/** A day a member set, "2027-01-17". */
export type MarkedDay = `${number}-${number}-${number}`;
/** In words, or a day. (To the API's own description every mark is a text.) */
export type Mark =
  | 'done'
  | 'skip'
  | 'on'
  | 'off'
  | 'put_back'
  | 'follow'
  | 'seen'
  | 'gone'
  | MarkedDay;
export type MarkChange = Required<Omit<MemberMarkChange, 'mark'>> & {
  mark: Mark | null;
};
/** For each kind of thing, what each one is marked. */
export type Marks = Partial<Record<MarkKind, Readonly<Record<string, Mark>>>>;

/** The most changes at once: the API's own limit. */
export const MARK_CHANGES_MAX = 1000;

/** The marks of an account; null when the site has no place for them yet. */
export const getMemberMarks = async (
  account: string,
  kinds: readonly MarkKind[],
): Promise<Marks | null> => {
  const { data } = await getMarks({
    query: { kinds: [...kinds] },
    headers: { [SHOWN_FOR]: account },
    throwOnError: true,
  });
  return data.ready ? (data.marks as Marks) : null;
};

/** Marks things, or takes their marks off, on the account of the member who
 * did it: one not sent yet can be tried again when somebody else has signed in
 * in this browser, and is refused then. It still goes when the page is being
 * closed. Gives the marks as they are then. */
export const sendMemberMarks = async (
  account: string,
  kinds: readonly MarkKind[],
  changes: readonly MarkChange[],
  fromBefore = false,
): Promise<Marks | null> => {
  const { data } = await changeMemberMarks({
    query: { kinds: [...kinds] },
    body: { changes: [...changes], from_before: fromBefore },
    headers: { [SHOWN_FOR]: account },
    throwOnError: true,
    // A browser takes no more than 64 KB for a page that is closing.
    keepalive: changes.length <= 100,
  });
  return data.ready ? (data.marks as Marks) : null;
};
