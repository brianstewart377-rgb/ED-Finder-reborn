import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { parse, parseCss, type AST } from 'svelte/compiler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
import { parseId64 } from '$lib/domain/id64';
import { recorded } from '$lib/features/explore/economy-fixtures';
import ExploreWorkspaceTestHost from '$lib/features/explore/ExploreWorkspaceTestHost.svelte';

const { mockedPage } = vi.hoisted(() => ({
  mockedPage: {
    url: new URL('http://localhost/find'),
    state: {} as App.PageState,
  },
}));

vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$app/navigation', () => ({
  goto: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  autocompleteSystems: vi.fn(),
  findByEconomy: vi.fn(),
  getCatalogueViewportSystems: vi.fn(),
  getAuthSession: vi.fn(),
}));
const sourceRoot = resolve(process.cwd(), 'src');
const appCss = readFileSync(resolve(sourceRoot, 'app.css'), 'utf8');
const stylesheet = parseCss(appCss);

const tierColors = {
  '--color-tier-s': '#ff7a14',
  '--color-tier-a': '#7dd3fc',
  '--color-tier-b': '#86d99c',
  '--color-tier-c': '#e9c46a',
  '--color-tier-d': '#a6acb4',
} as const;

function normalize(value: string): string {
  return value
    .replace(/\s+/g, '')
    .replace(/"/g, "'")
    .replace(
      /(?:\b0)?\.(\d+)/g,
      (_, digits: string) => `.${digits.replace(/0+$/, '')}`,
    )
    .toLowerCase();
}

function selector(rule: AST.CSS.Rule, source: string): string {
  return source.slice(rule.prelude.start, rule.prelude.end).trim();
}

const rootDeclarations = new Map<string, string>();
for (const rule of stylesheet.children) {
  if (rule.type !== 'Rule' || selector(rule, appCss) !== ':root') continue;
  for (const declaration of rule.block.children) {
    if (declaration.type === 'Declaration') {
      rootDeclarations.set(declaration.property, declaration.value);
    }
  }
}

function resolveToken(name: string, visited = new Set<string>()): string {
  if (visited.has(name)) throw new Error(`Circular design token: ${name}`);
  const value = rootDeclarations.get(name);
  if (value === undefined) throw new Error(`Missing design token: ${name}`);
  return value.replace(/var\((--[\w-]+)\)/g, (_, reference: string) =>
    resolveToken(reference, new Set([...visited, name])),
  );
}

type CssNode = AST.CSS.Rule | AST.CSS.Atrule | AST.CSS.Declaration;

function hardCodedColors(
  nodes: CssNode[],
  source: string,
  allowTokenBlocks = false,
  context = '',
): string[] {
  return nodes.flatMap((node) => {
    if (node.type === 'Declaration') {
      const colors = node.value.match(
        /#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\s*\([^)]*\)|\b(?:white|black)\b/gi,
      );
      if (!colors) return [];
      return colors.flatMap((color) => {
        const allowedTier =
          node.property in tierColors &&
          normalize(color) ===
            tierColors[node.property as keyof typeof tierColors];
        const allowedSkipLink =
          /(?:^|[\s,])\.skip-link(?:$|[:\s,])/.test(context) &&
          /^(?:white|#fff|#ffffff)$/i.test(color);
        return allowedTier || allowedSkipLink
          ? []
          : [`${context}: ${node.property}: ${node.value}`];
      });
    }
    const nextContext =
      node.type === 'Rule' ? selector(node, source) : `@${node.name}`;
    if (
      allowTokenBlocks &&
      (nextContext === ':root' ||
        nextContext === ":root[data-look='hud']" ||
        nextContext === '@theme')
    ) {
      return [];
    }
    return hardCodedColors(
      node.block?.children ?? [],
      source,
      allowTokenBlocks,
      nextContext,
    );
  });
}

// Every component on the site. The System Map's two draw planets and lines
// inside a picture, with colours of the picture's own.
const drawsItsOwn = [
  'lib/system-map/SystemMap.svelte',
  'lib/system-map/SystemMapLegend.svelte',
];
const components = readdirSync(sourceRoot, {
  recursive: true,
  encoding: 'utf8',
})
  .map((name) => name.replaceAll('\\', '/'))
  .filter((name) => name.endsWith('.svelte') && !drawsItsOwn.includes(name))
  .sort();

describe('shared design kit', () => {
  it.each([
    ['--color-void', '--bg-void'],
    ['--color-panel', '--panel'],
    ['--color-signal', '--accent'],
    ['--color-cyan', '--neon'],
    ['--muted', '--text-muted'],
  ])('keeps the %s alias connected to %s', (alias, token) => {
    expect(normalize(rootDeclarations.get(alias) ?? '')).toBe(`var(${token})`);
  });

  it.each(Object.entries(tierColors))(
    'preserves the existing %s color',
    (name, color) => {
      expect(normalize(resolveToken(name))).toBe(color);
    },
  );

  it('finds the site’s components to check', () => {
    expect(components.length).toBeGreaterThan(90);
  });

  it.each(components)('%s uses shared colors in styles', (filename) => {
    const source = readFileSync(resolve(sourceRoot, filename), 'utf8');
    // Svelte's parser excludes scripts, template blocks, and inline data, so
    // IDs, literal text, and renderer-owned colors cannot masquerade as CSS.
    const style = parse(source, { modern: true, filename }).css;
    expect(hardCodedColors(style?.children ?? [], source)).toEqual([]);
    // A look is only ever a set of values in app.css: no component may ask
    // which one is on.
    expect(source).not.toMatch(/\[data-look/u);
  });

  it.each(['lib/features/plan/plan.css', 'lib/look/interim.css'])(
    'uses shared colors in %s',
    (filename) => {
      const source = readFileSync(resolve(sourceRoot, filename), 'utf8');
      expect(hardCodedColors(parseCss(source).children, source)).toEqual([]);
      expect(source).not.toMatch(/\[data-look/u);
    },
  );

  it('uses shared colors outside the global token definitions', () => {
    expect(hardCodedColors(stylesheet.children, appCss, true)).toEqual([]);
  });
});

describe('design-kit action opt-in', () => {
  let main: HTMLElement;
  let style: HTMLStyleElement;

  beforeEach(() => {
    queryClient.clear();
    localStorage.clear();
    style = document.createElement('style');
    // jsdom does not resolve custom properties. Resolve the real token values
    // while keeping the application's selectors, declarations and source order.
    // These are the non-media rules; responsive layout remains a browser check.
    style.textContent = stylesheet.children
      .filter((rule) => rule.type === 'Rule')
      .map((rule) => appCss.slice(rule.start, rule.end))
      .join('\n')
      .replace(/var\((--[\w-]+)\)/g, (expression, name: string) =>
        rootDeclarations.has(name) ? resolveToken(name) : expression,
      );
    document.head.append(style);
    main = document.createElement('main');
    main.id = 'main-content';
    document.body.append(main);
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
    main.remove();
    style.remove();
    vi.clearAllMocks();
  });

  it('keeps autocomplete options soft while the way to the map is a quiet key', async () => {
    const anchor = {
      id64: parseId64('9007199254740993'),
      name: 'Achenar',
      x: 10,
      y: 20,
      z: 30,
    };
    mockedPage.url = new URL(
      `http://localhost/find?by=economy&near=${anchor.id64}`,
    );
    mockedPage.state = { anchor };
    vi.mocked(api.getAuthSession).mockResolvedValue({
      authenticated: false,
      user: null,
    });
    await auth.bootstrap();
    vi.mocked(api.autocompleteSystems).mockResolvedValue({ results: [anchor] });
    // What the live site answered for the systems nearest Sol
    // (./features/explore/economy-fixtures).
    const answer = recorded('none-near-sol');
    const first = answer.results[0];
    vi.mocked(api.findByEconomy).mockResolvedValue(answer);
    vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue({
      systems: [],
      truncated: false,
    });
    render(ExploreWorkspaceTestHost, { target: main });
    const results = await screen.findByRole('list', { name: 'System results' });
    // The list is on the page while its answer is on its way.
    const row = await waitFor(() => {
      const found = results.querySelector<HTMLButtonElement>('.result-select');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(row).toHaveAccessibleName(`${first.name}: Why here?`);

    await fireEvent.input(
      screen.getByRole('combobox', { name: 'System name' }),
      {
        target: { value: 'Ach' },
      },
    );
    const suggestion = await screen.findByRole('option', { name: /Achenar/ });
    expect(suggestion.matches('.suggestions > button')).toBe(true);
    // A result opens the panel about it: its key is a pop-up button. The best
    // one, which comes first, has the page's main key.
    expect(row).toHaveAttribute('aria-haspopup', 'dialog');
    expect(getComputedStyle(row).borderRadius).toBe(
      resolveToken('--radius-main'),
    );
    for (const selection of [suggestion]) {
      const computed = getComputedStyle(selection);
      expect(computed.borderRadius).toBe(resolveToken('--radius-sm'));
      expect(computed.borderRadius).not.toBe(resolveToken('--radius-key'));
      expect(computed.backgroundColor).toBe('rgba(0, 0, 0, 0)');
    }

    const map = within(results).getByRole('link', {
      name: `Show on map: ${first.name}`,
    });
    expect(map).toHaveClass('kit-key');
    const mapStyle = getComputedStyle(map);
    expect(mapStyle.borderRadius).toBe(resolveToken('--radius-key'));
    expect(mapStyle.backgroundImage).toContain('linear-gradient');
    // Positive control: an opted-in action really receives the mounted kit CSS.
    expect(
      getComputedStyle(
        screen.getByRole('button', { name: 'How to read a result' }),
      ).borderRadius,
    ).toBe(resolveToken('--radius-key'));
  });

  it.each(['/', '/find', '/system', '/build/plan'])(
    'keeps the shared header action and the lit menu item consistent on %s',
    async (pathname) => {
      mockedPage.url = new URL(`http://localhost${pathname}`);
      vi.mocked(api.getAuthSession).mockResolvedValue({
        authenticated: false,
        user: null,
      });
      await auth.bootstrap();
      // The live header sits outside #main-content and must receive the kit
      // through its own scope, independently of the route body.
      main.removeAttribute('id');
      render(WorkspaceHeader, { target: main });
      const signIn = screen.getByRole('button', {
        name: 'Sign in with Frontier',
      });
      const signInStyle = getComputedStyle(signIn);
      expect(signInStyle.borderRadius).toBe(resolveToken('--radius-main'));
      expect(signInStyle.backgroundImage).toContain('linear-gradient');
      expect(signInStyle.color).toBe('rgb(28, 13, 0)');

      const nav = screen.getByRole('navigation', { name: 'Product journey' });
      const activeLinks = nav.querySelectorAll('a[aria-current="page"]');
      expect(activeLinks).toHaveLength(pathname === '/' ? 0 : 1);
      if (pathname !== '/') {
        const activeLink = activeLinks[0];
        // Find's link opens Find by economy; Build's, its first page.
        expect(activeLink).toHaveAttribute(
          'href',
          { '/find': '/find?by=economy', '/build/plan': '/build' }[pathname] ??
            pathname,
        );
        const activeStyle = getComputedStyle(activeLink);
        expect(activeStyle.backgroundImage).toContain('gradient');
        expect(activeStyle.color).toBe('rgb(255, 255, 255)');
        const others = [...nav.querySelectorAll('a')].filter(
          (link) => link !== activeLink,
        );
        expect(others).toHaveLength(4);
        for (const other of others)
          expect(getComputedStyle(other).backgroundImage).toBe('none');
      }
    },
  );

  it.each([
    ['home CTA', '<a class="primary-button" href="/find">Explore</a>'],
    ['Plan CTA', '<button class="primary-button">Start a plan</button>'],
    [
      'camera toolbar',
      '<div class="camera-toolbar"><button data-map-interactive>Reset camera</button></div>',
    ],
    ['pop-out trigger', '<button aria-haspopup="dialog">Filters</button>'],
    [
      'tab',
      '<div role="tablist"><button role="tab" aria-selected="true">Details</button></div>',
    ],
    [
      'watchlist action',
      '<section class="saved-systems"><button class="kit-pill">Watch</button></section>',
    ],
  ])('dresses an opted-in %s as a key', (_name, markup) => {
    main.innerHTML = markup;
    const action = main.querySelector('button, a')!;
    const corners = action.classList.contains('primary-button')
      ? '--radius-main'
      : action.getAttribute('role') === 'tab'
        ? '--radius-sm'
        : '--radius-key';
    expect(getComputedStyle(action).borderRadius).toBe(resolveToken(corners));
    if (action.classList.contains('primary-button')) {
      expect(getComputedStyle(action).backgroundImage).toContain(
        'linear-gradient',
      );
      expect(getComputedStyle(action).color).toBe('rgb(28, 13, 0)');
    }
  });

  it.each([
    ['bare button', '<button>Unclassified control</button>'],
    [
      'Inspect body row',
      '<div class="system-map-browser"><ol><li><button>Body</button></li></ol></div>',
    ],
    [
      'watchlist row',
      '<section class="saved-systems"><div class="row-actions"><button>Saved system</button></div></section>',
    ],
    [
      'compare system name',
      '<section class="compare-panel"><button class="system-name">Compared system</button></section>',
    ],
    [
      'nearby system row',
      '<div class="nearby-systems"><button>Nearby system</button></div>',
    ],
    [
      'map label',
      '<button class="galaxy-label--system" data-map-interactive>Map system</button>',
    ],
    [
      'unclassified map control',
      '<button data-map-interactive>Map control</button>',
    ],
  ])('does not dress a %s as a key', (_name, markup) => {
    main.innerHTML = markup;
    const button = main.querySelector('button')!;
    const matchingSkins = stylesheet.children.flatMap((rule) => {
      if (rule.type !== 'Rule') return [];
      const paintsAction = rule.block.children.some(
        (declaration) =>
          declaration.type === 'Declaration' &&
          ((declaration.property === 'border-radius' &&
            /var\(--radius-(?:key|main)\)/u.test(declaration.value)) ||
            (/^background(?:-color)?$/.test(declaration.property) &&
              /var\(--(?:key|main)-face/u.test(declaration.value))),
      );
      if (!paintsAction) return [];
      return rule.prelude.children.flatMap((part) => {
        const ruleSelector = appCss.slice(part.start, part.end);
        // Pseudo-elements cannot style the button itself; jsdom also rejects
        // Firefox's range-track pseudo-element in Element.matches().
        return !ruleSelector.includes('::') && button.matches(ruleSelector)
          ? [ruleSelector]
          : [];
      });
    });
    expect(matchingSkins).toEqual([]);
    expect(getComputedStyle(button).borderRadius).not.toBe(
      resolveToken('--radius-key'),
    );
  });

  it('keeps the generated switch thumb opt-in so existing switches keep one indicator', () => {
    main.innerHTML =
      '<button class="layer-switch" role="switch" aria-checked="true">' +
      '<span class="switch-track" aria-hidden="true"><span></span></span>Known-system density</button>' +
      '<button class="kit-switch" role="switch" aria-checked="false">Kit</button>';
    const existing = main.querySelector('.layer-switch')!;
    const kit = main.querySelector('.kit-switch')!;
    const switchSelectors = stylesheet.children.flatMap((rule) => {
      if (rule.type !== 'Rule') return [];
      return rule.prelude.children.flatMap((part) => {
        const ruleSelector = appCss.slice(part.start, part.end);
        return ruleSelector.includes("[role='switch']") ? [ruleSelector] : [];
      });
    });
    expect(switchSelectors.length).toBeGreaterThan(0);
    for (const selector of switchSelectors) {
      const base = selector.replace(/::after$/, '');
      expect(existing.matches(base)).toBe(false);
      expect(base.includes('.kit-switch')).toBe(true);
    }
    expect(
      kit.matches(":where(#main-content, .overlay) .kit-switch[role='switch']"),
    ).toBe(true);
  });
});
