<script lang="ts">
  // The planets of one system, a line each: what may live there, how sure that
  // is, what it pays, and whether the first-time bonus is probably still there.
  import type { ExobiologyTarget } from '$lib/api/client';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import CodexMark from './CodexMark.svelte';
  import type { Whose } from './codex-mark';
  import {
    bonusBadge,
    bonusReason,
    chanceReason,
    chanceText,
    eachWithItsChance,
    farOut,
    leading,
    millions,
    onDay,
    planetPay,
    shortBody,
  } from './exobiology';

  let {
    planets,
    system,
    now,
    why = false,
    passed = {},
    whose = null,
  }: {
    planets: readonly ExobiologyTarget[];
    /** The system's name, which the planets' names begin with. */
    system: string;
    now: Date;
    /** With the reasons behind the figure and the badge. */
    why?: boolean;
    /** When the member flew past those they never sampled, by number. */
    passed?: Readonly<Record<string, string>>;
    /** Whose codex the marks go by: the one who is picked, or all of theirs. */
    whose?: Whose | null;
  } = $props();

  const TONES = { good: 'good', fair: 'plain', poor: 'quiet' } as const;
</script>

<ul class="planets">
  {#each planets as planet (planet.body_id)}
    {@const badge = bonusBadge(planet, now)}
    {@const first = leading(planet)}
    {@const flownPast = passed[planet.body_id]}
    <li>
      <span class="which"
        ><strong>Planet {shortBody(planet, system)}</strong>
        {#if planet.landing === 'old_record'}<span class="check"
            >check you can land</span
          >{/if}
        <small
          >{[eachWithItsChance(planet), farOut(planet)]
            .filter(Boolean)
            .join(' · ')}</small
        >
        {#if flownPast}<small data-flown-past
            >You flew past on {onDay(flownPast)} and never sampled it</small
          >{/if}</span
      >
      <span class="figures"
        >{#if why}<Term
            label={chanceText(first)}
            help={`${chanceReason(planet, first)} It pays ${millions(first.value_cr)}, or ${millions(first.value_with_bonus_cr)} with the first-time bonus.`}
          />{:else}{chanceText(first)}{/if} · {planetPay(planet)}</span
      >
      <Badge tone={TONES[badge.tone]}
        >{#if why}<Term
            label={badge.text}
            help={bonusReason(planet)}
          />{:else}{badge.text}{/if}</Badge
      >
      <CodexMark target={planet} {whose} />
    </li>
  {/each}
</ul>

<style>
  .planets {
    display: grid;
    align-content: start;
    gap: 0.45rem;
    margin: 0;
    padding: 0.55rem 0.7rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
    font-size: 0.85rem;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.15rem 0.7rem;
  }
  li + li {
    padding-top: 0.45rem;
    border-top: 1px solid var(--line);
  }
  .which {
    flex: 1 1 8rem;
    min-width: 0;
  }
  .which small {
    display: block;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .check {
    color: var(--warn);
    font-size: 0.78rem;
  }
  .figures {
    font-variant-numeric: tabular-nums;
    font-weight: 650;
  }
</style>
