<script lang="ts">
  // What lives in one system, for its own page: a line for each planet with life,
  // in the figures the targets and EDMC have. Nothing at all while there is no
  // answer: the page is complete without it.
  import Badge from '$lib/components/kit/Badge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import CodexMark from './CodexMark.svelte';
  import { bonusBadge, bonusReason, shortBody } from './exobiology';
  import {
    lifeInAll,
    lifeOnPlanet,
    lifePays,
    namesOf,
    notCounted,
    sampledBefore,
    withLife,
  } from './system-life';
  import type { SystemLife } from './system-life.svelte';

  let {
    of,
    now = new Date(),
    onbody,
  }: {
    of: SystemLife;
    now?: Date;
    /** Shows a body on the page, by its number there. */
    onbody?: (bodyId: string) => void;
  } = $props();

  const life = $derived(of.life);
  const planets = $derived(life ? withLife(life) : []);
  const open = $derived(life ? notCounted(life) : []);
  const TONES = { good: 'good', fair: 'plain', poor: 'quiet' } as const;
</script>

{#if of.failed}
  <Panel title="Life" data-testid="system-life">
    <p>
      The life here could not be read just now.
      <Key onclick={() => void of.retry()}>Try again</Key>
    </p>
  </Panel>
{:else if life && (planets.length > 0 || open.length > 0)}
  <Panel title="Life" data-testid="system-life">
    {#if planets.length > 0}
      <p class="sum" data-testid="system-life-sum">
        <strong>{lifeInAll(life)}</strong>{#if life.nobody_lives_yet}. There is
          a station or a building site here. Whether the first-time bonus still
          pays is not known.{:else if life.lived_in}. People live here, so the
          first-time bonus is gone.{/if}
      </p>
      <ul>
        {#each planets as one (one.body_id)}
          {@const name = shortBody(one, life.system.name)}
          {@const pays = lifePays(one, life.lived_in)}
          {@const before = sampledBefore(one)}
          <li class:done={one.done}>
            {#if onbody}
              <button type="button" onclick={() => onbody(one.body_id)}
                >{name}</button
              >
            {:else}<strong>{name}</strong>{/if}
            <span class="what"
              >{lifeOnPlanet(one)}{#if pays}<small>{pays}</small
                >{/if}{#if before}<small data-testid="system-life-before"
                  >{before}</small
                >{/if}</span
            >
            {#if one.done}
              <Badge tone="quiet">Sampled</Badge>
            {:else}
              {#if one.sampled > 0}<Badge tone="plain"
                  >{one.sampled} of {one.biological_signals ?? '?'} sampled</Badge
                >{/if}
              {#if !life.lived_in}
                {@const badge = bonusBadge(one, now)}
                <Badge tone={TONES[badge.tone]}
                  ><Term label={badge.text} help={bonusReason(one)} /></Badge
                >
              {/if}
              {#if one.target}<CodexMark
                  target={one.target}
                  whose={null}
                />{/if}
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if open.length > 0}
      <p class="open" data-testid="system-life-open">
        Nobody has counted the life on {namesOf(life, open)}.
      </p>
    {/if}
  </Panel>
{/if}

<style>
  p {
    margin: 0;
  }
  ul {
    display: grid;
    margin: 0.5rem 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.2rem 0.7rem;
    padding: 0.45rem 0;
    border-top: 1px solid var(--line);
  }
  li > strong,
  li > button {
    flex: 0 0 4.5rem;
    text-align: start;
  }
  button {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 700;
    text-decoration: underline;
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .what {
    flex: 1 1 14rem;
    min-width: 0;
  }
  .what::first-letter {
    text-transform: uppercase;
  }
  small {
    display: block;
    color: var(--text-muted);
  }
  .done {
    color: var(--text-muted);
  }
  .open {
    margin-top: 0.5rem;
    color: var(--text-muted);
  }
</style>
