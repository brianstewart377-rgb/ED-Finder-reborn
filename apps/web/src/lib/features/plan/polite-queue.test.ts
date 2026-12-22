import { ApiError } from '@ed-finder/api-client/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECKS_A_MINUTE, createPoliteQueue } from './polite-queue';

describe('asking politely', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('asks one at a time, in order', async () => {
    const ask = createPoliteQueue();
    const finish: (() => void)[] = [];
    const task = vi.fn(() => new Promise<void>((done) => finish.push(done)));
    void ask(task);
    const second = ask(task);
    await vi.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(1);
    finish[0]();
    await vi.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(2);
    finish[1]();
    await second;
  });

  it('leaves half of the 60 a minute the API takes for the open plan', async () => {
    expect(CHECKS_A_MINUTE).toBe(30);
    const ask = createPoliteQueue();
    const task = vi.fn(() => Promise.resolve());
    for (let at = 0; at < 35; at += 1) void ask(task);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(task).toHaveBeenCalledTimes(30);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(task).toHaveBeenCalledTimes(35);
  });

  it('never asks for one that is no longer wanted', async () => {
    const ask = createPoliteQueue();
    let finish!: () => void;
    void ask(() => new Promise<void>((done) => (finish = done)));
    const leaving = new AbortController();
    const task = vi.fn(() => Promise.resolve());
    const dropped = expect(ask(task, leaving.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    const wanted = vi.fn(() => Promise.resolve('asked'));
    const last = ask(wanted);
    leaving.abort();
    finish();
    await dropped;
    await expect(last).resolves.toBe('asked');
    expect(task).not.toHaveBeenCalled();
  });

  it('waits as long as the API says when it is asked too often, then asks once more', async () => {
    const ask = createPoliteQueue();
    const tooMany = Object.assign(
      new ApiError(429, '/api/v1/plan/evaluate', {}),
      { retryAfterSeconds: 7 },
    );
    const task = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(tooMany)
      .mockResolvedValue('answer');
    const behind = vi.fn(() => Promise.resolve());
    const first = ask(task);
    void ask(behind);
    await vi.advanceTimersByTimeAsync(6_900);
    expect(task).toHaveBeenCalledTimes(1);
    expect(behind).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    await expect(first).resolves.toBe('answer');
    expect(behind).toHaveBeenCalledOnce();

    const refused = vi.fn(() => Promise.reject(tooMany));
    const given = expect(ask(refused)).rejects.toBe(tooMany);
    await vi.advanceTimersByTimeAsync(7_000);
    await given;
    expect(refused).toHaveBeenCalledTimes(2);
  });
});
