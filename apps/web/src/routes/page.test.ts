import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import TestShell from '$lib/components/TestShell.svelte';
import {
  autocompleteSystems,
  getAuthSession,
  getExobiologyMySamples,
  getHaul,
  getHaulCarriers,
  getHealth,
} from '$lib/api/client';
import { auth } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';

const { mockedGoto } = vi.hoisted(() => ({
  mockedGoto: vi.fn(),
}));

vi.mock('$app/navigation', () => ({ goto: mockedGoto }));
vi.mock('$lib/api/client', () => ({
  authLogout: vi.fn(),
  autocompleteSystems: vi.fn(),
  claimOwner: vi.fn(),
  frontierLoginUrl: vi.fn(() => '/api/auth/frontier/login'),
  getAuthSession: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getHaul: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulPace: vi.fn(),
  getHealth: vi.fn(),
}));

const mockedGetHealth = vi.mocked(getHealth);
const mockedGetAuthSession = vi.mocked(getAuthSession);
const mockedAutocomplete = vi.mocked(autocompleteSystems);
const system = {
  id64: parseId64('9007199254740993'),
  name: 'Selected system',
  x: 0,
  y: 0,
  z: 0,
};
const frontierCredit =
  'ED-Finder was created using assets and imagery from Elite Dangerous, with the permission of Frontier Developments plc, for non-commercial purposes. It is not endorsed by nor reflects the views or opinions of Frontier Developments and no employee of Frontier Developments was involved in the making of it.';

const renderPage = () => render(TestShell);
const referenceInput = () =>
  screen.getByRole('combobox', { name: 'Reference system' });
const findForm = () => screen.getByRole('form', { name: 'Find a system' });

async function chooseReferenceSystem() {
  await fireEvent.input(referenceInput(), { target: { value: 'Selected' } });
  await fireEvent.click(
    await screen.findByRole('option', { name: /Selected system/ }),
  );
}

describe('ED-Finder V3 home and shell', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedGoto.mockResolvedValue(undefined);
    mockedGetHealth.mockResolvedValue({
      status: 'ok',
      database: 'connected',
      version: 'test',
      build_sha: 'abc',
    });
    mockedGetAuthSession.mockResolvedValue({
      authenticated: false,
      user: null,
      owner_claim_available: false,
    });
    mockedAutocomplete.mockResolvedValue({ results: [system] });
  });
  afterEach(cleanup);

  it('renders the new single headline, ordered landmarks and the guest sign-in', async () => {
    renderPage();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole('heading', {
        name: 'Find your next frontier.',
        level: 1,
      }),
    ).toBeInTheDocument();
    const header = screen.getByRole('banner');
    const main = screen.getByRole('main');
    expect(header.compareDocumentPosition(main)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(
      within(header).getByRole('navigation', { name: 'Product journey' }),
    ).toBeInTheDocument();
    expect(within(header).getByRole('link', { name: 'Find' })).toHaveAttribute(
      'href',
      '/find?by=economy',
    );
    expect(
      await screen.findByRole('button', { name: 'Sign in with Frontier' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('You can look around without signing in.'),
    ).toBeVisible();
    expect(mockedGetHealth).not.toHaveBeenCalled();
    expect(mockedAutocomplete).not.toHaveBeenCalled();
  });

  it('offers the labeled GET form and optional reference-free Explore link', () => {
    renderPage();
    const form = findForm();
    expect(form).toHaveAttribute('method', 'get');
    expect(within(form).getByLabelText('Reference system')).toBe(
      referenceInput(),
    );
    expect(
      within(form).getByRole('button', { name: 'Find a system' }),
    ).toHaveAttribute('type', 'submit');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('opens Find by economy from the header and the link', () => {
    renderPage();
    expect(
      within(screen.getByRole('banner')).getByRole('link', { name: 'Find' }),
    ).toHaveAttribute('href', '/find?by=economy');
    expect(
      screen.getByRole('link', {
        name: 'Or open Find without a reference system',
      }),
    ).toHaveAttribute('href', '/find?by=economy');
  });

  it('offers Any economy and then the seven economies', () => {
    renderPage();
    expect(
      screen.queryByRole('combobox', { name: 'Colony type' }),
    ).not.toBeInTheDocument();
    const select = screen.getByRole('combobox', { name: 'Economy' });
    expect(select.tagName).toBe('SELECT');
    expect(select).toHaveValue('');
    const options = within(select).getAllByRole('option');
    expect(options.map((option) => option.textContent?.trim())).toEqual([
      'Any economy',
      'Agriculture',
      'Extraction',
      'High Tech',
      'Industrial',
      'Military',
      'Refinery',
      'Tourism',
    ]);
    expect(options.map((option) => option.getAttribute('value'))).toEqual([
      '',
      'Agriculture',
      'Extraction',
      'HighTech',
      'Industrial',
      'Military',
      'Refinery',
      'Tourism',
    ]);
  });

  it('submits a chosen exact id64 with any economy', async () => {
    renderPage();
    await chooseReferenceSystem();
    await fireEvent.submit(findForm());
    // Find by economy, and the system is selected too, so the map shows it.
    expect(mockedGoto).toHaveBeenCalledExactlyOnceWith(
      '/find?by=economy&near=9007199254740993&selected=9007199254740993',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('submits the economy chosen with the chosen system', async () => {
    renderPage();
    await chooseReferenceSystem();
    await fireEvent.change(screen.getByRole('combobox', { name: 'Economy' }), {
      target: { value: 'HighTech' },
    });
    await fireEvent.submit(findForm());
    expect(mockedGoto).toHaveBeenCalledExactlyOnceWith(
      '/find?by=economy&economy=HighTech&near=9007199254740993&selected=9007199254740993',
    );
  });

  it.each(['', 'Selected system', '9007199254740993'])(
    'requires an explicit suggestion selection for typed value %j',
    async (value) => {
      renderPage();
      if (value) await fireEvent.input(referenceInput(), { target: { value } });
      await fireEvent.submit(findForm());
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Choose a system from the list');
      expect(referenceInput()).toHaveFocus();
      expect(referenceInput()).toHaveAttribute('aria-invalid', 'true');
      expect(referenceInput()).toHaveAccessibleDescription(
        /Choose a system from the list/,
      );
      expect(mockedGoto).not.toHaveBeenCalled();
    },
  );

  it('invalidates the selection when its display text is edited', async () => {
    renderPage();
    await chooseReferenceSystem();
    await fireEvent.input(referenceInput(), { target: { value: 'Different' } });
    await fireEvent.submit(findForm());
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Choose a system from the list',
    );
    expect(referenceInput()).toHaveFocus();
    expect(mockedGoto).not.toHaveBeenCalled();
  });

  it('recovers from an empty submit after choosing a suggestion', async () => {
    renderPage();
    await fireEvent.submit(findForm());
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await chooseReferenceSystem();
    await fireEvent.submit(findForm());
    expect(mockedGoto).toHaveBeenCalledExactlyOnceWith(
      '/find?by=economy&near=9007199254740993&selected=9007199254740993',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('provides three ordered journey steps, each as one whole accessible link', () => {
    renderPage();
    const journey = screen.getByRole('region', {
      name: 'Your colony journey',
    });
    const links = within(journey).getAllByRole('link');
    expect(links).toHaveLength(3);
    const steps = [
      {
        label: 'Find your system',
        detail: 'Choose an economy, or two together, and refine your search.',
        href: '/find?by=economy',
      },
      {
        label: 'Understand its potential',
        detail: 'See its bodies, its stations and which economies suit it.',
        href: '/system',
      },
      {
        label: 'Plan your colony',
        detail: 'Choose sites, order builds and review your plan.',
        href: '/build',
      },
    ];
    steps.forEach(({ label, detail, href }, index) => {
      const link = links[index];
      expect(link).toHaveAttribute('href', href);
      expect(link).not.toHaveAttribute('tabindex');
      expect(
        within(link).getByRole('heading', { name: label, level: 2 }),
      ).toBeInTheDocument();
      expect(within(link).getByText(detail)).toBeInTheDocument();
      expect(link.querySelectorAll('a, button, input, select')).toHaveLength(0);
    });
    // No developer panel: the site's connection and the commander's
    // sign-in are not the visitor's business here.
    expect(
      screen.queryByRole('region', { name: 'Connection status' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Review & export')).not.toBeInTheDocument();
  });

  it('opens on what is going on now for a member, with the same search', async () => {
    mockedGetAuthSession.mockResolvedValue({
      authenticated: true,
      user: {
        account_id: 'one',
        commander_name: 'Test Pilot',
        is_owner: false,
      },
      owner_claim_available: false,
    });
    for (const ask of [getHaul, getHaulCarriers, getExobiologyMySamples])
      vi.mocked(ask).mockRejectedValue(new Error('not in this test'));
    renderPage();
    expect(
      await screen.findByRole('heading', { name: 'Now', level: 1 }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Find your next frontier.' }),
    ).not.toBeInTheDocument();
    await chooseReferenceSystem();
    await fireEvent.submit(findForm());
    expect(mockedGoto).toHaveBeenCalledExactlyOnceWith(
      '/find?by=economy&near=9007199254740993&selected=9007199254740993',
    );
    // Signed out again: the store is the whole file's.
    mockedGetAuthSession.mockResolvedValue({
      authenticated: false,
      user: null,
      owner_claim_available: false,
    });
    await auth.bootstrap();
    expect(
      await screen.findByRole('heading', { name: 'Find your next frontier.' }),
    ).toBeInTheDocument();
  });

  it('uses only the responsive decorative black hole image', () => {
    renderPage();
    const main = screen.getByRole('main');
    const image = main.querySelector('picture img');
    expect(image).toHaveAttribute('alt', '');
    expect(image).toHaveAttribute('aria-hidden', 'true');
    expect(image).toHaveAttribute(
      'src',
      '/assets/home-hero-black-hole-1920.webp',
    );
    const source = main.querySelector('picture source');
    expect(source).toHaveAttribute('media', '(max-width: 640px)');
    expect(source).toHaveAttribute(
      'srcset',
      '/assets/home-hero-black-hole-960.webp',
    );
    expect(main.querySelectorAll('img')).toHaveLength(1);
    expect(within(main).queryByRole('img')).not.toBeInTheDocument();
    expect(main.querySelector('.galaxy-motif')).toBeNull();
    expect(main.querySelector('.orbital')).toBeNull();
  });

  it('keeps the existing footer line and displays the full Frontier credit', () => {
    renderPage();
    const footer = screen.getByRole('contentinfo');
    expect(footer).toHaveTextContent('Your Elite Dangerous companion.');
    expect(footer).toHaveTextContent('Find. Build. Make it yours.');
    expect(within(footer).getByText(frontierCredit)).toBeVisible();
  });

  it('reports a failed sign-in check without hiding the shell, and asks nothing of the site health', async () => {
    mockedGetAuthSession.mockRejectedValue(new Error('Request failed (503)'));
    renderPage();
    expect(
      await screen.findByRole('button', { name: 'Retry' }),
    ).toBeInTheDocument();
    // The developer panel that showed the catalogue connection is gone.
    expect(mockedGetHealth).not.toHaveBeenCalled();
    expect(
      screen.getByRole('navigation', { name: 'Product journey' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Find your next frontier.' }),
    ).toBeInTheDocument();
  });
});
