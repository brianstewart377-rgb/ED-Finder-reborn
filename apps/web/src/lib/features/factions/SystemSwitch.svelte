<script lang="ts">
  // System is two pages in one tab: looking a system up, and the factions of
  // the member's own systems. This is the way from one to the other, in the
  // title row of both.
  import { resolve } from '$app/paths';
  import Switch from '$lib/components/kit/Switch.svelte';

  let { on }: { on: 'look-up' | 'factions' } = $props();
</script>

<Switch
  label="Look up or Factions"
  value={on}
  options={[
    { value: 'look-up', text: 'Look up', href: resolve('/system') },
    { value: 'factions', text: 'Factions', href: resolve('/system/factions') },
  ]}
/>
