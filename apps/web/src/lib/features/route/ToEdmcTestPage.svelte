<script lang="ts">
  import type { MyRoute, RouteStop } from '$lib/api/client';
  import { createMyRoute } from './my-route.svelte';
  import ToEdmc from './ToEdmc.svelte';

  let {
    stops,
    kind = 'trip',
    again,
    part,
  }: {
    stops: RouteStop[];
    kind?: MyRoute['kind'];
    again?: (route: MyRoute) => { stops: RouteStop[]; done: number } | null;
    part?: (route: MyRoute) => MyRoute;
  } = $props();
  const route = createMyRoute();
</script>

<ToEdmc {route} {stops} {again} {part} {kind} note="One at a time." />
