import { describe, expect, it } from 'vitest';
import { commanderShownCodec } from '$lib/persistence/storage';
import {
  isShown,
  pickedCommander,
  whoseSystems,
  whoseText,
} from './commanders';

const ONE = { journal_fid: 'F1', commander_name: 'Test One' };
const TWO = { journal_fid: 'F2', commander_name: 'Test Two' };

describe('whose systems to show', () => {
  it('shows all with one commander, or when the one kept is not on the account', () => {
    expect(pickedCommander('F1', [ONE])).toBeNull();
    expect(pickedCommander('F9', [ONE, TWO])).toBeNull();
    expect(pickedCommander('all', [ONE, TWO])).toBeNull();
    expect(pickedCommander('F2', [ONE, TWO])).toBe(TWO);
    expect(isShown([], null)).toBe(true);
    expect(isShown([], TWO)).toBe(false);
  });

  it('takes the claim over the dockings, also when it is not known who made it', () => {
    const whose = whoseSystems(
      [
        { system_id64: '1', journal_fid: 'F2' },
        { system_id64: '2', journal_fid: 'F2' },
        { system_id64: '3', journal_fid: 'F2' },
        { system_id64: '3', journal_fid: 'F1' },
        { system_id64: '3', journal_fid: null },
        { system_id64: null, journal_fid: 'F1' },
      ],
      [{ system_id64: '1', journal_fid: 'F1' }, { system_id64: '2' }],
    );
    expect(Object.fromEntries(whose)).toEqual({
      1: { fids: ['F1'], claimed: true },
      2: { fids: [], claimed: true },
      3: { fids: ['F2', 'F1'], claimed: false },
    });
    expect(whoseText(whose.get('3')!, [ONE, TWO])).toBe(
      'Test One and Test Two docked here',
    );
    expect(whoseText(whose.get('1')!, [ONE, TWO])).toBe('Test One');
    expect(whoseText(whose.get('1')!, [ONE])).toBeNull();
    expect(whoseText(whose.get('2')!, [ONE, TWO])).toBeNull();
  });

  it('keeps only "all" or a Frontier ID', () => {
    for (const good of ['all', 'F1000011'])
      expect(commanderShownCodec.decode(good).ok).toBe(true);
    for (const bad of ['', 'F', 'Test One', 'F1 '])
      expect(commanderShownCodec.decode(bad).ok).toBe(false);
  });
});
