import { cleanup, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WorkspaceHeader from './WorkspaceHeader.svelte';

const { page, featureGate } = vi.hoisted(() => ({
  page: { url: new URL('http://localhost/') },
  featureGate: { enabled: false },
}));

vi.mock('$app/state', () => ({ page }));
vi.mock('$lib/config', () => ({
  get FINDER_F4_ENABLED() {
    return featureGate.enabled;
  },
}));

afterEach(() => {
  cleanup();
  featureGate.enabled = false;
});

describe('WorkspaceHeader', () => {
  it.each([
    ...['/', '/explore', '/inspect', '/plan', '/plan?system=42', '/haul'].map(
      (path) => [path, false] as const,
    ),
    // Explore opens on Find by economy, and is the current page on either
    // Find.
    ...['/explore', '/explore?by=economy', '/plan'].map(
      (path) => [path, true] as const,
    ),
  ])(
    'shows the product journey and marks only the current page at %s (Find by economy %s)',
    (path, enabled) => {
      featureGate.enabled = enabled;
      page.url = new URL(path, 'http://localhost');
      render(WorkspaceHeader);

      const navigation = within(
        screen.getByRole('navigation', { name: 'Product journey' }),
      );
      const links = navigation.getAllByRole('link');
      expect(links.map((link) => link.textContent)).toEqual([
        'Explore',
        'Inspect',
        'Plan',
        'Haul',
      ]);
      for (const [index, [pathname, href]] of [
        ['/explore', enabled ? '/explore?by=economy' : '/explore'],
        ['/inspect', '/inspect'],
        ['/plan', '/plan'],
        ['/haul', '/haul'],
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
