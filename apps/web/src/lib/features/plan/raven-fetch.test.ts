import { describe, expect, it, vi } from 'vitest';
import { parseId64 } from '$lib/domain/id64';
import { MAX_IMPORT_BYTES } from './model';
import {
  RAVEN_API,
  RAVEN_NO_PLAN,
  RAVEN_TOO_BIG,
  RAVEN_UNREACHABLE,
  fetchRavenLayout,
  keepId64Digits,
} from './raven-fetch';

function site(status: number, text: string) {
  return vi.fn(async () => ({
    status,
    ok: status >= 200 && status < 300,
    text: async () => text,
  })) as unknown as typeof fetch;
}

describe("asking Raven Colonial for a system's layout", () => {
  it('keeps every digit of a system number written as a JSON number', () => {
    // 2^53 + 1: a browser's JSON reading would round it to ...992.
    const kept = keepId64Digits(
      '{"v":6,"id64": 9007199254740993,"name":"x","sites":[{"id":"a","bodyNum":3}]}',
    );
    expect(JSON.parse(kept)).toEqual({
      v: 6,
      id64: '9007199254740993',
      name: 'x',
      sites: [{ id: 'a', bodyNum: 3 }],
    });
    // A number already written as text, and the same letters inside a name,
    // are left alone.
    const text = '{"id64":"42","name":"say \\"id64\\": 7"}';
    expect(keepId64Digits(text)).toBe(text);
  });

  it('asks by the system number, sends nothing of the member, and gives the text back', async () => {
    const fetcher = site(200, '{"v":6,"id64":10477373803,"sites":[]}');
    const text = await fetchRavenLayout(parseId64('10477373803'), fetcher);
    expect(JSON.parse(text).id64).toBe('10477373803');
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, options] = vi.mocked(fetcher).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe(`${RAVEN_API}/api/v2/system/10477373803`);
    expect(options.credentials).toBe('omit');
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    [404, RAVEN_NO_PLAN],
    [500, RAVEN_UNREACHABLE],
    [429, RAVEN_UNREACHABLE],
  ])('answers %s in plain words', async (status, message) => {
    await expect(
      fetchRavenLayout(parseId64('10477373803'), site(status, '')),
    ).rejects.toThrow(message);
  });

  it('says it could not be reached when the browser cannot ask or read', async () => {
    const down = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    await expect(
      fetchRavenLayout(parseId64('10477373803'), down),
    ).rejects.toThrow(RAVEN_UNREACHABLE);
    const cut = vi.fn(async () => ({
      status: 200,
      ok: true,
      text: async () => {
        throw new TypeError('network error');
      },
    })) as unknown as typeof fetch;
    await expect(
      fetchRavenLayout(parseId64('10477373803'), cut),
    ).rejects.toThrow(RAVEN_UNREACHABLE);
  });

  it('refuses an answer bigger than a plan file may be', async () => {
    await expect(
      fetchRavenLayout(
        parseId64('10477373803'),
        site(200, 'x'.repeat(MAX_IMPORT_BYTES + 1)),
      ),
    ).rejects.toThrow(RAVEN_TOO_BIG);
  });
});
