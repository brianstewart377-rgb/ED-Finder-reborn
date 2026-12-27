<script lang="ts">
  import { createSystemLife } from './system-life.svelte';
  import SystemLife from './SystemLife.svelte';

  const { id64, onbody }: { id64: string; onbody?: (id: string) => void } =
    $props();
  const life = createSystemLife(() => id64);
</script>

<SystemLife of={life} {onbody} />
