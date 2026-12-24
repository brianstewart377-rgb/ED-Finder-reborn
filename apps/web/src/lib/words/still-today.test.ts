// "Today" is only true until midnight, also on a page that nobody loads again.
import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SystemPorts } from '$lib/api/client';
import told from '../../../cypress/fixtures/journeys/ports/system-ports.json';
import StationSeen from '$lib/features/ports/StationSeen.svelte';
import AsOfHost from './AsOfTestHost.svelte';

/** Half an hour before midnight where the reader is. */
const EVENING = new Date(2026, 11, 23, 23, 30);
const HOUR = 3_600_000;

beforeEach(() => {
  vi.useFakeTimers({
    now: EVENING,
    toFake: ['Date', 'setInterval', 'clearInterval'],
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('says yesterday of a station’s figures once it is past midnight', async () => {
  const at = new Date(2026, 11, 23, 22).toISOString();
  const port = (told as SystemPorts).ports.find(
    ({ name }) => name === 'Test Port 3',
  )!;
  render(StationSeen, {
    port: { ...port, economies_from: 'docking', docked_at: at },
    of: 1,
  });
  expect(document.body).toHaveTextContent('Seen today');
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(document.body).toHaveTextContent('Seen yesterday');
});

it('says yesterday of a carrier’s goods, and of a build', async () => {
  render(AsOfHost, { at: new Date(2026, 11, 23, 14, 2).toISOString() });
  expect(screen.getByRole('status')).toHaveTextContent('as of 14:02 today');
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(screen.getByRole('status')).toHaveTextContent('as of 14:02 yesterday');
});
