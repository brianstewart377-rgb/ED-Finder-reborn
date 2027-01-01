import { describe, expect, it } from 'vitest';
import type { HaulBuild } from '$lib/api/client';
import {
  broughtTo,
  mostSeen,
  NOTHING_SEEN,
  withBrought,
  type Brought,
  type Most,
} from './brought';

const NOW = new Date('2026-12-26T21:45:00');
const at = (time: string) => new Date(`2026-12-26T${time}:00`).toISOString();

const good = (name: string, provided: number, required = 1_000) => ({
  symbol: name.toLowerCase(),
  name,
  required,
  provided,
  left: required - provided,
  to_buy: required - provided,
});
type Good = ReturnType<typeof good>;
const build = (market_id: number, time: string, ...goods: Good[]) =>
  ({
    market_id,
    read_at: at(time),
    needs: {
      goods: goods.filter((one) => one.left > 0),
      delivered: goods.filter((one) => one.left === 0),
    },
  }) as unknown as HaulBuild;
const lists = (...builds: HaulBuild[]) => ({ builds });
const says = (told: readonly Brought[], markets = [1], now = NOW) => {
  const said = broughtTo(told, markets, now);
  return (
    said &&
    `${said.tonnes} at ${said.time}: ${said.goods.map((one) => `${one.name} ${one.tonnes}`).join(', ')}`
  );
};

describe('what was just brought', () => {
  const was = lists(build(1, '20:00', good('Steel', 100), good('Tea', 20)));

  it('is what the newer list has had more of, most first', () => {
    const next = lists(build(1, '21:40', good('Steel', 700), good('Tea', 104)));
    expect(says(withBrought([], was, next))).toBe(
      '684 at 21:40: Steel 600, Tea 84',
    );
  });

  it('counts a good that is full now, and so has left the list', () => {
    const next = lists(
      build(1, '21:40', good('Steel', 1_000), good('Tea', 20)),
    );
    expect(says(withBrought([], was, next))).toBe('900 at 21:40: Steel 900');
  });

  it('is nothing at the first look, without a newer list, or when nothing came', () => {
    const next = lists(build(1, '21:40', good('Steel', 700), good('Tea', 20)));
    expect(withBrought([], null, next)).toEqual([]);
    expect(withBrought([], next, next)).toEqual([]);
    // Older: past journals that were sent again.
    expect(withBrought([], next, was)).toEqual([]);
    const same = lists(build(1, '21:40', good('Steel', 100), good('Tea', 20)));
    expect(withBrought([], was, same)).toEqual([]);
    // A build that has only just been listed was not seen before.
    expect(
      withBrought([], was, lists(build(2, '21:40', good('Steel', 700)))),
    ).toEqual([]);
  });

  it('adds up the lists of one visit, and starts again with the next', () => {
    const first = lists(build(1, '21:20', good('Steel', 600), good('Tea', 20)));
    const second = lists(
      build(1, '21:21', good('Steel', 600), good('Tea', 90)),
    );
    const later = lists(build(1, '21:40', good('Steel', 610), good('Tea', 90)));
    let told = withBrought([], was, first);
    told = withBrought(told, first, second);
    expect(says(told)).toBe('570 at 21:21: Steel 500, Tea 70');
    // Asked again with nothing new: it stays.
    told = withBrought(told, second, second);
    expect(says(told)).toBe('570 at 21:21: Steel 500, Tea 70');
    expect(says(withBrought(told, second, later))).toBe(
      '10 at 21:40: Steel 10',
    );
  });

  it('tells each load by itself on an evening of short trips from a carrier close by', () => {
    let told: readonly Brought[] = [];
    let before = lists(build(1, '21:20', good('Steel', 0, 9_000)));
    for (const [load, time] of ['21:25', '21:30', '21:35', '21:40'].entries()) {
      const next = lists(
        build(1, time, good('Steel', 784 * (load + 1), 9_000)),
      );
      told = withBrought(told, before, next);
      expect(says(told)).toBe(`784 at ${time}: Steel 784`);
      before = next;
    }
  });

  it('says a load once when an older list of the site comes in between', () => {
    // The first commander hands over 1,232 t. Seconds later the second docks,
    // and for some seconds his game still writes the list from before.
    const sec = (seconds: string) =>
      new Date(`2026-12-26T21:40:${seconds}`).toISOString();
    const list = (seconds: string, steel: number) =>
      lists({
        ...build(1, '21:40', good('Steel', steel, 9_000)),
        read_at: sec(seconds),
      });
    let told: readonly Brought[] = [];
    let most: Most = NOTHING_SEEN;
    let before: ReturnType<typeof lists> | null = null;
    const said: (string | null)[] = [];
    for (const next of [
      list('00', 3_000),
      list('28', 4_232),
      list('31', 3_000),
      list('40', 4_232),
      list('55', 4_240),
    ]) {
      told = withBrought(told, before, next, most);
      most = mostSeen(most, next);
      before = next;
      said.push(says(told));
    }
    expect(said).toEqual([
      null,
      '1232 at 21:40: Steel 1232',
      '1232 at 21:40: Steel 1232',
      '1232 at 21:40: Steel 1232',
      // What comes on top of the most ever seen is still counted.
      '1240 at 21:40: Steel 1240',
    ]);
  });

  it('keeps the most that was ever seen of each good at each site', () => {
    const one = mostSeen(
      NOTHING_SEEN,
      lists(
        build(1, '21:00', good('Steel', 700), good('Tea', 1_000, 1_000)),
        build(2, '21:00', good('Steel', 5)),
      ),
    );
    const two = mostSeen(
      one,
      lists(build(1, '21:10', good('Steel', 100), good('Tea', 20))),
    );
    expect([...two]).toEqual([
      ['1 steel', 700],
      ['1 tea', 1_000],
      ['2 steel', 5],
    ]);
    expect(mostSeen(two, null)).toBe(two);
  });

  it('is told for half an hour, and of the builds being looked at alone', () => {
    const two = lists(
      build(1, '20:00', good('Steel', 100)),
      build(2, '20:00', good('Steel', 0)),
    );
    const told = withBrought(
      [],
      two,
      lists(
        build(1, '21:20', good('Steel', 200)),
        build(2, '21:40', good('Steel', 50)),
      ),
    );
    expect(says(told, [1, 2])).toBe('150 at 21:40: Steel 150');
    expect(says(told, [2])).toBe('50 at 21:40: Steel 50');
    expect(says(told, [1], new Date(at('21:49')))).not.toBeNull();
    expect(says(told, [1], new Date(at('21:50')))).toBeNull();
    expect(says(told, [])).toBeNull();
  });
});
