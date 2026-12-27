import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { textsOf } from './texts-of';

// No em or en dash in anything a member reads: a sentence, a tab's title, a
// label. Words, a comma, a colon or brackets do its work. (A minus sign, "−",
// is another letter, and stays.) What a comment says is nobody's business
// here. The API's and the plugin's words are held to the same by
// tests/test_no_dashes.py.
const DASH = /[\u2012-\u2015]/u;
const root = resolve(process.cwd(), 'src');

const dashes = (name: string, source: string): string[] =>
  textsOf(name, source)
    .filter((text) => DASH.test(text))
    .map((text) => `${name}: ${text.trim().replace(/\s+/gu, ' ')}`);

describe('the dashes', () => {
  it('are nowhere in the text or the titles of the site', () => {
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.(svelte|ts|html|css)$/u.test(name))
      .filter((name) => !/\.test\.ts$|[\\/]generated[\\/]/u.test(name));
    expect(files.length).toBeGreaterThan(300);
    expect(
      files.flatMap((name) =>
        dashes(name, readFileSync(resolve(root, name), 'utf8')),
      ),
    ).toEqual([]);
    // Every file of the site is read: seconds, on a busy machine.
  }, 30_000);

  it('are found wherever a member would read one, and not in a comment', () => {
    const page = `<!-- a — comment --><script lang="ts">
      // another — comment
      const said = 'in — words';
    </script>
    <svelte:head><title>Find — ED-Finder</title></svelte:head>
    <p title="a – label">{\`in \${said} – a template\`} and &mdash; here</p>
    <style>p { color: red; /* — */ }</style>`;
    expect(dashes('a.svelte', page).sort()).toEqual(
      [
        'a.svelte: in — words',
        'a.svelte: Find — ED-Finder',
        'a.svelte: a – label',
        'a.svelte: – a template',
        'a.svelte: and — here',
      ].sort(),
    );
    const code = `/** 1 — 2 */ const a = '3 – 4'; const b = \`\${a} — \${a}\`; // 5 — 6`;
    expect(dashes('a.ts', code)).toEqual(['a.ts: 3 – 4', 'a.ts: —']);
  });
});
