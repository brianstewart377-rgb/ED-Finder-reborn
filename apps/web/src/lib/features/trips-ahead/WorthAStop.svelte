<script lang="ts">
  // "Worth a stop?", in a planned trip: the key, and the
  // panel that lists it (./OnTheWay.svelte). Nothing is asked before it is
  // pressed.
  import { Lightbulb } from '@lucide/svelte';
  import type { TripAheadStop } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import type { Point } from '$lib/features/exobiology/good-order';
  import type { Places } from '$lib/galaxy-map/numbered-stops';
  import OnTheWay from './OnTheWay.svelte';
  import { REACH_LY } from './worth-a-stop';

  let {
    stops,
    done,
    places,
    start,
    startAt,
    waiting = false,
    rangeLy,
    endsThere,
    noted,
    onstops,
  }: {
    stops: readonly TripAheadStop[];
    /** How many of them are behind the member. */
    done: number;
    places: Places;
    /** The system they set out from, by its number, where that is no stop. */
    start: string | null;
    /** Where the way that is left begins. */
    startAt: Point | null;
    /** It is not known yet where they set out from: a look now would leave out
     *  the way to the first stop. */
    waiting?: boolean;
    rangeLy: number | null;
    endsThere: boolean;
    /** A stop with the member's own note, and no more words than it can hold. */
    noted: (stop: TripAheadStop) => TripAheadStop;
    /** Put these in the trip, and what to say of it. */
    onstops: (stops: TripAheadStop[], words: string) => void;
  } = $props();

  let open = $state(false);
  /** The systems of the way that is left, from where it begins. */
  const way = $derived([
    ...(start !== null
      ? [start]
      : stops.slice(done && done - 1, done).map((one) => one.system_id64)),
    ...stops
      .slice(done)
      .map((one) => one.system_id64)
      .filter((id64) => places[id64]),
  ]);
</script>

<Key
  disabled={!open && (waiting || way.length < 2)}
  aria-expanded={open}
  onclick={() => (open = true)}
  title="What is worth a stop on the way?"
  data-worth-a-stop
>
  {#snippet icon()}<Lightbulb aria-hidden="true" size={15} />{/snippet}
  Worth a stop?
</Key>
<SidePanel
  id="worth-a-stop"
  heading="Worth a stop on the way"
  subtitle={`Planets that pay well for exobiology, at most ${REACH_LY} ly from the line between your stops`}
  {open}
  onclose={() => (open = false)}
>
  <OnTheWay
    {way}
    {stops}
    {done}
    {places}
    {startAt}
    {rangeLy}
    {endsThere}
    {noted}
    {onstops}
  />
</SidePanel>
