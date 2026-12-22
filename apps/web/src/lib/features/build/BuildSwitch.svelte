<script lang="ts">
  // Build is two pages in one tab: Plan, and Haul. This is the way from one
  // to the other, in the title row of both. The system that is open goes
  // along in the address, so going there and back loses nothing; with none
  // open, Plan is the page of systems to choose from.
  import { resolve } from '$app/paths';

  let {
    on,
    system = null,
  }: {
    /** The page the member is on. */
    on: 'plan' | 'haul';
    /** The number of the system that is open, if one is. */
    system?: string | null;
  } = $props();

  const planHref = $derived(
    system ? resolve(`/build/plan?system=${system}`) : resolve('/build'),
  );
  const haulHref = $derived(
    system ? resolve(`/build/haul?system=${system}`) : resolve('/build/haul'),
  );
</script>

<!-- eslint-disable svelte/no-navigation-without-resolve -- resolved above -->
<nav class="build-switch" aria-label="Plan or Haul">
  <a href={planHref} aria-current={on === 'plan' ? 'page' : undefined}>Plan</a>
  <a href={haulHref} aria-current={on === 'haul' ? 'page' : undefined}>Haul</a>
</nav>

<!-- eslint-enable svelte/no-navigation-without-resolve -->

<style>
  nav.build-switch {
    display: inline-flex;
    flex: none;
    flex-wrap: nowrap;
    gap: 0.2rem;
    margin: 0;
    padding: 0.2rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-pill);
    background: var(--panel-sunken);
    font-size: 0.95rem;
  }
  a {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 5rem;
    min-height: 2.25rem;
    padding: 0.25rem 1rem;
    border-radius: var(--radius-pill);
    color: var(--text-muted);
    text-decoration: none;
  }
  a:hover {
    color: var(--text);
  }
  /* Marked by its shape and weight as well as its colour. */
  nav.build-switch a[aria-current='page'] {
    background: var(--neon-soft);
    box-shadow: inset 0 0 0 1px var(--neon);
    color: var(--text);
    font-weight: 650;
    text-decoration: none;
  }
</style>
