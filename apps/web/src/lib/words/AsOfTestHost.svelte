<script lang="ts">
  import { asOf } from '$lib/features/haul/haul';

  let { at }: { at: string } = $props();
</script>

<p role="status">{asOf(at)}</p>
