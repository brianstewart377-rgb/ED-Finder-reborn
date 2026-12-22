<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { Compass } from '@lucide/svelte';
  import { findHome } from '$lib/features/explore/find-home';
  import AccountControls from './AccountControls.svelte';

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
    <span class="brand-mark"
      ><Compass size={25} strokeWidth={1.5} aria-hidden="true" /></span
    >
    <span class="brand-name"
      ><strong>ED:</strong>FINDER<small>ELITE DANGEROUS COMPANION</small></span
    >
  </a>
  <nav aria-label="Product journey">
    {#each links as link (link.path)}
      <a
        href={resolve(link.href)}
        aria-current={current(link.path) ? 'page' : undefined}>{link.label}</a
      >
    {/each}
  </nav>
  <AccountControls />
</header>
