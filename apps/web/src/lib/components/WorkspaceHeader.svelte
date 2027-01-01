<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { findHome } from '$lib/features/explore/find-link';
  import AccountControls from './AccountControls.svelte';
  import BrandLogo from './BrandLogo.svelte';
  import GoToKey from './go-to/GoToKey.svelte';
  import LookSwitch from './LookSwitch.svelte';

  // Now is the front page. Find opens on Find by economy. Build is Plan and
  // Haul. On a phone the menu stands at the foot of the screen (app.css).
  const links = [
    { path: '/', href: '/', label: 'Now' },
    { path: '/find', href: findHome(), label: 'Find' },
    { path: '/map', href: '/map', label: 'Map' },
    { path: '/system', href: '/system', label: 'System' },
    { path: '/build', href: '/build', label: 'Build' },
    { path: '/mining', href: '/mining', label: 'Mining' },
    { path: '/exobiology', href: '/exobiology', label: 'Exobiology' },
  ] as const;

  /** A page belongs to its menu item, and so do the pages under it. */
  function current(path: string): boolean {
    return path === '/'
      ? page.url.pathname === '/'
      : `${page.url.pathname}/`.startsWith(`${path}/`);
  }
</script>

<header class="workspace-header">
  <a class="brand" href={resolve('/')} aria-label="ED-Finder, to Now">
    <BrandLogo />
  </a>
  <nav aria-label="Pages">
    {#each links as link (link.path)}
      <a
        href={resolve(link.href)}
        aria-current={current(link.path) ? 'page' : undefined}
        >{#if link.path === '/exobiology'}<span
            >Exo<span class="rest">biology</span></span
          >{:else}{link.label}{/if}</a
      >
    {/each}
  </nav>
  <GoToKey />
  <LookSwitch />
  <AccountControls />
</header>

<style>
  @media (max-width: 40rem) {
    .rest {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
</style>
