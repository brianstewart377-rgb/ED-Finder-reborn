import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

// Cypress gets one file, which brings in all the others. One that is not named there
// is never run, and nobody is told: that was so for weeks with the one about windows
// between a phone and a desk.
it('has every file of journeys in the one that Cypress runs', () => {
  const folder = resolve(process.cwd(), 'cypress');
  const all = readFileSync(resolve(folder, 'e2e/journeys.cy.ts'), 'utf8');
  const journeys = readdirSync(resolve(folder, 'journeys')).filter((name) =>
    /^\s*describe\(/mu.test(
      readFileSync(resolve(folder, 'journeys', name), 'utf8'),
    ),
  );
  const runs = new Set(all.split('\n'));
  expect(journeys.length).toBeGreaterThan(15);
  expect(
    journeys.filter(
      (name) => !runs.has(`import '../journeys/${name.slice(0, -3)}';`),
    ),
  ).toEqual([]);
});
