import { describe, expect, it } from 'vitest';
import type { EconomyNoteV1 } from '$lib/api';
import { groupEconomyNotes } from './economy-presentation';

// Messages are the engine's own (apps/api/src/cpe/economy.py).
function note(
  code: string,
  message: string,
  body_ref: string | null = null,
  site_id: string | null = null,
): EconomyNoteV1 {
  return { code, site_id, body_ref, message };
}

describe('groupEconomyNotes', () => {
  it('gives nothing for no notes', () => {
    expect(groupEconomyNotes([])).toEqual({
      listed: [],
      unknown: [],
      unknownTotal: 0,
    });
  });

  it('counts each "not known" message once, in first-seen order', () => {
    const grouped = groupEconomyNotes([
      note(
        'unknown_reserve',
        'System reserve is unknown; no resource modifier applied.',
      ),
      note(
        'unknown_volcanism',
        'Volcanism is unknown; no volcanism modifier applied.',
        '1',
      ),
      note(
        'unknown_tidal_lock',
        'Tidal lock is unknown; treated as false.',
        '1',
      ),
      note(
        'unknown_volcanism',
        'Volcanism is unknown; no volcanism modifier applied.',
        '2',
      ),
    ]);
    expect(grouped.unknown).toEqual([
      {
        message: 'System reserve is unknown; no resource modifier applied.',
        count: 1,
      },
      {
        message: 'Volcanism is unknown; no volcanism modifier applied.',
        count: 2,
      },
      { message: 'Tidal lock is unknown; treated as false.', count: 1 },
    ]);
    expect(grouped.unknownTotal).toBe(4);
    expect(grouped.listed).toEqual([]);
  });

  it('leaves every other note listed, in order, even when the words repeat', () => {
    const placed = note(
      'unplaced_port',
      'Unplaced site forms and receives no links.',
      null,
      'site-9',
    );
    const again = note(
      'unplaced_port',
      'Unplaced site forms and receives no links.',
      null,
      'site-10',
    );
    const grouped = groupEconomyNotes([
      placed,
      note(
        'unknown_volcanism',
        'Volcanism is unknown; no volcanism modifier applied.',
        '1',
      ),
      again,
    ]);
    expect(grouped.listed).toEqual([placed, again]);
    expect(grouped.unknownTotal).toBe(1);
  });
});
