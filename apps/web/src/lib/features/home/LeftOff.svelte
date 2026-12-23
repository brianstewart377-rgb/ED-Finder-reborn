<script lang="ts">
  // "Where you left off": after a long trip, the builds that have dropped out
  // of Haul's sum meanwhile, with one press that counts them again.
  import Key from '$lib/components/kit/Key.svelte';
  import { countBuilds } from '$lib/features/haul/build-marks';
  import { buildNames, tonnes } from '$lib/features/haul/haul';
  import { LANGUAGE } from '$lib/words/figures';
  import type { LeftOff } from './now';

  let {
    left,
    more,
    now,
  }: {
    left: LeftOff;
    /** Another build is in hand already. */
    more: boolean;
    now: Date;
  } = $props();

  const NAMED = 3;
  const count = $derived(left.builds.length);
  /** With the year when it is not this one. */
  const day = $derived.by(() => {
    const at = new Date(left.at);
    return new Intl.DateTimeFormat(LANGUAGE, {
      day: 'numeric',
      month: 'long',
      ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    }).format(at);
  });
  const names = $derived(
    left.builds.slice(0, NAMED).map((build) => buildNames(build).site),
  );
  const say = (on: boolean) =>
    void countBuilds(
      left.builds.map((build) => build.market_id),
      on,
    );
</script>

<section
  class="kit-panel left-off"
  aria-labelledby="left-off-title"
  data-testid="now-left-off"
>
  <div class="words">
    <h2 id="left-off-title">Where you left off</h2>
    <p>
      <strong
        >{count}{more ? ' more' : ''}
        {count === 1 ? 'build' : 'builds'}, last read {day}, {tonnes(
          left.left_t,
        )} to go.</strong
      >
      {names.join(', ')}{count > NAMED ? ` and ${count - NAMED} more` : ''}
    </p>
  </div>
  <div class="keys">
    <Key kind={more ? 'quiet' : 'main'} onclick={() => say(true)}
      >Go on with {count === 1 ? 'it' : 'them'}</Key
    >
    <Key
      title="They stay in Haul's list, and are not added up"
      onclick={() => say(false)}>Leave {count === 1 ? 'it' : 'them'}</Key
    >
  </div>
</section>

<style>
  .left-off {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.7rem 1.2rem;
    margin-bottom: 0.9rem;
    padding: 0.9rem 1rem;
  }
  .words {
    flex: 1 1 18rem;
    min-width: 0;
  }
  h2 {
    margin: 0 0 0.2rem;
    font-size: 1.15rem;
  }
  p {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.92rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  strong {
    display: block;
    color: var(--text);
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
</style>
