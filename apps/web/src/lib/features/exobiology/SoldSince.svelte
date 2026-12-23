<script lang="ts">
  // Under a figure that is not today's: one line, and the way to a newer one.
  import BringButton from './BringButton.svelte';

  let {
    nothing = false,
    end = null,
    onbring,
  }: {
    /** There was nothing on board. */
    nothing?: boolean;
    /** Whose journals end first, where they end at different times. */
    end?: string | null;
    /** Opens what this member has to do. */
    onbring: () => void;
  } = $props();
</script>

<p class="sold-since" data-testid="sold-since">
  {end ?? ''}
  {nothing ? 'Played since?' : 'Sold or lost since?'}
  <BringButton words="Bring it up to date" onpress={onbring} />
</p>

<style>
  .sold-since {
    margin: 0;
    font-size: 0.95rem;
    line-height: 1.5;
  }
</style>
