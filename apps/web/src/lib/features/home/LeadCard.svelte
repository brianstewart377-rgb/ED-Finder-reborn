<script lang="ts">
  // The large card of the front page: what the member is doing now. Over the
  // black hole from the front door it says what it is about, up to three lines
  // that matter most, two figures, one instrument, and what to press.
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import type { HTMLAttributes } from 'svelte/elements';
  import { asset } from '$app/paths';
  import SystemName from '$lib/components/kit/SystemName.svelte';

  let {
    eyebrow,
    name,
    system = false,
    onName,
    under,
    step,
    read,
    dial,
    list,
    said,
    numbers,
    when,
    acts,
    ...rest
  }: {
    /** What is going on, and whose it is. */
    eyebrow: string;
    name: string;
    /** The name is a system's, which can be copied. */
    system?: boolean;
    /** What the page notices of that name. */
    onName?: Attachment<HTMLElement>;
    under?: Snippet;
    /** What to do next, where that is one thing. */
    step?: Snippet;
    /** How old it is, or from where. */
    read?: string;
    dial?: Snippet;
    list?: Readonly<{
      title: string;
      /** What the bars say, where the rows have them. */
      bar?: string;
      rows: readonly Readonly<{
        id: string;
        text: string;
        figure?: string;
        /** How much of it is done, from 0 to 1: an orange bar says nothing else
         * (docs/look.md). None: no bar. */
        share?: number;
        /** A line under it. */
        note?: string;
      }>[];
      more?: string;
      testid?: string;
    }>;
    /** What stands in place of the list. */
    said?: string;
    numbers?: Snippet;
    when?: Snippet;
    acts: Snippet;
  } & HTMLAttributes<HTMLElement> = $props();

  const SKY = `url('${asset('/assets/home-hero-black-hole-1920.webp')}')`;
  const uid = $props.id();
</script>

<section {...rest} class="kit-panel lead" aria-labelledby={`${uid}-name`}>
  <span class="sky cut-frame" aria-hidden="true" style:--sky={SKY}></span>
  <div class="about">
    <p class="eyebrow">{eyebrow}</p>
    {#if system}<div id={`${uid}-name`} {@attach onName}>
        <SystemName {name} />
      </div>
    {:else}<h2 id={`${uid}-name`}>{name}</h2>{/if}
    {@render under?.()}
    {#if read}<p class="read">{read}</p>{/if}
  </div>
  {#if dial}<div class="dial">{@render dial()}</div>{/if}
  {#if step}<div class="step">{@render step()}</div>{/if}
  {#if list}
    <div class="needs">
      <h3>
        {list.title}
        {#if list.bar}<small>{list.bar}</small>{/if}
      </h3>
      <ol data-testid={list.testid}>
        {#each list.rows as { id, text, figure, share, note } (id)}
          <li style:--v={share}>
            <span>{text}</span>
            {#if figure}<strong>{figure}</strong>{/if}
            {#if note}<small>{note}</small>{/if}
            {#if share !== undefined}<i aria-hidden="true"><b></b></i>{/if}
          </li>
        {/each}
      </ol>
      {#if list.more}<p class="read">{list.more}</p>{/if}
    </div>
  {:else if said}<p class="needs">{said}</p>{/if}
  {#if numbers}<div class="numbers">{@render numbers()}</div>{/if}
  {#if when}<div class="when">{@render when()}</div>{/if}
  <div class="acts">{@render acts()}</div>
</section>

<style>
  .lead {
    position: relative;
    isolation: isolate;
    display: grid;
    grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr) auto;
    grid-template-rows: auto auto 1fr auto;
    gap: 0.9rem 2rem;
    height: 100%;
    padding: 1.6rem 1.9rem 1.6rem;
  }
  /* The black hole from the front door, dark where the words stand. */
  .sky {
    position: absolute;
    z-index: -1;
    inset: 0;
    border-radius: var(--radius-screen);
    background:
      linear-gradient(
        90deg,
        color-mix(in srgb, var(--bg-void) 92%, transparent),
        color-mix(in srgb, var(--bg-void) 82%, transparent) 60%,
        color-mix(in srgb, var(--bg-void) 58%, transparent)
      ),
      var(--sky) 60% 42% / cover;
    box-shadow: var(--shadow-screen);
  }
  .about {
    --name-size: clamp(1.9rem, 3.4vw, 3.3rem);
    display: grid;
    grid-column: 1 / 3;
    align-content: center;
    gap: 0.25rem;
    min-width: 0;
  }
  .eyebrow {
    margin: 0;
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-weight: 700;
  }
  h2 {
    margin: 0;
    color: var(--name);
    font-size: var(--name-size);
    line-height: 1;
    overflow-wrap: anywhere;
  }
  .read {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .dial {
    --gauge-size: clamp(9.5rem, 15vw, 14.5rem);
    grid-row: 1 / 3;
    grid-column: 3;
    align-self: center;
  }
  .step {
    grid-column: 1 / 3;
    min-width: 0;
  }
  @media not (max-width: 47.5rem) {
    .lead:has(> .step) {
      grid-template-rows: auto auto auto 1fr auto;
    }
    .lead:has(> .step) .dial {
      grid-row: 1 / 4;
    }
  }
  .needs {
    grid-column: 1;
    min-width: 0;
    margin: 0;
    font-size: 1.05rem;
  }
  h3 {
    margin: 0 0 0.35rem;
    color: var(--heading);
    font-size: 1.05rem;
  }
  h3 small {
    margin-left: 0.5rem;
    color: var(--text-muted);
    font-family: var(--font-sans);
    font-size: 0.85rem;
    font-weight: 400;
  }
  ol {
    display: grid;
    gap: 0.6rem;
    margin: 0 0 0.45rem;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: baseline;
    gap: 0.15rem 1rem;
  }
  li span {
    font-weight: 600;
  }
  li strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.75rem;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    text-shadow: var(--number-glow);
  }
  li small {
    grid-column: 1 / -1;
    color: var(--text-muted);
    font-size: 0.85rem;
    line-height: 1.4;
  }
  li i {
    grid-column: 1 / -1;
    height: 0.4rem;
    overflow: hidden;
    border-radius: var(--bar-radius);
    background: var(--bar-rest);
    mask-image: var(--bar-cut);
  }
  li b {
    display: block;
    height: 100%;
    background: var(--bar-face);
    transform: scaleX(var(--v));
    transform-origin: 0 0;
    transition: transform 0.45s var(--ease);
  }
  .numbers {
    display: grid;
    grid-column: 2;
    align-content: start;
    gap: 0.7rem;
  }
  /* The lower of two beside each other keeps its lines together. */
  .numbers > :global(*) {
    align-content: start;
  }
  .when {
    display: flex;
    flex-wrap: wrap;
    grid-column: 1 / -1;
    align-items: center;
    gap: 0.6rem 1.5rem;
  }
  .when:not(:has(*)) {
    display: none;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    grid-column: 1 / -1;
    align-self: end;
    align-items: center;
    gap: 0.6rem;
  }
  .acts :global(.kit-key) {
    min-height: 2.65rem;
  }
  /* Between a phone and a desk: the same places, with smaller figures. */
  @container first (max-width: 50rem) {
    .lead {
      gap: 0.9rem 1.3rem;
      padding-inline: 1.5rem;
    }
    .dial {
      --gauge-size: 8.5rem;
    }
    .numbers {
      --big-number-size: 2.3rem;
    }
    li {
      column-gap: 0.6rem;
    }
    li strong {
      font-size: 1.45rem;
    }
  }
  @media (max-width: 47.5rem) {
    .lead {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-rows: none;
      gap: 0.8rem 0.6rem;
      padding: 1rem 0.95rem 1.05rem;
    }
    .sky {
      background:
        linear-gradient(
          color-mix(in srgb, var(--bg-void) 74%, transparent),
          color-mix(in srgb, var(--bg-void) 90%, transparent) 45%
        ),
        var(--sky) 62% 30% / cover;
    }
    .about {
      grid-column: 1;
    }
    .dial {
      --gauge-size: 7.4rem;
      grid-row: 1;
      grid-column: 2;
    }
    .step,
    .needs,
    .numbers {
      grid-column: 1 / -1;
    }
    .numbers {
      --big-number-size: 2.3rem;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .acts > :global(*) {
      flex: 1 1 auto;
    }
  }
  /* The narrowest phones, or larger letters: everything under one another. */
  @media (max-width: 22rem) {
    .about,
    .dial {
      grid-column: 1 / -1;
    }
    .dial {
      grid-row: auto;
      justify-self: start;
    }
    .numbers {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    li b {
      transition: none;
    }
  }
</style>
