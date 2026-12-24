<script lang="ts">
  // "Bring it up to date": what this very member has to do, and no more, so
  // that the site has their newest journals, or the part that is missing.
  import { resolve } from '$app/paths';
  import Key from '$lib/components/kit/Key.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import { SEND_EXPLORATION } from '$lib/components/plugin-sent';
  import { atTime, type AsOf } from './as-of';

  let {
    open,
    asOf,
    missing = null,
    now,
    onagain,
    onclose,
  }: {
    open: boolean;
    asOf: AsOf;
    /** The part of their journals that is missing, when it is about that. */
    missing?: { hole_from: string; hole_to: string } | null;
    now: Date;
    /** Reads the journals again. */
    onagain: () => Promise<void>;
    onclose: () => void;
  } = $props();

  let reading = $state(false);
  let read = $state(false);
  const done = $derived(missing === null && asOf.upToDate);

  async function again(): Promise<void> {
    reading = true;
    try {
      await onagain();
      read = true;
    } finally {
      reading = false;
    }
  }
  function shut(): void {
    read = false;
    onclose();
  }
</script>

<SidePanel
  id="bring-up-to-date"
  heading={missing ? 'Fill in what is missing' : 'Bring it up to date'}
  {open}
  onclose={shut}
>
  <div class="steps">
    {#if done}
      <p role="status">It is up to date now.</p>
    {:else}
      <p>
        {#if missing}
          Your journals here have nothing from
          <strong>{atTime(missing.hole_from, now)}</strong> to
          <strong>{atTime(missing.hole_to, now)}</strong>.
        {:else if asOf.at}
          {asOf.whose ? `${asOf.whose}’s` : 'Your'} journals here end on
          <strong>{atTime(asOf.at, now)}</strong>.
        {/if}
        {#if asOf.how === 'tick'}
          Your plugin is running, but it does not send your exploration.
        {/if}
      </p>
      {#if asOf.how === 'tick'}
        <ol>
          <li>In EDMC open File, Settings, and the ED-Finder tab.</li>
          <li>Tick <strong>{SEND_EXPLORATION.name}</strong> and press OK.</li>
          <li>
            In EDMC’s main window press <strong>Send past journals</strong>.
          </li>
        </ol>
        <p>
          From then on they come by themselves as you play. It sends {SEND_EXPLORATION.sends}
          Only you can see them.
        </p>
        <p>
          Is there no such box? Then your plugin is an older one. The newest is
          on your <a href={resolve('/account')}>Account page</a>.
        </p>
      {:else if asOf.how === 'plugin'}
        <ol>
          <li>Start EDMC on the PC you played on.</li>
          <li>In its main window press <strong>Send past journals</strong>.</li>
        </ol>
      {:else}
        <ol>
          <li>
            Open your <a href={resolve('/account')}>Account page</a> and upload {missing
              ? 'the journals of those days'
              : 'your newer journals'}.
          </li>
        </ol>
        <p>
          The plugin for EDMC can send them as you play. It is on the same page.
        </p>
      {/if}
      {#if missing}
        <p>
          Are those files gone? Then the older samples leave this page when you
          next sell some.
        </p>
      {/if}
      <div class="again">
        <Key kind="main" disabled={reading} onclick={() => void again()}
          >{reading ? 'Reading your journals…' : 'I have done that'}</Key
        >
        <span role="status"
          >{read && !reading
            ? 'Nothing newer has come yet. It can take a few minutes.'
            : ''}</span
        >
      </div>
    {/if}
  </div>
</SidePanel>

<style>
  .steps {
    display: grid;
    gap: 0.9rem;
    font-size: 0.95rem;
    line-height: 1.55;
  }
  p,
  ol {
    margin: 0;
  }
  ol {
    display: grid;
    gap: 0.6rem;
    padding-left: 1.4rem;
    list-style: decimal;
  }
  .again {
    display: grid;
    gap: 0.5rem;
    justify-items: start;
  }
</style>
