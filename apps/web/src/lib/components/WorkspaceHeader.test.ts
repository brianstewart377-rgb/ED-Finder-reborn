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
  // Explore opens on Find by economy, and is the current page on either
  // Find.
  it.each([
    '/',
    '/explore',
    '/explore?by=economy',
    '/map',
    '/map?system=42',
    '/inspect',
    '/plan',
    '/plan?system=42',
    '/haul',
    '/exobiology',
  ])(
    'shows the product journey and marks only the current page at %s',
    (path) => {
      page.url = new URL(path, 'http://localhost');
      render(WorkspaceHeader);

      const navigation = within(
        screen.getByRole('navigation', { name: 'Product journey' }),
      );
      const links = navigation.getAllByRole('link');
      expect(links.map((link) => link.textContent)).toEqual([
        'Explore',
        'Map',
        'Inspect',
        'Plan',
        'Haul',
        'Exobiology',
      ]);
      for (const [index, [pathname, href]] of [
        ['/explore', '/explore?by=economy'],
        ['/map', '/map'],
        ['/inspect', '/inspect'],
        ['/plan', '/plan'],
        ['/haul', '/haul'],
        ['/exobiology', '/exobiology'],
      ].entries()) {
        expect(links[index]).toHaveAttribute('href', href);
        if (page.url.pathname === pathname) {
          expect(links[index]).toHaveAttribute('aria-current', 'page');
        } else {
          expect(links[index]).not.toHaveAttribute('aria-current');
        }
      }
    },
  );
});
