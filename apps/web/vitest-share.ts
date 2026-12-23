import { relative } from 'node:path';

import { BaseSequencer, type TestSpecification } from 'vitest/node';

import seconds from './vitest-seconds.json' with { type: 'json' };

/**
 * Shares the test files out by how long each took on GitHub, where Vitest by
 * itself goes by their number (one half then took twice as long as the other).
 * `vitest-seconds.json` has the slow ones; any other counts as one second.
 * Every file is in exactly one share. When the shares have drifted apart, copy
 * the times again: Vitest's own log has them behind each file's name.
 */
export function shares(files: readonly string[], count: number): string[][] {
  const known: Readonly<Record<string, number>> = seconds;
  const took = (file: string) => known[file] ?? 1;
  const given = Array.from({ length: count }, () => [] as string[]);
  const totals = given.map(() => 0);
  const heaviestFirst = [...files].sort(
    (a, b) => took(b) - took(a) || (a < b ? -1 : 1),
  );
  for (const file of heaviestFirst) {
    const least = totals.indexOf(Math.min(...totals));
    given[least].push(file);
    totals[least] += took(file);
  }
  return given;
}

/** Used only when Vitest is asked for one share (`--shard=1/2`). */
export class SharedByTime extends BaseSequencer {
  override async shard(files: TestSpecification[]) {
    const { root, shard } = this.ctx.config;
    if (!shard) return files;
    const name = (file: TestSpecification) => relative(root, file.moduleId);
    const mine = new Set(shares(files.map(name), shard.count)[shard.index - 1]);
    return files.filter((file) => mine.has(name(file)));
  }
}
