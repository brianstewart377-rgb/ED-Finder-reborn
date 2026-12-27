// After a build: every file of code that a page needs at once has to stand in
// the page's own address (its .html), or a phone fetches it in a second round,
// once the first files have been read. SvelteKit writes that list, and leaves
// files out when a part that is loaded later uses them too and stands in a
// file that every page has (kit/src/exports/vite/build/utils.js, find_deps).
// The way out is to name such a part only where it is opened from: see
// comesFrom in src/lib/components/go-to/go-to.svelte.ts.
//   node scripts/announced.mjs
import { existsSync, readFileSync } from 'node:fs';

const generated = '.svelte-kit/generated/client-optimized';
const manifest = JSON.parse(
  readFileSync('.svelte-kit/output/client/.vite/manifest.json', 'utf8'),
);
/** The page's own part of each address: its number among the nodes. */
const routes = JSON.parse(
  /export const dictionary = (\{[^}]*\})/u
    .exec(readFileSync(`${generated}/app.js`, 'utf8'))[1]
    .replaceAll(/~(\d+)/gu, '$1'),
);

/** This file, and all that it needs before it can run. */
function needs(key, seen = new Set()) {
  if (seen.has(key)) return seen;
  seen.add(key);
  for (const one of manifest[key].imports ?? []) needs(one, seen);
  return seen;
}

let looked = 0;
let wrong = 0;
for (const [route, [node]] of Object.entries(routes)) {
  const page = `build${route === '/' ? '/index' : route.replaceAll(/\/\([^)]*\)/gu, '')}.html`;
  if (!existsSync(page)) continue;
  looked += 1;
  const html = readFileSync(page, 'utf8');
  const left = [0, node]
    .flatMap((one) => [...needs(`${generated}/nodes/${one}.js`)])
    .map((key) => manifest[key].file)
    .filter((file) => !html.includes(file));
  if (!left.length) continue;
  wrong += 1;
  console.error(`${page} does not name ${new Set(left).size} files it needs:`);
  for (const file of new Set(left)) console.error(`  ${file}`);
}
if (!looked) throw new Error('No page of the build was found.');
if (wrong) process.exit(1);
console.log(`${looked} pages name every file of code that they need.`);
