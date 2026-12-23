<script lang="ts">
  // The line under a build's percentage: when it would be done at the pace of
  // the last evenings. A question of its own, asked again only when the build
  // has a newer list, so that nothing else waits for it. No pace, no line.
  import { createQuery } from '@tanstack/svelte-query';
  import { getHaulPace, type HaulBuild } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { auth } from '$lib/auth/auth';
  import Term from '$lib/features/explore/Term.svelte';
  import { doneText, paceHelp, paceOf } from './pace';

  let {
    build,
    dueOn = null,
    now = new Date(),
  }: {
    build: HaulBuild;
    /** The last day for it, when it is a claim's first port. */
    dueOn?: Date | null;
    now?: Date;
  } = $props();

  const account = $derived($auth.user?.account_id ?? '');
  const answer = createQuery(() => ({
    queryKey: queryKeys.haulPace(account, build.market_id, build.read_at),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getHaulPace(build.market_id, signal),
    enabled: account !== '',
    staleTime: Infinity,
    retry: false,
  }));
  const pace = $derived(
    answer.data ? paceOf(answer.data.deliveries, build.progress, now) : null,
  );
  const asked = $derived(
    [...build.needs.goods, ...(build.needs.delivered ?? [])].reduce(
      (sum, good) => sum + good.required,
      0,
    ),
  );
  const tooLate = $derived(pace && dueOn ? pace.doneOn > dueOn : false);
</script>

{#if pace}
  <p class="build-pace" class:late={tooLate} data-testid="build-pace">
    At the pace of your last evenings:
    <Term label={doneText(pace)} help={paceHelp(pace, asked)} />{tooLate
      ? ', after the claim runs out'
      : ''}
  </p>
{/if}

<style>
  .build-pace {
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.5;
  }
  .late {
    color: var(--warn);
  }
  /* The words that can be pressed go to the next line together. */
  .build-pace :global(.term-word) {
    white-space: nowrap;
  }
</style>
