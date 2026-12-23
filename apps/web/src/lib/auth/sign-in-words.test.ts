import { describe, expect, it } from 'vitest';
import {
  SIGN_IN_WORDS,
  wayBack,
  whyFrom,
  type SignInWords,
} from './sign-in-words';

describe('what the sign-in page says', () => {
  it('knows its own words, and takes anything else for a fault of ours', () => {
    expect(whyFrom('no-invite')).toBe('no-invite');
    for (const odd of [
      null,
      '',
      'constructor',
      '__proto__',
      'toString',
      '<img src=x onerror=alert(1)>',
    ])
      expect(whyFrom(odd)).toBe('went-wrong');
  });

  it('says what happened and what to do next, in plain words', () => {
    for (const [why, words] of Object.entries<SignInWords>(SIGN_IN_WORDS)) {
      const all = `${words.title} ${words.said} ${words.also ?? ''}`;
      expect(words.said, why).toMatch(/\.$/u);
      expect(all, why).not.toMatch(
        /[–—]|OAuth|token|state|identity|HTTP|\b\d{3}\b/u,
      );
    }
  });

  it('tells a stranger nothing of who runs it', () => {
    const { title, said } = SIGN_IN_WORDS['no-invite'];
    expect(title).toBe('ED-Finder is for invited players');
    expect(`${title} ${said}`).not.toMatch(/owner|admin|@|ask/iu);
  });
});

describe('the way back', () => {
  it.each([
    ['/build/haul?system=5#list', '/build/haul?system=5#list'],
    ['/account', '/account'],
    ['/', '/'],
  ])('goes to a page of this site: %s', (asked, goes) => {
    expect(wayBack(asked)).toBe(goes);
  });

  it.each([
    null,
    '',
    'https://evil.invalid/',
    '//evil.invalid',
    '/\\evil.invalid',
    '\\\\evil.invalid',
    'javascript:alert(1)',
    ' //evil.invalid',
    'evil',
    // What a browser tidies to an address of another site.
    '/.//evil.invalid',
    '/..//evil.invalid',
    '/%2e//evil.invalid',
    '/a/..//evil.invalid',
    '/.\\\\evil.invalid',
    // To this page itself, over and over.
    '/sign-in?why=busy',
  ])('is Home for anything else: %s', (asked) => {
    expect(wayBack(asked)).toBe('/');
  });

  it('stays on this site also where a browser leaves out a tab or a new line', () => {
    for (const asked of ['/\t/evil.invalid', '/\n/evil.invalid', '/\r\\evil'])
      expect(wayBack(asked)).toBe('/');
  });
});
