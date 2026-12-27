import { describe, expect, it } from 'vitest';
import { governmentInGame, securityInGame, securityWords } from './game-words';

describe('the words of the game since December 2026', () => {
  it('calls the old Anarchy a Criminal government', () => {
    expect(governmentInGame('Anarchy')).toBe('Criminal');
  });

  it.each(['Criminal', 'Prison Colony', 'A Word From Next Year', '', null])(
    'leaves the government %j as it comes',
    (word) => expect(governmentInGame(word)).toBe(word),
  );

  it('tells an empty system from one not visited since the update', () => {
    expect(securityInGame('Anarchy', false)).toBe('Un-policed');
    expect(securityInGame('Anarchy', true)).toBe(
      'Criminal, level not known yet',
    );
  });

  it.each([
    'Low Criminal',
    'Medium Criminal',
    'High Criminal',
    'High',
    'A Word From Next Year',
  ])('leaves the security level %j as it comes', (word) => {
    expect(securityInGame(word, true)).toBe(word);
    expect(securityInGame(word, false)).toBe(word);
  });

  it('says the security of a system in a sentence', () => {
    expect(securityWords('High', true)).toBe('High security');
    expect(securityWords('Low Criminal', true)).toBe('Low Criminal security');
    expect(securityWords('Anarchy', true)).toBe(
      'Criminal, level not known yet',
    );
    expect(securityWords('Anarchy', false)).toBe('Un-policed');
  });
});
