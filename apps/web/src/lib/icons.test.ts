// Every icon a component asks '@lucide/svelte' for must have its line in
// icons.ts, which stands in for that package (vite.config.ts). Without one the
// icon would be missing in a test and stop the build.
import { expect, it } from 'vitest';

const sources = import.meta.glob<string>(['/src/**/*.svelte', '/src/**/*.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

const names = (text: string): string[] =>
  [
    ...text.matchAll(
      /import\s+(type\s+)?\{([^}]*)\}\s+from\s+'@lucide\/svelte'/gu,
    ),
  ]
    .filter(([, type]) => !type)
    .flatMap(([, , list]) => list!.split(','))
    .map((name) => name.trim())
    .filter((name) => name && !name.startsWith('type '))
    .map((name) => name.split(/\s+as\s+/u)[0]!);

it('has a line for every icon the site uses, and none it does not', () => {
  const used = new Set(
    Object.entries(sources)
      .filter(([path]) => !path.endsWith('/icons.test.ts'))
      .flatMap(([, text]) => names(text)),
  );
  const listed = [
    ...sources['/src/lib/icons.ts']!.matchAll(/default as (\w+)/gu),
  ].map(([, name]) => name!);
  expect(listed.toSorted()).toEqual([...used].toSorted());
});
