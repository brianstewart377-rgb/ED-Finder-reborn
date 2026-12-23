import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { queryClient } from '$lib/api/query';
import { parseId64 } from '$lib/domain/id64';
import { compare } from '$lib/persistence/stores';
import SystemActionsTestHost from './SystemActionsTestHost.svelte';

// Bookmarks are in features/notes/MySavedSystems.test.ts.
const system = {
  id64: parseId64('9007199254740993'),
  name: 'Lave',
  elw_count: 1,
};

beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  compare.set([]);
});
afterEach(cleanup);

it('puts a result of Find beside others in Compare, and takes it out again', async () => {
  render(SystemActionsTestHost, { system });
  await fireEvent.click(screen.getByRole('button', { name: 'Compare Lave' }));
  expect(get(compare).value[0]).toMatchObject(system);
  await fireEvent.click(
    screen.getByRole('button', { name: 'Remove Lave from comparison' }),
  );
  expect(get(compare).value).toEqual([]);
});
