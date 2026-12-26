<script lang="ts">
  // "What is sent": all there is to know about ED-Finder's EDMC plugin beyond
  // how to install it. It is long, so it stands in a side panel.
  import { asset } from '$app/paths';
  import {
    BOXES,
    NEVER_SENT,
    SENT_EACH_MINUTE,
    SENT_FOR_HAUL,
    SENT_IF_USED,
    type Sent,
  } from './plugin-sent';
</script>

{#snippet list(rows: readonly Sent[])}
  <dl>
    {#each rows as { when, what } (when)}
      <div>
        <dt>{when}</dt>
        <dd>{what}</dd>
      </div>
    {/each}
  </dl>
{/snippet}

<div class="plugin-sent">
  <h3>Always, for Haul</h3>
  <p>As you play, each with its time and your commander's Frontier ID.</p>
  {@render list(SENT_FOR_HAUL)}
  <h3>Always, for whose place the pages go by</h3>
  {@render list([SENT_EACH_MINUTE])}
  <h3>If you use these</h3>
  {@render list(SENT_IF_USED)}
  <h3>Only with its box ticked</h3>
  {@render list(BOXES.map(({ name, sent }) => ({ when: name, what: sent })))}
  <p>
    Only you can see what the boxes send. To stop one, untick it and press Save
    or OK.
  </p>
  <h3>Never sent</h3>
  <p data-testid="plugin-never-sent">
    {NEVER_SENT.charAt(0).toUpperCase() + NEVER_SENT.slice(1)} Your credits and your
    carrier's bank balance never leave your PC from version 0.8.1 on.
  </p>
  <h3>What you see in EDMC</h3>
  <figure>
    <img
      src={asset('/assets/plugin-tracker.webp')}
      alt="The tracker at a market: a build's name and how far along it is, what to buy here, and the goods still needed with what is in the ship and on the carrier."
      width="383"
      height="412"
      loading="lazy"
    />
    <figcaption>
      <strong>The tracker.</strong> A small window that stays on top of the game while
      you haul: what your builds still need, what is in your ship and on your carrier,
      and what to load now. Press Show tracker in EDMC's window. It needs plugin 0.9.0
      or newer, and the game in Borderless. Planned builds you tick in Haul count
      too, from 0.12.0.
    </figcaption>
  </figure>
  <p>
    EDMC's window also says whether anyone has walked on a planet you scan. That
    needs no key.
  </p>
</div>

<style>
  .plugin-sent {
    display: grid;
    gap: 0.6rem;
    font-size: 0.9rem;
    line-height: 1.5;
  }
  h3,
  p,
  dl,
  dd,
  figure {
    margin: 0;
  }
  h3:not(:first-child) {
    margin-top: 0.6rem;
  }
  dl > div {
    padding: 0.4rem 0;
    border-top: 1px solid var(--line);
  }
  dt {
    font-weight: 650;
  }
  dd {
    color: var(--text-muted);
  }
  figure {
    display: grid;
    gap: 0.6rem;
  }
  img {
    width: min(18rem, 100%);
    height: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
</style>
