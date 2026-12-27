import { ApiError } from '@ed-finder/api-client/core';
import { expect, it } from 'vitest';
import { inItsWords } from './in-its-words';

it('takes the site’s own words out of a refusal, and nothing else for them', () => {
  const refused = (body: unknown) => new ApiError(503, '/api/v1/haul', body);
  expect(inItsWords(refused({ detail: 'Not ready yet.' }))).toBe(
    'Not ready yet.',
  );
  for (const body of [
    '<html>Error 1033</html>',
    '',
    null,
    {},
    { detail: [{ msg: 'Field required' }] },
  ])
    expect(inItsWords(refused(body))).toBeNull();
  expect(inItsWords(new Error('no internet'))).toBeNull();
});
