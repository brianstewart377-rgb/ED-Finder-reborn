<script lang="ts">
  import type { MyRoute, RouteStop } from '$lib/api/client';
  import { createMyRoute } from './my-route.svelte';
  import ToEdmc from './ToEdmc.svelte';

  let {
    stops,
    kind = 'trip',
    behind,
    part,
  }: {
    stops: RouteStop[];
    kind?: MyRoute['kind'];
    behind?: (route: MyRoute) => number;
    part?: (route: MyRoute) => MyRoute;
  } = $props();
  const route = createMyRoute();
</script>

<ToEdmc {route} {stops} {behind} {part} {kind} note="One at a time." />
