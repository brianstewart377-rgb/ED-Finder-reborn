<script lang="ts">
  // One low card for each PC the member runs EDMC on, by the name they gave its
  // key: whether it is in touch, its plugin, and for each commander played there
  // when something of the game last came and when exploration did.
  import type { PluginKey } from '$lib/api/plugin';
  import Badge from '$lib/components/kit/Badge.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import { thisMinute } from '$lib/words/this-minute';
  import TickSteps from './TickSteps.svelte';
  import { pcOf } from './your-pcs';

  let {
    keys,
    busy,
    oncancel,
  }: {
    /** The keys in use. */
    keys: readonly PluginKey[];
    /** The key that is being cancelled, or something else that is under way. */
    busy: string | null;
    oncancel: (key: PluginKey) => void;
  } = $props();

  const id = $props.id();
  const pcs = $derived(keys.map((key) => pcOf(key, thisMinute())));
  /** The PC whose box is to be ticked, by its key. It stays while the panel is
   * open, whatever comes in meanwhile. */
  let turning = $state<string | null>(null);
  let opener = $state<HTMLElement | null>(null);
  const turned = $derived(pcs.find((pc) => pc.key.plugin_key_id === turning));
</script>

<h3 id="{id}-heading">Your PCs</h3>
<p class="lead">
  What came last from each, by the game’s own clock. Exploration is your jumps,
  scans, samples, sales and deaths.
</p>
<ul aria-labelledby="{id}-heading" data-testid="plugin-keys">
  {#each pcs as pc (pc.key.plugin_key_id)}
    <li data-testid="your-pc">
      <div class="top">
        <strong class="name">{pc.key.label}</strong>
        <Badge tone={pc.inTouch ? 'good' : 'quiet'}>{pc.badge}</Badge>
        <button
          type="button"
          class="quiet-button"
          onclick={() => oncancel(pc.key)}
          disabled={busy !== null}
          aria-label={`${busy === pc.key.plugin_key_id ? 'Cancelling…' : 'Cancel its key'}: ${pc.key.label}`}
          data-testid={`cancel-plugin-key-${pc.key.plugin_key_id}`}
          >{busy === pc.key.plugin_key_id
            ? 'Cancelling…'
            : 'Cancel its key'}</button
        >
      </div>
      <p>
        {pc.touch}
        {#if pc.version}<span class="version">Plugin {pc.version}.</span>{/if}
        {#if pc.newer}
          <!-- eslint-disable svelte/no-navigation-without-resolve -- the API's download, not a page of the app -->
          <span class="newer"
            >{pc.newer} is out:
            <a href="/api/v1/plugin/download" download>download it</a></span
          >
          <!-- eslint-enable svelte/no-navigation-without-resolve -->
        {/if}
      </p>
      {#if pc.commanders.length > 0}
        <dl>
          {#each pc.commanders as one, place (place)}
            <div>
              <dt>{one.name}</dt>
              <dd><small>From the game</small> {one.game}</dd>
              <dd class:off={one.exploration.off}>
                <small>Exploration</small>
                {one.exploration.words}
                {#if one.exploration.off}
                  <button
                    type="button"
                    class="turn"
                    aria-haspopup="dialog"
                    aria-label={`Turn it on for ${pc.key.label}`}
                    onclick={(event) => {
                      opener = event.currentTarget;
                      turning = pc.key.plugin_key_id;
                    }}>Turn it on</button
                  >
                {/if}
              </dd>
            </div>
          {/each}
        </dl>
      {:else if pc.nobody}
        <p class="nobody">{pc.nobody}</p>
      {/if}
    </li>
  {/each}
</ul>
<SidePanel
  id="turn-exploration-on"
  heading="Send your exploration"
  subtitle={turned?.key.label}
  trigger={() => opener}
  open={turned !== undefined}
  onclose={() => (turning = null)}
>
  {#if turned}
    <div class="steps">
      {#if turned.tooOld}
        <!-- eslint-disable svelte/no-navigation-without-resolve -- the API's download, not a page of the app -->
        <p>
          The plugin there is {turned.version}, and it cannot send exploration.
          First
          <a href="/api/v1/plugin/download" download>download {turned.newer}</a
          >, put it in place of the old one and restart EDMC. Your key is kept.
        </p>
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      {/if}
      <TickSteps pc={turned.key.label} />
      <p>
        Is it ticked already? Then EDMC’s main window says what is in the way.
      </p>
    </div>
  {/if}
</SidePanel>

<style>
  h3 {
    margin: 1.4rem 0 0.3rem;
  }
  .lead {
    max-width: 52rem;
    margin: 0 0 0.75rem;
    color: var(--muted);
    line-height: 1.5;
  }
  ul {
    display: grid;
    gap: 0.6rem;
    margin: 0 0 1rem;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    gap: 0.35rem;
    padding: 0.7rem 0.9rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
    line-height: 1.5;
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.7rem;
  }
  .name {
    overflow-wrap: anywhere;
  }
  .top button {
    min-height: 0;
    margin-left: auto;
    padding: 0.3rem 0.7rem;
    font-size: 0.8rem;
  }
  p {
    margin: 0;
    font-size: 0.9rem;
  }
  .version {
    white-space: nowrap;
  }
  .newer {
    color: var(--warn);
  }
  .newer a,
  .steps a {
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  .nobody {
    color: var(--muted);
  }
  dl {
    display: grid;
    gap: 0.35rem;
    margin: 0.2rem 0 0;
    font-size: 0.9rem;
  }
  /* A commander to a line; on a phone the name, and the two times under it. */
  dl div {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.1rem 0.9rem;
    padding-top: 0.35rem;
    border-top: 1px solid var(--line);
  }
  dt {
    color: var(--name);
    overflow-wrap: anywhere;
  }
  dd {
    margin: 0;
  }
  dd small {
    display: block;
    color: var(--muted);
  }
  .off {
    color: var(--warn);
  }
  @media (max-width: 34rem) {
    dl div {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    dt {
      grid-column: 1 / -1;
    }
  }
  .turn {
    min-height: 0;
    padding: 0;
    border: 0;
    background: none;
    box-shadow: none;
    color: var(--neon-hi);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  .turn:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .steps {
    display: grid;
    gap: 0.9rem;
    font-size: 0.95rem;
    line-height: 1.55;
  }
  .steps p {
    font-size: inherit;
  }
  .steps a {
    color: var(--neon-hi);
  }
</style>
