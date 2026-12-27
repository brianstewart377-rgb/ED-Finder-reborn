<script lang="ts">
  // For a member with nothing to show yet: a way to start for each kind of
  // player. Each works at once, with nothing installed and no journal here. The
  // one who hauls for a friend has the friend's build there, once it is shared.
  // The plugin comes after them, and is gone from here once it sends all it can.
  import { ChevronRight, Flag, Package, Sprout } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import type { HaulSharedBuild } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import { findClaimable } from '$lib/features/explore/find-link';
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

  /** What a friend types to share a build with them. */
  const name = $derived(
    $auth.user?.commander_names?.[0] ?? $auth.user?.commander_name,
  );
  const friends = $derived(shared[0]);
  const haul = $derived(
    friends
      ? {
          icon: Package,
          title: 'Help haul',
          words: `${friends.owner_name} is building ${buildNames(friends).site}: ${tonnes(friends.needs.left_t).replace(' ', '\u00a0')} to go.${
            shared.length > 1
              ? ` ${shared.length - 1} more ${shared.length === 2 ? 'build is' : 'builds are'} shared with you.`
              : ''
          }`,
          href: resolve(
            `/build/haul?build=${friends.market_id}` as '/build/haul',
          ),
        }
      : {
          icon: Package,
          title: 'Haul for a friend',
          words: `Ask them to share their build with ${name ?? 'you'}. Then what to buy, and where, is here.`,
          href: resolve('/build/haul'),
        },
  );
  const ways = $derived([
    // That is what most of those came for whom a build is shared with.
    ...(friends ? [haul] : []),
    {
      icon: Sprout,
      title: 'Find life worth millions',
      words: 'Say where you are, and see which planets near you to land on.',
      href: resolve('/exobiology'),
    },
    {
      icon: Flag,
      title: 'Claim a system',
      words: 'Pick an economy, and see the best places you can claim now.',
      href: resolve(findClaimable()),
    },
    ...(friends ? [] : [haul]),
  ]);
  const setUp = $derived(
    !plugin
      ? {
          title: 'Then get the plugin',
          words:
            'What you build is then here by itself, and what you fly and sample once you tick a box for it. One press brings what you did before.',
        }
      : !journals
        ? {
            title: 'Send your flights too',
            words:
              'The plugin is running. Tick “Send my exploration to ED-Finder” in its settings, then press Send past journals.',
          }
        : null,
  );
</script>

<section aria-labelledby="first-steps" data-testid="now-first-steps">
  <h2 id="first-steps">
    {setUp ? 'Three ways to start' : 'Nothing on the go'}
  </h2>
  {#if !plugin}<p>Each works now, with nothing to install.</p>{/if}
  <ul>
    {#each ways as { icon: Icon, ...way } (way.title)}
      <li>
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved above -->
        <a class="kit-tile" href={way.href}>
          <span class="icon" aria-hidden="true"><Icon size={34} /></span>
          <span class="words">
            <strong>{way.title}</strong>
            <span>{way.words}</span>
          </span>
        </a>
      </li>
    {/each}
  </ul>
  {#if setUp}
    <a class="kit-tile set-up" href={resolve('/account')}>
      <span class="words">
        <strong>{setUp.title}</strong>
        <span>{setUp.words}</span>
      </span>
      <ChevronRight aria-hidden="true" size={20} />
    </a>
  {/if}
</section>

<style>
  h2 {
    margin: 0;
    padding-inline: 0.35rem;
    font-size: 1.35rem;
  }
  p {
    margin: 0.15rem 0 0;
    padding-inline: 0.35rem;
    color: var(--text-muted);
    font-size: 0.92rem;
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
    gap: 0.8rem;
    margin: 0.7rem 0 0;
    padding: 0;
    list-style: none;
  }
  a {
    display: flex;
    align-items: center;
    gap: 1rem;
    text-decoration: none;
  }
  li a {
    height: 100%;
    padding: 1.1rem 1.2rem;
  }
  .set-up {
    justify-content: space-between;
    margin-top: 0.8rem;
    padding: 0.8rem 1.2rem;
    color: var(--text-on-plate);
  }
  .set-up > :global(svg) {
    flex: none;
  }
  .icon {
    display: grid;
    flex: none;
    place-items: center;
    min-width: 2.6rem;
    color: var(--number);
  }
  .words {
    display: grid;
    gap: 0.2rem;
    min-width: 0;
    color: var(--text-on-plate);
    font-size: 0.88rem;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .words strong {
    color: var(--heading-on-plate);
    font-family: var(--font-hud);
    font-size: 1.3rem;
    line-height: 1.15;
  }
  .set-up .words strong {
    font-size: 1.1rem;
  }
</style>
