<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { Compass } from '@lucide/svelte';
  import { findHome } from '$lib/features/explore/find-home';
  import AccountControls from './AccountControls.svelte';

  // Explore opens on Find by economy.
  const links = [
    { path: '/explore', href: findHome(), label: 'Explore' },
    { path: '/map', href: '/map', label: 'Map' },
    { path: '/inspect', href: '/inspect', label: 'Inspect' },
    { path: '/plan', href: '/plan', label: 'Plan' },
    { path: '/haul', href: '/haul', label: 'Haul' },
    { path: '/exobiology', href: '/exobiology', label: 'Exobiology' },
  ] as const;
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
        aria-current={page.url.pathname === link.path ? 'page' : undefined}
        >{link.label}</a
      >
    {/each}
  </nav>
  <AccountControls />
</header>
