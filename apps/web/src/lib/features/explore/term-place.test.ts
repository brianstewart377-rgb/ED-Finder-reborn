import { describe, expect, it } from 'vitest';
import { EDGE, placeHelp } from './term-place';

const view = { width: 390, height: 844 };
const help = { width: 280, height: 90 };
const word = (left: number, top: number) => ({ left, top, bottom: top + 20 });

describe('where a word’s explanation goes', () => {
  it('goes under the word, starting where the word starts', () => {
    expect(placeHelp(word(40, 100), help, view)).toEqual({
      left: 40,
      top: 120,
    });
  });

  it('is moved left at the right edge, and right at the left edge', () => {
    const { left } = placeHelp(word(350, 100), help, view);
    expect(left + help.width).toBe(view.width - EDGE);
    // A word half off the screen, in a table that scrolls sideways.
    expect(placeHelp(word(-30, 100), help, view).left).toBe(EDGE);
  });

  it('goes above the word when there is no room under it', () => {
    const { top } = placeHelp(word(40, 800), help, view);
    expect(top + help.height).toBe(800);
  });

  it('stays in the window when there is room neither above nor below', () => {
    const short = { width: 390, height: 100 };
    const { top } = placeHelp(word(40, 40), help, short);
    expect(top).toBe(10);
  });
});
