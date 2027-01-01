import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/svelte-query';
import { tick } from 'svelte';
import * as api from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth, type AuthState } from '$lib/auth/auth';
import { JOURNAL_PARSER_VERSION } from '@ed-finder/planner-core/journal';
import { streamJournals } from '$lib/journal/parse';
import {
  uploadJournalBatches,
  type CommittedBatch,
  type UploadResult,
} from '$lib/journal/uploader';
import JournalAccountPanel from './JournalAccountPanelTestHost.svelte';

vi.mock('$lib/api/client', () => ({
  getVerifiedCommanders: vi.fn(),
  importVerifiedJournals: vi.fn(),
  getFilesToSendAgain: vi.fn(),
}));
vi.mock('$lib/journal/parse', () => ({ streamJournals: vi.fn() }));
vi.mock('$lib/journal/uploader', () => ({ uploadJournalBatches: vi.fn() }));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const hash = 'a'.repeat(64);
const saved: api.V3VerifiedImportReceipt = {
  import_ids: ['original-import'],
  files_admitted: 1,
  files_skipped: 0,
  events_inserted: 2,
  duplicates_skipped: 0,
  events_filled: 0,
  held_files: [{ name: 'another.log', reason: 'commander_not_linked' }],
};

function result(over: Partial<UploadResult> = {}): UploadResult {
  return {
    receipt: saved,
    held: [],
    committedShas: [hash],
    failed: [],
    ...over,
  };
}

/** Drive the panel's upload path: emit the given committed batches, then resolve. */
function mockUpload(res: UploadResult, batches: CommittedBatch[] = []) {
  vi.mocked(uploadJournalBatches).mockImplementation(
    async (_source, _submit, options) => {
      for (const batch of batches) options.onBatchCommitted?.(batch);
      return res;
    },
  );
}

async function selectFile() {
  await screen.findByText(/F123/);
  await fireEvent.change(screen.getByLabelText('Choose journal files'), {
    target: { files: [new File(['journal'], 'mine.log')] },
  });
}

describe('private journal import', () => {
  beforeEach(() => {
    vi.resetAllMocks();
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
    vi.mocked(api.getVerifiedCommanders).mockResolvedValue([
      {
        commander_id: 'commander',
        commander_name: 'Test Commander',
        journal_fid: 'F123',
        verified_at: '2026-01-01T00:00:00Z',
      },
    ]);
    vi.mocked(api.getFilesToSendAgain).mockResolvedValue(0);
    vi.mocked(api.importVerifiedJournals).mockResolvedValue(saved);
    vi.mocked(streamJournals).mockReturnValue(
      (async function* () {})() as unknown as AsyncIterable<never>,
    );
    mockUpload(result());
  });
  afterEach(cleanup);

  it('asks nothing about sharing, and reports held files alongside successful imports', async () => {
    render(JournalAccountPanel);
    // The box did nothing since November, so it is gone.
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText(/sharing|share/i)).not.toBeInTheDocument();
    await selectFile();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Import journals' }),
    );
    await screen.findByText(/2 new entries\./);
    expect(
      screen.getByText(
        'another.log: it is from a commander you have not linked',
      ),
    ).toBeInTheDocument();
  });

  it('says what is missing while Import journals is grey, and "Ready" only with a file chosen', async () => {
    render(JournalAccountPanel);
    const status = screen.getByTestId('journal-import-status');
    const key = screen.getByRole('button', { name: 'Import journals' });
    await vi.waitFor(() =>
      expect(status).toHaveTextContent(/^Choose your journal files first\.$/u),
    );
    expect(key).toBeDisabled();
    expect(screen.queryByText(/Ready to import/u)).toBeNull();
    await selectFile();
    expect(status).toHaveTextContent(/^Ready to import your journals$/u);
    expect(key).toBeEnabled();
  });

  it('aborts work on account-panel removal and ignores a late response', async () => {
    let complete!: (value: UploadResult) => void;
    let seen!: AbortSignal;
    vi.mocked(uploadJournalBatches).mockImplementation(
      (_source, _submit, options) => {
        seen = options.signal!;
        return new Promise((resolve) => {
          complete = resolve;
        });
      },
    );
    const panel = render(JournalAccountPanel);
    await selectFile();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Import journals' }),
    );
    await waitFor(() => expect(uploadJournalBatches).toHaveBeenCalledOnce());
    panel.unmount();
    expect(seen.aborted).toBe(true);
    complete(result());
    await Promise.resolve();
    // It asked for the commanders when it opened, and not again.
    expect(api.getVerifiedCommanders).toHaveBeenCalledOnce();
  });

  it('says so when the commanders cannot be loaded, and tries again', async () => {
    vi.mocked(api.getVerifiedCommanders).mockRejectedValueOnce(
      new Error('offline'),
    );
    render(JournalAccountPanel);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your commanders could not be looked up just now.',
    );
    // Who they are is not known, so nothing is said of signing in again.
    expect(screen.queryByText(/Sign in again/)).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(/F123/);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a recovery message without exposing raw import errors', async () => {
    vi.mocked(uploadJournalBatches).mockRejectedValue(
      new Error('Worker failed to load: 415'),
    );
    render(JournalAccountPanel);
    await selectFile();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Import journals' }),
    );
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'It broke off. What was sent is kept. Press Import journals again in a minute.',
      ),
    );
    // That key is the way on. Another one beside the words did something else.
    expect(
      screen.queryByRole('button', { name: 'Try again' }),
    ).not.toBeInTheDocument();
    mockUpload(result());
    await fireEvent.click(
      screen.getByRole('button', { name: 'Import journals' }),
    );
    await screen.findByText('Import finished');
    expect(uploadJournalBatches).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each(['complete', 'partial', 'cancelled', 'interrupted'] as const)(
    'has who was first asked again after saved batches when an import is %s',
    async (outcome) => {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const invalidate = vi.spyOn(client, 'invalidateQueries');
      let importSignal: AbortSignal | undefined;
      vi.mocked(uploadJournalBatches).mockImplementation(
        async (_source, _submit, options) => {
          importSignal = options.signal;
          options.onBatchCommitted?.({
            shas: [hash],
            importIds: ['original-import'],
          });
          if (outcome === 'interrupted') throw new Error('connection lost');
          if (outcome === 'cancelled') {
            await tick();
            await fireEvent.click(
              screen.getByRole('button', { name: 'Stop import' }),
            );
          }
          return result(
            outcome === 'partial'
              ? { failed: [{ files: ['retry.log'], reason: 'offline' }] }
              : {},
          );
        },
      );
      render(JournalAccountPanel, { props: { client } });
      await selectFile();
      await fireEvent.click(
        screen.getByRole('button', { name: 'Import journals' }),
      );
      await waitFor(() =>
        expect(invalidate).toHaveBeenCalledWith({
          queryKey: [...queryKeys.auth(), 'account-one', 'journal-firsts'],
        }),
      );
      if (outcome === 'cancelled') {
        expect(importSignal?.aborted).toBe(true);
        expect(
          screen.getByText(
            'Stopped. What was sent is kept. To go on, press Import journals again.',
          ),
        ).toBeInTheDocument();
      }
    },
  );

  it.each([
    [
      { events_inserted: 1, duplicates_skipped: 1, events_filled: 1 },
      '1 new entry. 1 says what another says already. 1 older entry has more in it now.',
    ],
    [
      { events_inserted: 28_000, duplicates_skipped: 1_900, events_filled: 0 },
      // Some lines are kept once, also of an account that had none before.
      '28,000 new entries. 1,900 say what others say already.',
    ],
  ])('says what came of an import: %o', async (came, words) => {
    mockUpload(result({ receipt: { ...saved, ...came } }));
    render(JournalAccountPanel);
    await selectFile();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Import journals' }),
    );
    const said = await screen.findByText(/new entr/u);
    expect(said.textContent!.replace(/\s+/gu, ' ').trim()).toBe(words);
  });

  it('asks for old journals once more, says what they gained, and then stops asking', async () => {
    vi.mocked(api.getFilesToSendAgain)
      .mockResolvedValueOnce(1312)
      .mockResolvedValueOnce(0);
    mockUpload(
      result({
        receipt: {
          ...saved,
          events_inserted: 0,
          files_admitted: 0,
          files_skipped: 1312,
          events_filled: 90,
        },
      }),
      [{ shas: [hash], importIds: ['original-import'] }],
    );
    render(JournalAccountPanel);
    await screen.findByText(/send your 1,312 older files once more/);
    await selectFile();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Import journals' }),
    );
    await screen.findByText(/90 older entries have more in them now/);
    await waitFor(() =>
      expect(screen.queryByText(/once more/)).not.toBeInTheDocument(),
    );
    expect(vi.mocked(uploadJournalBatches).mock.calls[0][2].parserVersion).toBe(
      JOURNAL_PARSER_VERSION,
    );
  });

  it('asks for one old file as one', async () => {
    vi.mocked(api.getFilesToSendAgain).mockResolvedValue(1);
    render(JournalAccountPanel);
    await screen.findByText(/send your older file once more/);
  });

  describe('hiding the note about older files', () => {
    const hide = () => screen.findByRole('button', { name: 'Hide this' });
    const back = () =>
      screen.findByRole('button', {
        name: 'Show the note about your 1,312 older files',
      });
    const as = (account_id: string) =>
      (auth as typeof auth & { set: (value: AuthState) => void }).set({
        authenticated: true,
        loading: false,
        user: { account_id, commander_name: 'Test Commander', is_owner: false },
        ownerClaimAvailable: false,
        error: null,
      });
    beforeEach(() => {
      localStorage.clear();
      vi.mocked(api.getFilesToSendAgain).mockResolvedValue(1312);
    });

    it('stays hidden on the next visit, and comes back when asked for', async () => {
      const visit = render(JournalAccountPanel);
      await fireEvent.click(await hide());
      expect(screen.queryByText(/once more/)).not.toBeInTheDocument();
      // The keyboard is left on the way back, not at the top of the page.
      expect(await back()).toHaveFocus();
      visit.unmount();

      const again = render(JournalAccountPanel);
      await fireEvent.click(await back());
      expect(screen.getByText(/once more/)).toBeInTheDocument();
      expect(await hide()).toHaveFocus();
      again.unmount();

      render(JournalAccountPanel);
      await hide();
    });

    it('is hidden for the one who hid it, and not for another in this browser', async () => {
      render(JournalAccountPanel);
      await fireEvent.click(await hide());
      as('account-two');
      await hide();
      as('account-one');
      await back();
    });

    it('is not there when there is nothing to send again', async () => {
      const visit = render(JournalAccountPanel);
      await fireEvent.click(await hide());
      visit.unmount();
      vi.mocked(api.getFilesToSendAgain).mockResolvedValue(0);
      render(JournalAccountPanel);
      await screen.findByText(/F123/);
      expect(
        screen.queryByRole('button', { name: /older file/ }),
      ).not.toBeInTheDocument();
    });
  });

  it.each([
    ['there is nothing to add', () => Promise.resolve(0)],
    ['it cannot be asked', () => Promise.reject(new Error('offline'))],
  ])('says nothing of old journals when %s', async (_why, answer) => {
    vi.mocked(api.getFilesToSendAgain).mockImplementation(answer);
    render(JournalAccountPanel);
    await screen.findByText(/F123/);
    expect(api.getFilesToSendAgain).toHaveBeenCalledOnce();
    expect(screen.queryByText(/once more/)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(/more in them/)).not.toBeInTheDocument();
  });

  it('reports a batch that needs a retry without losing saved work', async () => {
    mockUpload(
      result({
        committedShas: [hash],
        failed: [{ files: ['bad.log'], reason: 'API 413' }],
        held: [{ name: 'bad.log', reason: 'not_arrived' }],
      }),
    );
    render(JournalAccountPanel);
    await selectFile();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Import journals' }),
    );
    await screen.findByText(/^Not all of it arrived/);
    expect(screen.getByText(/bad.log: it did not arrive/)).toBeInTheDocument();
  });

  it('explains why nothing was imported when every file is held', async () => {
    mockUpload(
      result({
        receipt: {
          import_ids: [],
          files_admitted: 0,
          files_skipped: 0,
          events_inserted: 0,
          duplicates_skipped: 0,
          events_filled: 0,
          held_files: [],
        },
        committedShas: [],
        held: [
          {
            name: 'huge.log',
            reason: 'too_big',
          },
          {
            name: 'nocmdr.log',
            reason: 'unclear_commander',
          },
          {
            name: 'empty.log',
            reason: 'nothing_to_keep',
          },
        ],
      }),
    );
    render(JournalAccountPanel);
    await selectFile();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Import journals' }),
    );
    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(
        '1 file: it is too big. 1 file: it does not say which commander it is from. 1 file: there is nothing in it that ED-Finder keeps.',
      );
    });
    expect(screen.queryByText(/new entries/)).not.toBeInTheDocument();
  });

  it('says once why the only file was left out', async () => {
    mockUpload(
      result({
        committedShas: [],
        held: [{ name: 'notes.log', reason: 'nothing_to_keep' }],
      }),
    );
    render(JournalAccountPanel);
    await selectFile();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Import journals' }),
    );
    await screen.findByText('Nothing was imported');
    expect(screen.getAllByText(/nothing in it that ED-Finder keeps/)).toEqual([
      screen.getByText(/^notes\.log: /),
    ]);
    expect(screen.queryByText(/new entries/)).not.toBeInTheDocument();
  });
});
