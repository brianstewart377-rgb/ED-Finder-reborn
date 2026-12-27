<script lang="ts">
  // A page with something of each kind that has a title, and the one part that
  // shows them.
  import Hints from './Hints.svelte';

  let {
    copied = false,
    full = true,
    onpress = () => {},
    taking = false,
    ontake = () => {},
  }: {
    copied?: boolean;
    full?: boolean;
    onpress?: () => void;
    /** The page itself gives the focus to "Add", as a panel that opens does. */
    taking?: boolean;
    ontake?: () => void;
  } = $props();
  let add = $state<HTMLButtonElement>();
  $effect(() => {
    if (!taking) return;
    ontake();
    add?.focus();
  });
</script>

<main>
  <button
    type="button"
    title={copied ? 'Copied' : 'Copy the name'}
    onclick={onpress}>Copy</button
  >
  <button
    type="button"
    bind:this={add}
    title={full ? 'No more fit here' : undefined}>Add</button
  >
  <p title="The whole row"><span title="Tourism economy">T</span> row</p>
  <button type="button">Plain</button>
</main>
<Hints />
