<script lang="ts">
  import type { MyRoute, RouteStop } from '$lib/api/client';
  import { createMyRoute } from './my-route.svelte';
  import ToEdmc from './ToEdmc.svelte';

  let {
    stops,
    behind,
    part,
  }: {
    stops: RouteStop[];
    behind?: (route: MyRoute) => number;
    part?: (route: MyRoute) => MyRoute;
  } = $props();
  const route = createMyRoute();
</script>

<ToEdmc {route} {stops} {behind} {part} kind="trip" note="One at a time." />
