import { cleanup, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WorkspaceHeader from './WorkspaceHeader.svelte';

const { page } = vi.hoisted(() => ({
  page: { url: new URL('http://localhost/') },
}));

vi.mock('$app/state', () => ({ page }));

afterEach(() => {
  cleanup();
});

describe('WorkspaceHeader', () => {
  // Find opens on Find by economy. Build is marked on each of its pages.
  it.each([
    ['/', 'Now'],
    ['/find', 'Find'],
    ['/find?by=economy', 'Find'],
    ['/map', 'Map'],
    ['/system', 'System'],
    ['/system?system=42', 'System'],
    ['/build', 'Build'],
    ['/build/plan?system=42', 'Build'],
    ['/build/haul', 'Build'],
    ['/mining', 'Mining'],
    ['/exobiology', 'Exobiology'],
    ['/account', null],
  ])('shows the menu and marks only the current page at %s', (path, marked) => {
    page.url = new URL(path, 'http://localhost');
    render(WorkspaceHeader);

    const links = within(
      screen.getByRole('navigation', { name: 'Pages' }),
    ).getAllByRole('link');
    expect(
      links.map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Now', '/'],
      ['Find', '/find?by=economy'],
      ['Map', '/map'],
      ['System', '/system'],
      ['Build', '/build'],
      ['Mining', '/mining'],
      ['Exobiology', '/exobiology'],
    ]);
    expect(
      links
        .filter((link) => link.getAttribute('aria-current') === 'page')
        .map((link) => link.textContent),
    ).toEqual(marked ? [marked] : []);
  });
});
