<script lang="ts">
  // Beside "One trip finishes it" (haul/next-trip.ts): the carrier to load at
  // and then the site are the next stops in EDMC. Nothing where it is not known
  // where the carrier is, or where both are in one system.
  //
  //   <LoadAndBring loads={trip.from} whose={trip.whose} site={build} carriers={places} />
  import type { HaulCarrierPlace } from '$lib/api/client';
  import { loadAndBring, type Site, type ToLoad } from './load-and-bring';
  import StopsInEdmc from './StopsInEdmc.svelte';

  let {
    loads,
    whose = null,
    site,
    carriers,
  }: {
    loads: readonly ToLoad[];
    /** The commander who flies it, by name; null for the only one. */
    whose?: string | null;
    site: Site;
    /** Where they are (createHaulPlaces, or getHaulCarriers). */
    carriers: readonly HaulCarrierPlace[];
  } = $props();
  const stops = $derived(loadAndBring(loads, site, carriers));
</script>

<StopsInEdmc
  {stops}
  words="Load there, then bring it"
  about={site.site_name ?? site.system_name ?? ''}
  what={stops.length > 2
    ? 'your carriers, then the site'
    : 'your carrier, then the site'}
  commander={whose}
/>
