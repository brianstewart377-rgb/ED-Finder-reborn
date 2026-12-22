<script lang="ts">
  // Build is two pages in one tab: Plan, and Haul. This is the way from one
  // to the other, in the title row of both. The system that is open goes
  // along in the address, so going there and back loses nothing; with none
  // open, Plan is the page of systems to choose from.
  import { resolve } from '$app/paths';
  import Switch from '$lib/components/kit/Switch.svelte';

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

<Switch
  label="Plan or Haul"
  value={on}
  options={[
    { value: 'plan', text: 'Plan', href: planHref },
    { value: 'haul', text: 'Haul', href: haulHref },
  ]}
/>
