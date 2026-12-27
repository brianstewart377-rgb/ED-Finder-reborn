// What a member marks on a page (Exobiology's Done and Skip, Haul's ticks, the
// factions they follow), kept on their account, so that it is the same on every
// device and in EDMC's window.
//
// A mark shows at once and is kept in this browser until the account has it.
// So a page goes on working when the account cannot be reached, and nothing
// marked is lost: it is sent with the next look that gets through. What the
// browser held by itself, from before the account kept marks, is taken over
// the first time and never writes over anything.
//
// Signed out, or on a site whose database has no place for marks yet, they
// stay in the browser as they always did.
import { onMount } from 'svelte';
import { get, writable, type Readable } from 'svelte/store';
import {
  getMemberMarks,
  MARK_CHANGES_MAX,
  sendMemberMarks,
  type Mark,
  type MarkKind,
  type Marks,
} from '$lib/api/client';
import { whenChanged } from '$lib/api/pulse';
import { onComingBack } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import type { WaitingMark } from '$lib/persistence/storage';
import { createMarksBook, type MarksBookKey } from '$lib/persistence/stores';

/** A thing marked, or with its mark taken off (null). */
export interface MarkMade {
  kind: MarkKind;
  thing: string;
  mark: Mark | null;
}
export interface MarksNow {
  marks: Marks;
  /** The account could not be reached the last time. */
  unreachable: boolean;
}
export interface AccountMarks extends Readable<MarksNow> {
  /** Marks things. Shown at once, and sent. */
  mark(made: readonly MarkMade[]): Promise<void>;
  /** Asks the account again, and sends what it does not have yet. */
  look(): Promise<void>;
  /** Shows what this browser has now. */
  show(): void;
  /** Whether something is still to be sent. */
  waits(): boolean;
}

const MINUTE = 60_000;
const AGAIN_EVERY_MS = MINUTE / 2;
/** What the account can take: the API's own rule. A planned step from a file
 * somebody made can have any id, and stays in the browser then. A faction has
 * the name the site gave. */
const AN_ID = /^[A-Za-z0-9_.:-]{1,100}$/u;
const isTaken = ({ kind, thing }: Pick<MarkMade, 'kind' | 'thing'>): boolean =>
  kind === 'faction' || AN_ID.test(thing);

export function withMarks(marks: Marks, made: readonly MarkMade[]): Marks {
  const next: Partial<Record<MarkKind, Record<string, Mark>>> = {};
  for (const [kind, things] of Object.entries(marks))
    next[kind as MarkKind] = { ...things };
  for (const { kind, thing, mark } of made) {
    const things = (next[kind] ??= {});
    if (mark === null) delete things[thing];
    else things[thing] = mark;
  }
  return next;
}

const listed = (marks: Marks): MarkMade[] =>
  Object.entries(marks).flatMap(([kind, things]) =>
    Object.entries(things).map(([thing, mark]) => ({
      kind: kind as MarkKind,
      thing,
      mark,
    })),
  );
const sameThing = (one: MarkMade, other: MarkMade): boolean =>
  one.kind === other.kind && one.thing === other.thing;

export function createAccountMarks({
  kinds,
  key,
  before,
}: {
  kinds: readonly MarkKind[];
  key: MarksBookKey;
  /** What this browser held by itself before the account did. It is still the
   * place for marks while nobody's account is known. ``apart``: it was kept for
   * each account apart, so what is there is nobody else's. */
  before: { read(): Marks; write(marks: Marks): void; apart?: boolean };
}): AccountMarks {
  const account = () => get(auth).user?.account_id ?? undefined;
  const book = createMarksBook(key, account);
  const state = writable<MarksNow>({ marks: {}, unreachable: false });
  let asking: Promise<void> | null = null;
  let again = false;

  function show(): void {
    const { kept, waiting } = book.latest();
    const marks =
      account() === undefined
        ? before.read()
        : withMarks(before.read(), [...listed(kept), ...waiting]);
    state.update((was) => ({ ...was, marks }));
  }
  const sendable = () => book.latest().waiting.filter(isTaken);

  /** What the account says it has now, once `sent` has got there. */
  function hear(marks: Marks, sent: readonly WaitingMark[] = []): void {
    book.set({
      kept: marks,
      // One marked otherwise since it was sent is still to be sent.
      waiting: book
        .latest()
        .waiting.filter(
          (one) =>
            !sent.some(
              (gone) => sameThing(gone, one) && gone.mark === one.mark,
            ),
        ),
    });
    show();
  }
  function wait(made: readonly MarkMade[]): void {
    const at = Date.now();
    const { kept, waiting } = book.latest();
    book.set({
      kept,
      waiting: [
        ...waiting.filter((one) => !made.some((now) => sameThing(now, one))),
        ...made.map(({ kind, thing, mark }) => ({ kind, thing, mark, at })),
      ],
    });
  }

  /** What the browser held by itself goes to the account, once. False when there
   * is nothing more to ask: the site has no place for it yet, or somebody else
   * has signed in. */
  async function takeOver(whose: string): Promise<boolean> {
    const old = listed(before.read());
    if (old.length === 0) return true;
    const taken = old.filter(isTaken);
    for (let at = 0; at < taken.length; at += MARK_CHANGES_MAX) {
      const some = taken.slice(at, at + MARK_CHANGES_MAX);
      const marks = await sendMemberMarks(
        whose,
        kinds,
        some.map((one) => ({ ...one, minutes_ago: 0 })),
        true,
      );
      if (marks === null) return false;
      if (account() === whose) hear(marks);
    }
    const same = account() === whose;
    const rest = old.filter((one) => !taken.includes(one));
    if (same) wait(rest);
    // They are that member's now, and nobody else's who signs in here. Where they
    // were kept apart, what would be written over now is somebody else's.
    if (same || !before.apart) before.write(same ? {} : withMarks({}, rest));
    show();
    return same;
  }

  async function once(): Promise<void> {
    const whose = account();
    if (whose === undefined) return;
    let unreachable = false;
    try {
      if (!(await takeOver(whose))) return;
      let some = sendable().slice(0, MARK_CHANGES_MAX);
      do {
        const now = Date.now();
        const marks =
          some.length === 0
            ? await getMemberMarks(whose, kinds)
            : await sendMemberMarks(
                whose,
                kinds,
                some.map(({ kind, thing, mark, at }) => ({
                  kind,
                  thing,
                  mark,
                  minutes_ago: Math.max(0, Math.floor((now - at) / MINUTE)),
                })),
              );
        if (marks === null || account() !== whose) return;
        hear(marks, some);
        some = sendable().slice(0, MARK_CHANGES_MAX);
      } while (some.length > 0);
    } catch {
      unreachable = true;
    } finally {
      if (account() === whose) state.update((was) => ({ ...was, unreachable }));
    }
  }
  /** One question at a time, so that an older answer never comes last. */
  function ask(): Promise<void> {
    asking ??= (async () => {
      try {
        do {
          again = false;
          await once();
        } while (again);
      } finally {
        asking = null;
      }
    })();
    return asking;
  }

  // Whoever is signed in now: their own marks, and nobody's while signed out.
  let of: string | undefined;
  auth.subscribe(() => {
    if (account() !== of) {
      state.set({ marks: {}, unreachable: false });
      // A question that is out was about somebody else.
      again = true;
    }
    of = account();
    book.hydrate();
    show();
  });
  // Another tab has marked something.
  book.subscribe(show);

  return {
    subscribe: state.subscribe,
    show,
    look: () => {
      show();
      return account() === undefined ? Promise.resolve() : ask();
    },
    async mark(made) {
      if (account() === undefined) {
        before.write(withMarks(before.read(), made));
        show();
        return;
      }
      wait(made);
      show();
      again = true;
      await ask();
    },
    waits: () => sendable().length > 0,
  };
}

/** For a page that shows them, called while it is being made: asks the account
 * when the page opens, when something was marked on another device or in EDMC, and
 * every half minute while something could not be sent. */
export function lookWhileOpen(...all: readonly AccountMarks[]): void {
  for (const one of all) one.show();
  onMount(() => {
    const look = async (): Promise<boolean> => {
      await Promise.all(all.map((one) => one.look()));
      return !all.some((one) => get(one).unreachable);
    };
    // Also when it is not known until later who is there.
    let of: string | undefined;
    const signedIn = auth.subscribe(({ user }) => {
      if (user?.account_id === of) return;
      of = user?.account_id;
      void look();
    });
    const send = () => {
      if (
        document.visibilityState === 'visible' &&
        all.some((one) => one.waits())
      )
        void look();
    };
    const timer = setInterval(send, AGAIN_EVERY_MS);
    const stops = [
      signedIn,
      whenChanged({ marks: 0 }, look),
      onComingBack(send),
    ];
    window.addEventListener('online', send);
    return () => {
      clearInterval(timer);
      for (const stop of stops) stop();
      window.removeEventListener('online', send);
    };
  });
}
