<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { findHome } from '$lib/features/explore/find-link';
  import AccountControls from './AccountControls.svelte';
  import BrandLogo from './BrandLogo.svelte';
  import GoToKey from './go-to/GoToKey.svelte';
  import LookSwitch from './LookSwitch.svelte';

  // Find opens on Find by economy. Build is Plan and Haul.
  const links = [
    { path: '/find', href: findHome(), label: 'Find' },
    { path: '/map', href: '/map', label: 'Map' },
    { path: '/system', href: '/system', label: 'System' },
    { path: '/build', href: '/build', label: 'Build' },
    { path: '/exobiology', href: '/exobiology', label: 'Exobiology' },
  ] as const;

  /** A page belongs to its menu item, and so do the pages under it. */
  function current(path: string): boolean {
    return `${page.url.pathname}/`.startsWith(`${path}/`);
  }
</script>

<header class="workspace-header">
  <a class="brand" href={resolve('/')} aria-label="ED-Finder V3 home">
    <BrandLogo />
  </a>
  <nav aria-label="Product journey">
    {#each links as link (link.path)}
      <a
        href={resolve(link.href)}
        aria-current={current(link.path) ? 'page' : undefined}>{link.label}</a
      >
    {/each}
  </nav>
  <GoToKey />
  <LookSwitch />
  <AccountControls />
</header>
