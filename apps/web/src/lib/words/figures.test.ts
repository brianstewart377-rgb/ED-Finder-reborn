import { afterEach, describe, expect, it, vi } from 'vitest';

import { figure, figureTo } from './figures';

describe('how the site writes a number', () => {
  afterEach(() => vi.restoreAllMocks());

  it('groups in threes, with at most three decimals or as many as said', () => {
    expect(figure(18476)).toBe('18,476');
    expect(figure(0)).toBe('0');
    expect(figure(-1234.56789)).toBe('-1,234.568');
    expect(figure(4.25, 1)).toBe('4.3');
    expect(figure(4, 1)).toBe('4');
    expect(figure(1999.6, 0)).toBe('2,000');
    expect(figureTo(4, 1)).toBe('4.0');
    expect(figureTo(4992.6, 0)).toBe('4,993');
  });

  it('is the same in a browser set to another language', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
    expect(figure(18476.5)).toBe('18,476.5');
  });
});
