import { existsSync, readFileSync } from 'node:fs';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import { ask } from '$lib/components/kit/ask';
import {
  BOXES,
  NEVER_SENT,
  SEND_EXPLORATION,
  SENT_EACH_MINUTE,
  SENT_FOR_HAUL,
  SENT_IF_USED,
} from './plugin-sent';
import PluginKeysPanel from './PluginKeysPanel.svelte';

vi.mock('$lib/components/kit/ask', () => ({ ask: vi.fn() }));
vi.mock('$lib/api/client', () => ({
  getPluginKeys: vi.fn(),
  makePluginKey: vi.fn(),
  renamePluginKey: vi.fn(),
  cancelPluginKey: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const made = {
  plugin_key_id: '00000000-0000-4000-8000-000000000001',
  label: 'gaming PC',
  created_at: '2026-11-28T09:30:00Z',
  last_used_at: null,
  revoked_at: null,
};
const secret = 'edfp_' + 'k'.repeat(43);

function signIn(): void {
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated: true,
    loading: false,
    user: {
      account_id: 'account-one',
      commander_name: 'Test Commander',
      is_owner: false,
    },
    ownerClaimAvailable: false,
    error: null,
  });
}

describe('keys for the EDMC plugin on the Account page', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fakeChanges.begin();
    signIn();
  });
  afterEach(() => cleanup());

  it('offers the plugin to download, with the steps to install it', async () => {
    vi.mocked(api.getPluginKeys).mockResolvedValue([]);
    render(PluginKeysPanel);
    const link = await screen.findByTestId('plugin-download');
    expect(link.getAttribute('href')).toBe('/api/v1/plugin/download');
    expect(link.hasAttribute('download')).toBe(true);
    // A button anyone can see, not a link inside a sentence.
    expect(link).toHaveTextContent('Download the EDMC plugin');
    expect(link).toHaveClass('primary-button');
    expect(
      screen.getByTestId('plugin-steps').querySelectorAll('li'),
    ).toHaveLength(4);
    // With no key yet they are open: this is what to do next.
    await waitFor(() =>
      expect(screen.getByTestId('plugin-steps')).toBeVisible(),
    );
  });

  it('is of use to who has never seen EDMC, and has them tick before they send the past', async () => {
    vi.mocked(api.getPluginKeys).mockResolvedValue([]);
    render(PluginKeysPanel);
    await screen.findByText('You have no keys yet.');
    const steps = [
      ...screen.getByTestId('plugin-steps').querySelectorAll('li'),
    ];
    expect(
      within(steps[0]).getByRole('link', { name: 'Get it from its makers' }),
    ).toHaveAttribute(
      'href',
      'https://github.com/EDCD/EDMarketConnector/releases/latest',
    );
    // Sent before it is ticked, nothing of what they flew goes along.
    const at = (words: string) =>
      steps.findIndex((step) =>
        step.textContent?.replace(/\s+/gu, ' ').includes(words),
      );
    expect(at(SEND_EXPLORATION.name)).toBeGreaterThan(0);
    expect(at('Send past journals')).toBeGreaterThan(at(SEND_EXPLORATION.name));
    // There is nothing to update yet.
    expect(screen.getByText('How to install it')).toBeVisible();
    expect(screen.queryByTestId('plugin-update-steps')).toBeNull();
  });

  it('says how to put a newer one in place, in the words of EDMC and of the plugin’s README', async () => {
    vi.mocked(api.getPluginKeys).mockResolvedValue([made]);
    render(PluginKeysPanel);
    await screen.findByText('gaming PC');
    await fireEvent.click(screen.getByText('How to install and update it'));
    const steps = within(
      screen.getByRole('list', { name: 'To update, on each PC' }),
    ).getAllByRole('listitem');
    expect(steps).toHaveLength(3);
    // What goes wrong: a folder in a folder, EDMC still on, the old one's files.
    expect(steps[0]).toHaveTextContent('take the inner EDFinder folder');
    expect(steps[1]).toHaveTextContent('Then close EDMC: File, Exit.');
    expect(steps[2]).toHaveTextContent(
      /^Delete the old EDFinder folder there.*Your key is kept\.$/u,
    );
    const readme = readFileSync('../edmc-plugin/EDFinder/README.md', 'utf8');
    for (const list of ['plugin-steps', 'plugin-update-steps'])
      expect(screen.getByTestId(list)).toHaveTextContent('Open Plugins Folder');
    expect(readme.match(/\*\*Open Plugins Folder\*\*/gu)).toHaveLength(2);
  });

  it('says all that is sent behind one key, with the tracker and its picture', async () => {
    vi.mocked(api.getPluginKeys).mockResolvedValue([made]);
    render(PluginKeysPanel);
    const open = await screen.findByRole('button', { name: 'What is sent' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await fireEvent.click(open);
    const panel = screen.getByRole('dialog', { name: /What is sent/u });
    expect(panel).toBeVisible();
    const picture = within(panel).getByRole('img', { name: /tracker/iu });
    const source = picture.getAttribute('src') ?? '';
    expect(source).toMatch(/\/assets\/plugin-tracker\.webp$/u);
    expect(
      existsSync(`static${source.slice(source.indexOf('/assets/'))}`),
    ).toBe(true);
    for (const words of [
      "Press Show tracker in EDMC's window. It needs plugin 0.9.0 or newer, and the game in Borderless.",
      "Your credits and your carrier's bank balance never leave your PC from version 0.8.1 on.",
      'whether anyone has walked on a planet you scan',
      'To stop one, untick it and press Save or OK.',
    ])
      expect(panel).toHaveTextContent(words);
    for (const box of BOXES) expect(panel).toHaveTextContent(box.sent);
    for (const row of [...SENT_FOR_HAUL, SENT_EACH_MINUTE, ...SENT_IF_USED])
      expect(panel).toHaveTextContent(`${row.when} ${row.what}`);
    await fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(open).toHaveFocus();
  });

  it("says of what is sent the same as the plugin's own README", () => {
    const readme = readFileSync(
      '../edmc-plugin/EDFinder/README.md',
      'utf8',
    ).replace(/\r/gu, '');
    const [, part] = readme.split('\n## What it sends\n');
    const rows = [...part.matchAll(/^\| (.+?) \| (.+?) \|$/gmu)]
      .map(([, when, what]) => ({ when, what }))
      .slice(1); // The heading.
    expect(rows.length).toBeGreaterThan(5);
    expect(SENT_FOR_HAUL).toEqual(rows);
    const flat = readme.replace(/\s+/gu, ' ');
    expect(flat).toContain(`**Never sent:** ${NEVER_SENT}`);
    // Skip is kept by the site; the rest of what a target is asked for is not.
    expect(flat).toContain(
      'ED-Finder keeps none of it. When you press **Skip**: that system and its planets. ED-Finder keeps those as skipped, for a year at most, until you put them back on the page.',
    );
    expect(SENT_IF_USED.map((row) => row.when)).toContain(
      'You press Skip on a target in EDMC',
    );
    // The boxes by the words they have in EDMC's settings.
    for (const { name } of BOXES) expect(flat).toContain(`Tick **${name}**`);
  });

  it('folds the steps away for a member who has a key', async () => {
    vi.mocked(api.getPluginKeys).mockResolvedValue([made]);
    render(PluginKeysPanel);
    expect(await screen.findByText('gaming PC')).toBeTruthy();
    expect(screen.getByTestId('plugin-steps')).not.toBeVisible();
    // Downloading it again is not folded away, nor what each box sends.
    expect(screen.getByTestId('plugin-download')).toBeVisible();
    expect(screen.getByText(/All are off until you tick them/u)).toBeVisible();
    const boxes = screen.getByRole('list', {
      name: 'Three boxes you can tick',
    });
    expect(boxes).toBeVisible();
    expect(
      within(boxes)
        .getAllByRole('listitem')
        .map((item) => item.querySelector('strong')!.textContent),
    ).toEqual(BOXES.map((box) => box.name));
    await fireEvent.click(screen.getByText('How to install and update it'));
    expect(screen.getByTestId('plugin-steps')).toBeVisible();
  });

  it('shows a new key once, then lists it by name only', async () => {
    vi.mocked(api.getPluginKeys)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([made]);
    vi.mocked(api.makePluginKey).mockResolvedValue({ key: made, secret });
    render(PluginKeysPanel);
    expect(await screen.findByText('You have no keys yet.')).toBeTruthy();

    await fireEvent.input(screen.getByLabelText('Name for the new key'), {
      target: { value: ' gaming PC ' },
    });
    await fireEvent.click(screen.getByTestId('make-plugin-key'));
    expect(api.makePluginKey).toHaveBeenCalledWith('gaming PC');
    expect((await screen.findByTestId('plugin-key-secret')).textContent).toBe(
      secret,
    );
    expect(await screen.findByText('gaming PC')).toBeTruthy();
    // The steps the member is following stay open under them.
    expect(screen.getByTestId('plugin-steps')).toBeVisible();

    await fireEvent.click(screen.getByText('I have copied it'));
    expect(screen.queryByTestId('plugin-key-secret')).toBeNull();
    expect(document.body.textContent).not.toContain(secret);
  });

  it('says beside the grey Make a key what is missing, in a box that is empty', async () => {
    vi.mocked(api.getPluginKeys).mockResolvedValue([]);
    render(PluginKeysPanel);
    await screen.findByText('You have no keys yet.');
    const box = screen.getByLabelText<HTMLInputElement>('Name for the new key');
    const key = screen.getByTestId('make-plugin-key');
    // No grey example in the box: it looked filled in.
    expect(box.value).toBe('');
    expect(box.placeholder).toBe('');
    expect(key).toBeDisabled();
    expect(key).toHaveAccessibleDescription(
      'Type a name for this PC first, for example “gaming PC”.',
    );
    expect(screen.getByTestId('plugin-key-why')).toBeVisible();

    await fireEvent.input(box, { target: { value: 'laptop' } });
    expect(key).toBeEnabled();
    expect(screen.queryByTestId('plugin-key-why')).toBeNull();
    expect(key).not.toHaveAccessibleDescription();
  });

  it('asks for a fresh sign-in when the site wants one', async () => {
    vi.mocked(api.getPluginKeys).mockResolvedValue([]);
    vi.mocked(api.makePluginKey).mockRejectedValue(
      new ApiError(403, '/api/v1/plugin/keys', {
        detail: 'Sign in again to make a key',
      }),
    );
    render(PluginKeysPanel);
    await screen.findByText('You have no keys yet.');
    await fireEvent.input(screen.getByLabelText('Name for the new key'), {
      target: { value: 'laptop' },
    });
    await fireEvent.click(screen.getByTestId('make-plugin-key'));
    expect(
      (await screen.findByTestId('plugin-keys-problem')).textContent,
    ).toContain('needs a fresh sign-in');
    expect(screen.queryByTestId('plugin-key-secret')).toBeNull();
  });

  it('gives a key another name, and an answer from before does not take it back', async () => {
    let late: (keys: api.PluginKey[]) => void = () => {};
    vi.mocked(api.getPluginKeys)
      .mockResolvedValueOnce([made])
      .mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    vi.mocked(api.renamePluginKey)
      .mockRejectedValueOnce(
        new ApiError(404, '/api/v1/plugin/keys', { detail: 'No such key' }),
      )
      .mockResolvedValueOnce({ ...made, label: 'laptop' });
    render(PluginKeysPanel);
    await screen.findByTestId('your-pc');
    fakeChanges.say('pcs');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Rename gaming PC' }),
    );
    const box = screen.getByLabelText<HTMLInputElement>(/^Name of this PC/u);
    await fireEvent.input(box, { target: { value: 'laptop' } });
    await fireEvent.submit(box.form!);
    expect(await screen.findByText('No such key')).toBeVisible();
    await fireEvent.submit(box.form!);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Rename laptop' }),
      ).toHaveFocus(),
    );
    expect(api.renamePluginKey).toHaveBeenLastCalledWith(
      made.plugin_key_id,
      'laptop',
    );
    expect(api.getPluginKeys).toHaveBeenCalledTimes(2);
    late([made]);
    // Long enough for it to be read, and for the page to change.
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.getByTestId('your-pc')).toHaveTextContent('laptop');
    expect(screen.getByTestId('your-pc')).not.toHaveTextContent('gaming PC');
  });

  it('cancels a key only after the member says yes', async () => {
    vi.mocked(api.getPluginKeys)
      .mockResolvedValueOnce([made])
      .mockResolvedValueOnce([]);
    vi.mocked(api.cancelPluginKey).mockResolvedValue();
    vi.mocked(ask).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(PluginKeysPanel);
    const button = await screen.findByTestId(
      `cancel-plugin-key-${made.plugin_key_id}`,
    );

    await fireEvent.click(button);
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: `Cancel the key “${made.label}”?`,
        yes: 'Cancel the key',
      }),
    );
    expect(api.cancelPluginKey).not.toHaveBeenCalled();

    await fireEvent.click(button);
    await waitFor(() =>
      expect(api.cancelPluginKey).toHaveBeenCalledWith(made.plugin_key_id),
    );
    expect(await screen.findByText('You have no keys yet.')).toBeTruthy();
  });

  it('asks again when a PC of theirs has been heard, and keeps what it has', async () => {
    const heard = {
      ...made,
      last_used_at: new Date().toISOString(),
      commanders: [
        { name: 'Test Commander One', game_at: new Date().toISOString() },
      ],
    };
    vi.mocked(api.getPluginKeys)
      .mockResolvedValueOnce([made])
      .mockResolvedValueOnce([heard])
      .mockRejectedValue(new Error('no connection'));
    render(PluginKeysPanel);
    expect(await screen.findByTestId('your-pc')).toHaveTextContent(
      'Not used yet',
    );
    fakeChanges.say('pcs');
    await waitFor(() =>
      expect(screen.getByTestId('your-pc')).toHaveTextContent(
        'Test Commander One',
      ),
    );
    fakeChanges.say('pcs');
    await waitFor(() => expect(api.getPluginKeys).toHaveBeenCalledTimes(3));
    expect(screen.getByTestId('your-pc')).toHaveTextContent('In touch');
    expect(screen.queryByTestId('plugin-keys-problem')).toBeNull();
  });

  it('does not ask while it is folded away, and does when it is opened', async () => {
    vi.mocked(api.getPluginKeys).mockResolvedValue([made]);
    const fold = document.body.appendChild(document.createElement('details'));
    render(PluginKeysPanel, { target: fold });
    await screen.findByText('gaming PC');
    fakeChanges.say('pcs');
    expect(api.getPluginKeys).toHaveBeenCalledTimes(1);
    fold.open = true;
    await fireEvent(fold, new Event('toggle'));
    await waitFor(() => expect(api.getPluginKeys).toHaveBeenCalledTimes(2));
    fold.remove();
  });

  it('says so plainly when the site is not ready for keys yet', async () => {
    vi.mocked(api.getPluginKeys).mockRejectedValue(
      new ApiError(503, '/api/v1/plugin/keys', {
        detail: 'Plugin keys are not ready on this site yet.',
      }),
    );
    render(PluginKeysPanel);
    expect(await screen.findByTestId('plugin-keys-not-ready')).toBeTruthy();
    expect(screen.queryByTestId('make-plugin-key')).toBeNull();
  });
});
