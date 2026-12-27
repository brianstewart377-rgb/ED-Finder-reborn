<script lang="ts">
  // Under a good's name: who is bringing how much of it to a shared build. The
  // member's own line can be taken back there.
  import { bringToHaulBuild } from '$lib/api/client';
  import { tonnes } from './haul';
  import { problemText, type OnTheWay } from './sharing';

  let {
    lines,
    good,
    ontaken,
  }: {
    lines: readonly OnTheWay[];
    /** The good's name, for the button's own. */
    good: string;
    /** Called once a line is taken back, so that the page asks again. */
    ontaken: () => void | Promise<void>;
  } = $props();

  let busy = $state(false);
  let problem = $state<string | null>(null);

  async function takeBack(line: OnTheWay): Promise<void> {
    busy = true;
    problem = null;
    try {
      await bringToHaulBuild(line.marketId, line.symbol, 0);
      await ontaken();
    } catch (cause) {
      problem = problemText(cause);
    } finally {
      busy = false;
    }
  }
</script>

<span class="way" data-testid="haul-on-the-way">
  {#each lines as line, index (index)}
    <span
      >{line.who ? `${line.who} is` : 'You are'} bringing {tonnes(
        line.tonnes,
      )}{line.site ? ` to ${line.site}` : ''}{#if !line.who && !line.inEdmc}
        <button
          type="button"
          disabled={busy}
          aria-label={`Take back: ${tonnes(line.tonnes)} of ${good}`}
          onclick={() => void takeBack(line)}
          data-testid="haul-take-back">Take back</button
        >{/if}</span
    >
  {/each}
  {#if problem}<span role="alert">{problem}</span>{/if}
</span>

<style>
  .way {
    display: grid;
    gap: 0.1rem;
    margin-top: 0.2rem;
    color: var(--neon);
    font-size: 0.78rem;
    font-weight: 400;
    line-height: 1.4;
    white-space: normal;
  }
  button {
    padding: 0 0.2rem;
    border: 0;
    background: none;
    color: var(--text-muted);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  button:is(:hover, :focus-visible) {
    color: var(--text);
  }
</style>
