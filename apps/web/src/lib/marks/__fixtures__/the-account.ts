// The member's account, for the tests of the pages that mark things: it keeps
// marks as the site does (tests/test_member_marks.py holds the site to it), and
// can be out of reach.
import type { MarkChange, MarkKind, Marks } from '$lib/api/client';

type Kept = Partial<Record<MarkKind, Record<string, MarkChange['mark']>>>;

export const theAccount = {
  /** What each account has, by its id. */
  has: {} as Record<string, Kept>,
  reachable: true,
  /** How long it takes to answer, in milliseconds. */
  takes: 0,
  clear(): void {
    this.has = {};
    this.reachable = true;
    this.takes = 0;
  },
};

/** For the stand-in of '$lib/api/client'. */
export const marksApi = {
  MARK_CHANGES_MAX: 1000,
  async getMemberMarks(account: string): Promise<Marks> {
    if (theAccount.takes > 0)
      await new Promise((done) => setTimeout(done, theAccount.takes));
    if (!theAccount.reachable) throw new Error('out of reach');
    return structuredClone(theAccount.has[account] ?? {}) as Marks;
  },
  async sendMemberMarks(
    account: string,
    _kinds: readonly MarkKind[],
    changes: readonly MarkChange[],
    fromBefore = false,
  ): Promise<Marks> {
    if (!theAccount.reachable) throw new Error('out of reach');
    const kept = (theAccount.has[account] ??= {});
    for (const { kind, thing, mark } of changes) {
      const things = (kept[kind] ??= {});
      if (fromBefore && things[thing]) continue;
      if (mark === null) delete things[thing];
      else things[thing] = mark;
    }
    return marksApi.getMemberMarks(account);
  },
};
