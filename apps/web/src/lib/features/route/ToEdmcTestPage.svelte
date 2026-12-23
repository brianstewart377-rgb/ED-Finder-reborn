<script lang="ts">
  import type { MyRoute, RouteStop } from '$lib/api/client';
  import { createMyRoute } from './my-route.svelte';
  import ToEdmc from './ToEdmc.svelte';

  let {
    stops,
    behind,
  }: { stops: RouteStop[]; behind?: (route: MyRoute) => number } = $props();
  const route = createMyRoute();
</script>

<ToEdmc {route} {stops} {behind} kind="trip" note="One at a time." />
