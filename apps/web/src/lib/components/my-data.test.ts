import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MyData from './MyData.svelte';

/** The site's answer in these pieces, or an error of this number. */
function theSiteSends(...pieces: string[]) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      new ReadableStream({
        start(controller) {
          for (const one of pieces)
            controller.enqueue(new TextEncoder().encode(one));
          controller.close();
        },
      }),
      { headers: { 'content-type': 'application/octet-stream' } },
    ),
  );
}
const press = async (): Promise<void> => {
  render(MyData);
  await fireEvent.click(screen.getByRole('button', { name: /Download/u }));
};

describe('Download all that is yours', () => {
  const saved: { name: string; file: Blob }[] = [];
  beforeEach(() => {
    saved.length = 0;
    let made: Blob;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => {
      made = file as Blob;
      return 'blob:test';
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push({ name: this.download, file: made });
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('saves the file as it came, long numbers and all, under the day’s name', async () => {
    const whole =
      '{"notes": [{"system_id64": 10477373803, "big": 9223372036854775807}],\n"complete": true}\n';
    // The last words come in two pieces.
    theSiteSends(whole.slice(0, 30), whole.slice(30, -9), whole.slice(-9));
    await press();
    expect(
      await screen.findByText(/is ready, less than 0.1 MB/u),
    ).toBeVisible();
    expect(saved).toHaveLength(1);
    expect(saved[0]!.name).toMatch(/^ed-finder-\d{4}-\d\d-\d\d\.json$/u);
    expect(saved[0]!.file.size).toBe(whole.length);
    expect(screen.getByRole('button', { name: /Download/u })).toBeEnabled();
  });

  it('saves nothing of a file that was cut off', async () => {
    theSiteSends('{"notes": [\n{"note": "half');
    await press();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'did not arrive whole, so nothing was saved',
    );
    expect(saved).toHaveLength(0);
  });

  it.each([
    [503, 'Another member is downloading just now'],
    [429, 'Try again in an hour'],
  ])('says why there is none now (%d)', async (status, words) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ detail: 'no' }, { status }),
    );
    await press();
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(saved).toHaveLength(0);
  });

  it('has nothing axe finds wrong', async () => {
    const { container } = render(MyData);
    const { violations } = await axe.run(container, {
      rules: { region: { enabled: false } },
    });
    expect(violations.map(({ id }) => id)).toEqual([]);
  });
});
