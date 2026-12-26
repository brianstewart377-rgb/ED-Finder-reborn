import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginKey } from '$lib/api/plugin';
import { SEND_EXPLORATION } from '$lib/components/plugin-sent';
import YourPcs from './YourPcs.svelte';
import { called, silentLine } from './who-sends';
import { pcOf, tooOld } from './your-pcs';

const NOW = new Date('2026-12-24T10:00:00Z');
const at = (clock: string, day = 24): string => `2026-12-${day}T${clock}:00Z`;

const gaming: PluginKey = {
  plugin_key_id: '00000000-0000-4000-8000-000000000001',
  label: 'gaming PC',
  created_at: '2026-11-28T09:30:00Z',
  last_used_at: at('09:57'),
  plugin_version: '0.13.1',
  commanders: [
    {
      name: 'Test Commander One',
      game_at: at('09:55'),
      explored_at: at('09:41'),
      sends_no_exploration: false,
    },
  ],
};
const laptop: PluginKey = {
  ...gaming,
  plugin_key_id: '00000000-0000-4000-8000-000000000002',
  label: 'the laptop',
  plugin_version: '0.5.0',
  newer_version: '0.13.1',
  commanders: [
    {
      name: 'Test Commander Two',
      game_at: at('09:50'),
      explored_at: null,
      sends_no_exploration: true,
    },
    {
      name: 'Test Commander One',
      game_at: at('21:05', 23),
      explored_at: null,
      sends_no_exploration: false,
    },
  ],
};

describe('what is said of a PC', () => {
  it('says when it was last in touch, and whether the game was heard', () => {
    const said = (key: Partial<PluginKey>) => {
      const { badge, inTouch, touch, nobody } = pcOf(
        { ...gaming, ...key },
        NOW,
      );
      return [badge, inTouch, touch, nobody];
    };
    expect(said({})).toEqual([
      'In touch',
      true,
      'Heard in the last 5 minutes.',
      null,
    ]);
    // The site knows who is in the game, whatever else has come from there.
    expect(
      said({ playing: ['Test Commander One'], commanders: [] }).slice(0, 3),
    ).toEqual([
      'Playing now',
      true,
      'Test Commander One is playing there now.',
    ]);
    expect(
      said({ playing: ['Test Commander One', 'Test Commander Two'] })[2],
    ).toBe('Test Commander One and Test Commander Two are playing there now.');
    // It has only asked for stops since: no game is on there.
    expect(said({ commanders: laptop.commanders!.slice(1) })).toEqual([
      'In touch',
      true,
      'EDMC is open there, no game heard since 21:05 yesterday.',
      null,
    ]);
    expect(said({ last_used_at: at('07:00') })).toEqual([
      'Silent',
      false,
      'Last in touch 3 hours ago.',
      null,
    ]);
    // Before the site began to note any of it, and never.
    expect(said({ commanders: [] })).toEqual([
      'In touch',
      true,
      'Heard in the last 5 minutes.',
      expect.stringContaining('not yet known'),
    ]);
    expect(said({ last_used_at: null, commanders: [] })).toEqual([
      'Not used yet',
      false,
      expect.stringContaining('Paste its key into EDMC on that PC.'),
      null,
    ]);
  });

  it('knows which plugins cannot send exploration at all', () => {
    const old = (plugin_version: string | null) =>
      tooOld({ ...gaming, plugin_version, newer_version: '0.13.1' });
    expect(['0.1.0', '0.5.0', '0.6.0', '0.13.0', null].map(old)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it('says that exploration is not sent only where the site knows it', () => {
    const words = (explored_at: string | null, sends_no_exploration: boolean) =>
      pcOf(
        {
          ...gaming,
          commanders: [
            { ...gaming.commanders![0]!, explored_at, sends_no_exploration },
          ],
        },
        NOW,
      ).commanders[0]!.exploration;
    expect(words(null, false)).toEqual({ words: 'not yet known', off: false });
    expect(words(null, true)).toEqual({ words: 'not sent', off: true });
    expect(words(at('09:41'), false)).toEqual({
      words: '09:41 today',
      off: false,
    });
    expect(words(at('12:30', 20), true)).toEqual({
      words: 'none since 20 Dec 2026, 12:30',
      off: true,
    });
  });
});

describe('a PC in a sentence', () => {
  it('is called by the name of its key', () => {
    expect(
      ['laptop', 'the laptop', 'my laptop', 'an old one', 'Laptop', 'PC 2'].map(
        (label) => called(label),
      ),
    ).toEqual([
      'the laptop',
      'the laptop',
      'my laptop',
      'an old one',
      'Laptop',
      'PC 2',
    ]);
    expect(silentLine([laptop])).toBe('The laptop sends no exploration.');
    expect(silentLine([gaming, laptop])).toBe(
      'The gaming PC and the laptop send no exploration.',
    );
  });
});

describe('a PC named after a commander', () => {
  const commanders = ['Test Commander One', 'Second Pilot'];
  const line = (label: string) =>
    silentLine([{ ...laptop, label }], commanders);

  it('is said to be a PC, however much of the name it has', () => {
    for (const label of [
      'Test Commander One',
      'test commander one',
      'Test Commander',
      'TEST',
      'second',
    ])
      expect(line(label)).toBe(`The PC called ${label} sends no exploration.`);
    expect(silentLine([{ ...laptop, label: 'Test' }, gaming], commanders)).toBe(
      'The PC called Test and the gaming PC send no exploration.',
    );
  });

  it('is not taken for one by a few letters, or a word further on', () => {
    expect(line('Tes')).toBe('Tes sends no exploration.');
    expect(line('pilot')).toBe('The pilot sends no exploration.');
    expect(line('Test PC')).toBe('Test PC sends no exploration.');
    expect(line('laptop')).toBe('The laptop sends no exploration.');
  });
});

describe('Your PCs', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const show = () => {
    const oncancel = vi.fn();
    const onrename = vi.fn<
      (key: PluginKey, name: string) => Promise<string | null>
    >(async () => null);
    render(YourPcs, {
      keys: [gaming, laptop],
      busy: null,
      oncancel,
      onrename,
    });
    const [first, second] = within(
      screen.getByRole('list', { name: 'Your PCs' }),
    ).getAllByTestId('your-pc');
    return { first: first!, second: second!, oncancel, onrename };
  };

  it('has a card for each, with who is played there and what came', async () => {
    const { first, second, oncancel } = show();
    expect(first).toHaveTextContent(
      /gaming PC Rename In touch.*Heard in the last 5 minutes\. Plugin 0\.13\.1\./u,
    );
    expect(first).toHaveTextContent(
      'Test Commander One From the game 09:55 today Exploration 09:41 today',
    );
    expect(first).not.toHaveTextContent('is out');
    expect(within(first).queryByRole('button', { name: /Turn it on/u })).toBe(
      null,
    );
    expect(second).toHaveTextContent(
      /Plugin 0\.5\.0\. 0\.13\.1 is out: download it/u,
    );
    expect(
      within(second).getByRole('link', { name: 'download it' }),
    ).toHaveAttribute('href', '/api/v1/plugin/download');
    expect(second).toHaveTextContent(
      'Test Commander Two From the game 09:50 today Exploration not sent Turn it on',
    );
    expect(second).toHaveTextContent(
      '21:05 yesterday Exploration not yet known',
    );
    await fireEvent.click(
      within(second).getByRole('button', {
        name: 'Cancel its key: the laptop',
      }),
    );
    expect(oncancel).toHaveBeenCalledWith(laptop);
  });

  it('gives a PC another name with the keyboard, and the key stays', async () => {
    const { second, onrename } = show();
    const open = async () => {
      await fireEvent.click(
        within(second).getByRole('button', { name: 'Rename the laptop' }),
      );
      return within(second).getByLabelText<HTMLInputElement>(
        /^Name of this PC/u,
      );
    };
    const back = () =>
      waitFor(() =>
        expect(
          within(second).getByRole('button', { name: 'Rename the laptop' }),
        ).toHaveFocus(),
      );
    let box = await open();
    expect(box).toHaveFocus();
    expect(box).toHaveValue('the laptop');
    expect(box).toHaveAttribute('maxlength', '60');
    expect(second).toHaveTextContent(
      'The key stays the same: nothing to paste again.',
    );
    // The page's own main part is not here.
    const { violations } = await axe.run(second, {
      rules: { region: { enabled: false } },
    });
    expect(violations).toEqual([]);

    // Escape leaves it as it was, and so does the button beside it.
    await fireEvent.input(box, { target: { value: 'something else' } });
    await fireEvent.keyDown(box, { key: 'Escape' });
    await back();
    box = await open();
    expect(box).toHaveValue('the laptop');
    await fireEvent.click(
      within(second).getByRole('button', { name: 'Leave it' }),
    );
    await back();
    // The same name is no change, and none at all is no name.
    box = await open();
    await fireEvent.input(box, { target: { value: '  ' } });
    expect(within(second).getByRole('button', { name: 'Save' })).toBeDisabled();
    await fireEvent.input(box, { target: { value: ' the laptop ' } });
    await fireEvent.submit(box.form!);
    await back();
    expect(onrename).not.toHaveBeenCalled();

    // What is wrong with it is said there, with what was typed.
    onrename.mockResolvedValueOnce(
      'A key’s name can be at most 60 characters.',
    );
    box = await open();
    await fireEvent.input(box, { target: { value: ' laptop, upstairs ' } });
    await fireEvent.submit(box.form!);
    expect(await within(second).findByRole('alert')).toHaveTextContent(
      'at most 60 characters',
    );
    expect(box).toHaveValue(' laptop, upstairs ');
    await fireEvent.submit(box.form!);
    await back();
    expect(onrename).toHaveBeenLastCalledWith(laptop, 'laptop, upstairs');
  });

  it('says how to turn it on, on that very PC', async () => {
    const { second } = show();
    const key = within(second).getByRole('button', {
      name: 'Turn it on for the laptop',
    });
    await fireEvent.click(key);
    const panel = screen.getByRole('dialog', {
      name: /Send your exploration/u,
    });
    expect(panel).toBeVisible();
    expect(
      within(panel)
        .getAllByRole('listitem')
        .map((step) => step.textContent!.replace(/\s+/gu, ' ').trim()),
    ).toEqual([
      'On the laptop, in EDMC, open File, Settings, and the ED-Finder tab.',
      `Tick ${SEND_EXPLORATION.name} and press Save or OK.`,
      'In EDMC’s main window press Send past journals.',
    ]);
    expect(panel).toHaveTextContent(
      'The plugin there is 0.5.0, and it cannot send exploration. First download 0.13.1, put it in place of the old one',
    );
    await fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(panel).not.toBeVisible();
    expect(key).toHaveFocus();
  });
});
