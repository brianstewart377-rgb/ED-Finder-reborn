<script lang="ts">
  import PlanAccountNotice from './PlanAccountNotice.svelte';
  import PlanKept from './PlanKept.svelte';

  let {
    system = null,
    oncopies,
  }: { system?: string | null; oncopies?: () => void } = $props();
</script>

<main><PlanKept /><PlanAccountNotice {system} {oncopies} /></main>
