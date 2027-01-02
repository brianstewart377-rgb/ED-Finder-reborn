<script lang="ts">
  // "Send the missing flights": what this very member has to do, and no more, so
  // that the site has their newest journals, or the part that is missing.
  import { resolve } from '$app/paths';
  import Key from '$lib/components/kit/Key.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import TickSteps from '$lib/features/pcs/TickSteps.svelte';
  import { auth } from '$lib/auth/auth';
  import { silentLine } from '$lib/features/pcs/who-sends';
  import { createYourPcs } from '$lib/features/pcs/your-pcs.svelte';
  import { atTime, elsewhereLine, knowing, type AsOf } from './as-of';
  import { unseenLine, type MissingPart } from './my-samples';

  let {
    open,
    asOf: guessed,
    missing = null,
    now,
    onagain,
    onclose,
  }: {
    open: boolean;
    asOf: AsOf;
    /** The part of their journals that is missing, when it is about that. */
    missing?: MissingPart | null;
    now: Date;
    /** Reads the journals again. */
    onagain: () => Promise<void>;
    onclose: () => void;
  } = $props();

  const pcs = createYourPcs(() => Boolean(guessed.from.answer.plugin_heard_at));
  const asOf = $derived(knowing(guessed, pcs.keys, now));

  let reading = $state(false);
  let read = $state(false);
  const elsewhere = $derived(missing === null ? asOf.elsewhere : []);
  /** Something is missing at the end of the journals, or it is about a part. */
  const behind = $derived(missing !== null || !asOf.upToDate);
  const done = $derived(!behind && elsewhere.length === 0);

  async function again(): Promise<void> {
    reading = true;
    try {
      await Promise.all([onagain(), pcs.again()]);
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
  heading={missing ? 'Fill in what is missing' : 'Send the missing flights'}
  {open}
  onclose={shut}
>
  <div class="steps">
    {#if done}
      <p role="status">It is up to date now.</p>
    {:else if behind}
      <p>
        {#if missing && 'sold_at' in missing}
          {unseenLine(missing, now)}
        {:else if missing?.hole_from && missing.hole_to}
          Your journals here have nothing from
          <strong>{atTime(missing.hole_from, now)}</strong> to
          <strong>{atTime(missing.hole_to, now)}</strong>.
        {:else if asOf.at}
          {asOf.whose ? `${asOf.whose}’s` : 'Your'} journals here end on
          <strong>{atTime(asOf.at, now)}</strong>.
        {/if}
        {#if asOf.silent.length > 0}
          {silentLine(asOf.silent, $auth.user?.commander_names)}
        {:else if asOf.notSent}
          Your plugin is running, but it does not send your exploration.
        {/if}
      </p>
      {#if asOf.how === 'tick'}
        <TickSteps pcs={asOf.silent} />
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
          Are those files gone?
          {'sold_at' in missing
            ? 'What you were paid is counted all the same, and the line goes away by itself.'
            : 'Then the older samples leave this page when you next sell some.'}
        </p>
      {/if}
    {/if}
    {#if elsewhere.length > 0}
      {#each elsewhere as one (one.whose)}
        <p>{elsewhereLine(one, now, $auth.user?.commander_names)}</p>
      {/each}
      <TickSteps pcs={[...new Set(elsewhere.flatMap(({ pcs }) => pcs))]} />
    {/if}
    {#if !done}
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
