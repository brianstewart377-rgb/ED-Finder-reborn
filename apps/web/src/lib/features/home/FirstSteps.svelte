<script lang="ts">
  // For a member with nothing to show yet: the three things to do first. What
  // is done has its tick. The third is a friend's build, once one is shared
  // with them: that is what most of them came for.
  import { Check } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import type { HaulSharedBuild } from '$lib/api/client';
  import { findHome } from '$lib/features/explore/find-home';
  import { buildNames, tonnes } from '$lib/features/haul/haul';

  let {
    plugin,
    journals,
    shared,
  }: {
    /** Whether the plugin has ever been heard from. */
    plugin: boolean;
    journals: boolean;
    /** The builds others share with them that were read lately, the one read
     * last first. An older one may well be finished. */
    shared: readonly HaulSharedBuild[];
  } = $props();

  const friends = $derived(shared[0]);
  const help = $derived(
    friends && {
      title: 'Help haul',
      words: `${friends.owner_name} is building ${buildNames(friends).site}: ${tonnes(friends.needs.left_t).replace(' ', '\u00a0')} to go.${
        shared.length > 1
          ? ` ${shared.length - 1} more ${shared.length === 2 ? 'build is' : 'builds are'} shared with you.`
          : ''
      }`,
      href: resolve(`/build/haul?build=${friends.market_id}` as '/build/haul'),
      done: false,
    },
  );

  const steps = $derived([
    {
      title: 'Get the plugin',
      words: 'It sends your builds and your carrier while you play.',
      href: resolve('/account'),
      done: plugin,
    },
    {
      title: 'Bring your journals',
      words: 'They show where you have been and what you have not sold.',
      href: resolve('/account'),
      done: journals,
    },
    help ?? {
      title: 'Find a system',
      words: 'Pick an economy and see the best places to build.',
      href: resolve(findHome()),
      done: false,
    },
  ]);
</script>

<section aria-labelledby="first-steps" data-testid="now-first-steps">
  <h2 id="first-steps">
    {plugin && journals
      ? `Nothing on the go. ${help ? 'Help a friend.' : 'Find your next system.'}`
      : 'Three things to do first'}
  </h2>
  <ol>
    {#each steps as step, at (step.title)}
      <li>
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved above -->
        <a class="kit-tile" class:done={step.done} href={step.href}>
          <span class="number" aria-hidden="true"
            >{#if step.done}<Check size={30} />{:else}{at + 1}{/if}</span
          >
          <span class="words">
            <strong>{step.title}</strong>
            <span>{step.done ? 'Done.' : step.words}</span>
          </span>
        </a>
      </li>
    {/each}
  </ol>
</section>

<style>
  h2 {
    margin: 0 0 0.7rem;
    padding-inline: 0.35rem;
    font-size: 1.35rem;
  }
  ol {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
    gap: 0.8rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  a {
    display: flex;
    align-items: center;
    gap: 1rem;
    height: 100%;
    padding: 1.1rem 1.2rem;
    text-decoration: none;
  }
  .number {
    display: grid;
    flex: none;
    place-items: center;
    min-width: 2.6rem;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 3.4rem;
    font-weight: 700;
    line-height: 1;
    text-shadow: var(--number-glow);
  }
  .done .number {
    color: var(--ok);
  }
  .words {
    display: grid;
    gap: 0.2rem;
    color: var(--text-on-plate);
    font-size: 0.88rem;
    line-height: 1.45;
  }
  .words strong {
    color: var(--heading-on-plate);
    font-family: var(--font-hud);
    font-size: 1.3rem;
    line-height: 1.15;
  }
</style>
