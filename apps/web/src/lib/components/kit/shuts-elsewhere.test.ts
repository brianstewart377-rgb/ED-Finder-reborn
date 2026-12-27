import { afterEach, expect, it, vi } from 'vitest';
import { shutsElsewhere } from './shuts-elsewhere';

const onclose = vi.fn();
let ends = () => {};
afterEach(() => {
  ends();
  onclose.mockReset();
  document.body.innerHTML = '';
});

const at = (id: string) => document.getElementById(id)!;
function open(): void {
  document.body.innerHTML = `
    <div id="page" tabindex="-1">
      <span id="all">
        <button id="key">View</button>
        <span id="box"><b id="words">Words</b><button id="inner">Undo</button></span>
      </span>
      <button id="other">Other</button>
    </div>`;
  ends = shutsElsewhere({
    inside: () => at('all'),
    by: () => at('key'),
    onclose,
  });
}
const press = (id: string) =>
  at(id).dispatchEvent(new Event('pointerdown', { bubbles: true }));

it('stays for a press on its own words, though the focus goes to the page around it', () => {
  open();
  press('words');
  // What a browser does next: the nearest thing around them that can have it.
  at('page').focus();
  expect(document.activeElement).toBe(at('page'));
  at('inner').focus();
  expect(onclose).not.toHaveBeenCalled();
});

it('shuts for a press elsewhere, and where the focus goes on to something else', () => {
  open();
  press('page');
  expect(onclose).toHaveBeenCalledOnce();
  at('other').focus();
  expect(onclose).toHaveBeenCalledTimes(2);
});

it('shuts at Escape, alone, with the focus back on its key', () => {
  open();
  const panel = vi.fn();
  document.body.addEventListener('keydown', panel);
  at('inner').focus();
  at('inner').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  );
  document.body.removeEventListener('keydown', panel);
  expect(onclose).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(at('key'));
  expect(panel).not.toHaveBeenCalled();
});

it('hears nothing any more once it is shut', () => {
  open();
  ends();
  press('other');
  at('other').focus();
  expect(onclose).not.toHaveBeenCalled();
});
