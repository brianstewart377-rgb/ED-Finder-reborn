import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HaulSellersAnswer } from '$lib/api/client';
import { whereToBuyFrom } from '$lib/galaxy-map/where-to-buy';
import told from '../../../../cypress/fixtures/journeys/haul/where-to-buy.json';
import {
  forgetStations,
  keepStations,
  keptStations,
  reloadStations,
  takeHandedOver,
} from './kept-stations';

const KEY = 'ed-finder:stations-for-map:v1';
const buying = whereToBuyFrom(
  told.within_50 as HaulSellersAnswer,
  '2026-09-20T12:00:00Z',
  false,
  [null, { ly: 0, from: 'stop 1' }],
)!;

describe('the stations Haul hands the map', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    forgetStations();
    sessionStorage.clear();
    reloadStations();
  });

  it('are the same after the page is loaded again, but not handed over again', () => {
    keepStations('account-a', 3954301442, buying);
    expect(takeHandedOver()).toBe(true);
    expect(takeHandedOver()).toBe(false);
    reloadStations();
    expect(keptStations()).toEqual({
      account: 'account-a',
      search: '3954301442',
      buying,
    });
    expect(takeHandedOver()).toBe(false);
  });

  it('are held in memory where the browser keeps nothing', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    keepStations('account-a', 'together', buying);
    expect(keptStations()?.buying).toBe(buying);
  });

  it.each([
    ['nothing', () => ''],
    ['half of it', (raw: string) => raw.slice(0, raw.length / 2)],
    [
      'a station with no name',
      (raw: string) => raw.replace(/"name":/u, '"n":'),
    ],
    [
      'a place that is not one',
      (raw: string) => raw.replace(/"x":0/u, '"x":"0"'),
    ],
    [
      'a way from nowhere',
      (raw: string) => raw.replace(/"from":"stop 1"/u, '"f":1'),
    ],
    ['no account', (raw: string) => raw.replace('"account":', '"a":')],
  ])('are not read back from %s', (_, spoil) => {
    keepStations('account-a', 'together', buying);
    const raw = sessionStorage.getItem(KEY)!;
    expect(spoil(raw)).not.toBe(raw);
    sessionStorage.setItem(KEY, spoil(raw));
    reloadStations();
    expect(keptStations()).toBeNull();
  });

  it('are gone from the tab once forgotten', () => {
    keepStations('account-a', 'together', buying);
    forgetStations();
    expect(keptStations()).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});
