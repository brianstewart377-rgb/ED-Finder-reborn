import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepFocus } from './keep-focus';

let stop: () => void;
const page = (html: string) =>
  (document.body.innerHTML = `<main>${html}</main>`);
const key = (text: string, at = 0) =>
  [...document.querySelectorAll<HTMLElement>('button, a')].filter(
    (one) => one.textContent === text,
  )[at];
/** As the keyboard presses it: a click with no mouse behind it. */
function press(one: HTMLElement): void {
  one.focus();
  one.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
}
const rest = (ms = 200) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  stop = keepFocus();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  document.body.innerHTML = '';
  history.replaceState(null, '', '/');
});

describe('a key that goes when it is pressed', () => {
  it('gives the focus to what stands in its place', async () => {
    page(
      '<p><button>Map</button> <span id="here"><button>Fly these</button></span> <button>Order</button></p>',
    );
    press(key('Fly these'));
    document.getElementById('here')!.innerHTML =
      'They are in EDMC. <a href="/map">Open the trip</a> <button>Undo</button>';
    await rest();
    expect(key('Open the trip')).toHaveFocus();
  });

  it('gives it to the next key where nothing is in its place, and to the one before at the end', async () => {
    page(
      '<p><button>Map</button><button>Next stop</button><button>Add</button></p>',
    );
    press(key('Next stop'));
    key('Next stop').remove();
    await rest();
    expect(key('Add')).toHaveFocus();
    press(key('Add'));
    key('Add').remove();
    await rest();
    expect(key('Map')).toHaveFocus();
  });

  it('goes on to the next of its kind in a list', async () => {
    const row = (name: string) =>
      `<li><a href="/${name}">${name}</a><button>Done</button><button>Skip</button></li>`;
    page(`<ul>${['One', 'Two', 'Three'].map(row).join('')}</ul>`);
    press(key('Done', 1));
    key('Done', 1).closest('li')!.remove();
    await rest();
    expect(key('Done', 1).closest('li')).toHaveTextContent('Three');
    expect(key('Done', 1)).toHaveFocus();
    // The last of them: back to the one before.
    press(key('Done', 1));
    key('Done', 1).closest('li')!.remove();
    await rest();
    expect(key('Done')).toHaveFocus();
  });

  it('waits at the name of the page while all of it is another, and goes to the same key once that is there', async () => {
    page(
      '<h1>Your 2026</h1><div><button>All</button><button>One</button></div>',
    );
    press(key('One'));
    document.querySelector('div')!.outerHTML = '<p>One moment…</p>';
    await rest();
    expect(document.querySelector('h1')).toHaveFocus();
    await rest(3000);
    document.querySelector('p')!.outerHTML =
      '<div><button>All</button><button>One</button></div>';
    await rest();
    expect(key('One')).toHaveFocus();
  });

  it('goes nearer to where it stood once something is there', async () => {
    page(
      '<div><button>Filters</button><div id="found"><button>Refinery</button></div></div>',
    );
    press(key('Refinery'));
    const found = document.getElementById('found')!;
    found.innerHTML = 'Searching…';
    await rest();
    expect(key('Filters')).toHaveFocus();
    found.innerHTML = '<button>How to read a result</button>';
    await rest();
    expect(key('How to read a result')).toHaveFocus();
    // What comes after that is no reason to go on.
    found.insertAdjacentHTML('afterbegin', '<button>Later</button>');
    await rest();
    expect(key('How to read a result')).toHaveFocus();
  });

  it('comes back to a key that could not be pressed for a while', async () => {
    page('<p><button>Refresh</button><button>Your PCs</button></p>');
    const refresh = key('Refresh') as HTMLButtonElement;
    press(refresh);
    // The browser takes it from such a key; this one here does not.
    refresh.blur();
    refresh.disabled = true;
    await rest(2000);
    expect(document.body).toHaveFocus();
    refresh.disabled = false;
    await rest();
    expect(refresh).toHaveFocus();
  });
});

describe('it keeps out of the way', () => {
  const PAGE = '<p><button>Go</button><button>Next</button></p>';

  it('of what the page does itself', async () => {
    page(`${PAGE}<div><button>Close</button></div>`);
    press(key('Go'));
    key('Go').remove();
    key('Close').focus();
    await rest();
    expect(key('Close')).toHaveFocus();
  });

  it('of a mouse and a finger', async () => {
    page(PAGE);
    key('Go').focus();
    key('Go').dispatchEvent(
      new MouseEvent('click', { bubbles: true, detail: 1 }),
    );
    key('Go').remove();
    await rest();
    expect(document.body).toHaveFocus();
  });

  it('of a member who has gone on', async () => {
    page(PAGE);
    press(key('Go'));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    key('Go').remove();
    await rest();
    expect(document.body).toHaveFocus();
  });

  it('of another page', async () => {
    page(PAGE);
    press(key('Go'));
    history.replaceState(null, '', '/build');
    key('Go').remove();
    await rest();
    expect(document.body).toHaveFocus();
  });

  it('after ten seconds', async () => {
    page(PAGE);
    press(key('Go'));
    await rest(11_000);
    key('Go').remove();
    await rest();
    expect(document.body).toHaveFocus();
  });
});
