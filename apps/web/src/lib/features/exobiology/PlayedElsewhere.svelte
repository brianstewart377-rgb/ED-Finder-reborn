<script lang="ts">
  // Under what is on board: they have played since on a PC that did not send it,
  // so some of the samples may be sold. The figure stays as it is.
  import { auth } from '$lib/auth/auth';
  import { elsewhereLine, type AsOf } from './as-of';
  import BringButton from './BringButton.svelte';

  let {
    asOf,
    now,
    onbring,
  }: {
    asOf: AsOf | null;
    now: Date;
    /** Opens what this member has to do. `whose`: of several, by name. */
    onbring: (whose: string | null) => void;
  } = $props();
</script>

{#each asOf?.elsewhere ?? [] as one (one.whose)}
  <p data-testid="played-elsewhere">
    {elsewhereLine(one, now, $auth.user?.commander_names)}
    <BringButton
      words={one.pcs.some((pc) =>
        pc.commanders?.some((each) => each.sends_no_exploration),
      )
        ? 'Turn it on'
        : 'Send the missing flights'}
      onpress={() => onbring(one.whose)}
    />
  </p>
{/each}

<style>
  p {
    margin: 0;
    font-size: 0.95rem;
    line-height: 1.5;
  }
</style>
