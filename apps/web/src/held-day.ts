// The day that every file of web tests and every run of the journeys starts
// on, whatever the day really is.
//
// Main went red three times in December 2026 with no change to the code: a
// test compared a recorded date with today's, and today had moved on. So the
// day is held once, here, and not test by test. It is noon on 1 January 2027,
// the first day on which every test was seen to pass by the real clock.
//
// The clock goes on from there as fast as the real one does: a page that
// waits, or measures how long something took, is not told that no time
// passes. A test about one particular day still says so itself (`cy.clock`
// in a journey, `vi.useFakeTimers` or `vi.setSystemTime` in Vitest), and that
// stands over this.
export const HELD_DAY = Date.UTC(2027, 0, 1, 12, 0, 0);

type HasDate = { Date: DateConstructor };

/**
 * From now on `Date` in `where` (a page, or the tests' own code) starts at
 * `from` and goes on as the real clock does. A date made from a value
 * (`new Date('2026-12-10')`) is as ever. Gives back how to undo it.
 */
export function holdTheDay(where: HasDate, from: number): () => void {
  const real = where.Date;
  const ahead = from - real.now();
  const now = (): number => real.now() + ahead;
  where.Date = new Proxy(real, {
    construct: (date, given, made) =>
      Reflect.construct(date, given.length > 0 ? given : [now()], made),
    apply: (date) => new date(now()).toString(),
    get: (date, name) => (name === 'now' ? now : Reflect.get(date, name)),
  });
  return () => {
    where.Date = real;
  };
}
