import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'svelte/compiler';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// No em or en dash in anything a member reads: a sentence, a tab's title, a
// label. Words, a comma, a colon or brackets do its work. (A minus sign, "−",
// is another letter, and stays.) What a comment says is nobody's business
// here. The API's and the plugin's words are held to the same by
// tests/test_no_dashes.py.
const DASH = /[\u2012-\u2015]/u;
/** A dash however it is written. Few files have one, in a comment mostly, and
 * only those are taken apart: that is slow. */
const WRITTEN =
  /[\u2012-\u2015]|&(?:[mn]dash|horbar|#x201[2-5]|#821[0-3]);|\\u\{?201[2-5]/iu;
const root = resolve(process.cwd(), 'src');

/** Every piece of text in a file's code and page, with no comments. */
function texts(name: string, source: string): string[] {
  const found: string[] = [];
  if (name.endsWith('.svelte')) {
    const { fragment, instance, module } = parse(source, { modern: true });
    JSON.stringify([fragment, instance, module], (key, value) => {
      // A comment is kept beside the code it stands by.
      if (key === 'leadingComments' || key === 'trailingComments') return;
      if (value?.type === 'Comment') return;
      if (value?.type === 'Text') found.push(value.data);
      if (value?.type === 'Literal') found.push(String(value.value));
      if (value?.type === 'TemplateElement') found.push(value.value.cooked);
      return value;
    });
  } else if (name.endsWith('.ts')) {
    const walk = (node: ts.Node): void => {
      if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node))
        found.push(node.text);
      ts.forEachChild(node, walk);
    };
    walk(ts.createSourceFile(name, source, ts.ScriptTarget.Latest));
  } else found.push(source.replace(/<!--.*?-->|\/\*.*?\*\//gsu, ''));
  return found;
}
const dashes = (name: string, source: string): string[] =>
  (WRITTEN.test(source) ? texts(name, source) : [])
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
  });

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
    // Written as a number, it is one all the same.
    for (const written of ['&mdash;', '&#8212;', '&#x2014;'])
      expect(dashes('a.svelte', `<p>a ${written} b</p>`)).toHaveLength(1);
    expect(dashes('a.ts', String.raw`const a = '\u2014';`)).toHaveLength(1);
  });
});
