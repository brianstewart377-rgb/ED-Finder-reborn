import { cleanup, render, screen } from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ErrorPage from './+error.svelte';

const { mockedPage } = vi.hoisted(() => ({
  mockedPage: { status: 404, url: new URL('http://localhost/nowhere') },
}));
vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return {
    auth: { ...writable({ loading: false, authenticated: false }) },
  };
});

describe('an address with no page, or a page that could not open', () => {
  afterEach(cleanup);

  it('says there is no page, with the menu and a way home', async () => {
    mockedPage.status = 404;
    const { container } = render(ErrorPage);
    expect(
      screen.getByRole('heading', { level: 1, name: 'There is no page here' }),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute(
      'href',
      '/',
    );
    expect(screen.getByRole('link', { name: 'Find' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    const found = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(found.violations).toEqual([]);
  });

  it('offers another try when it is not the address that is wrong', () => {
    mockedPage.status = 500;
    render(ErrorPage);
    expect(
      screen.getByRole('heading', { name: 'This page could not be opened' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});
