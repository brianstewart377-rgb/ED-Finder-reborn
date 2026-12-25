<script lang="ts">
  // A find at a glance: a small picture of it, or a ball in its colour where
  // there is none, or it does not come. Only for the eye: its name stands beside
  // it.
  let {
    paint = 'var(--cool)',
    picture = null,
    wide = false,
  }: {
    paint?: string;
    picture?: string | null;
    /** Others beside it have a picture: as wide as they, so that the names stand
     * in line. */
    wide?: boolean;
  } = $props();
  let missing = $state<string | null>(null);
</script>

<span class={['swatch', { wide }]} aria-hidden="true" style:--paint={paint}>
  {#if picture && picture !== missing}
    <img
      src={picture}
      alt=""
      width="160"
      height="100"
      loading="lazy"
      decoding="async"
      onerror={() => (missing = picture)}
    />
  {:else}
    <i></i>
  {/if}
</span>

<style>
  .swatch {
    display: grid;
    flex: none;
    place-items: center;
  }
  .wide {
    width: 3.6rem;
    height: 2.25rem;
  }
  img {
    width: 100%;
    height: 100%;
    border: 1.5px solid var(--paint);
    border-radius: var(--radius-sm);
    object-fit: cover;
  }
  i {
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 50%;
    background: radial-gradient(
      circle at 34% 28%,
      color-mix(in srgb, var(--paint) 35%, var(--text)),
      var(--paint) 48%,
      color-mix(in srgb, var(--paint) 62%, var(--bg-void))
    );
    box-shadow: 0 0 9px color-mix(in srgb, var(--paint) 55%, transparent);
  }
</style>
