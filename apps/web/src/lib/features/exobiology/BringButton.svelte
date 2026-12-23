<script lang="ts">
  // The words in a line that open what brings the journals up to date.
  let { words, onpress }: { words: string; onpress: () => void } = $props();
</script>

<button type="button" aria-haspopup="dialog" onclick={onpress}>{words}</button>

<style>
  button {
    min-height: 0;
    padding: 0;
    border: 0;
    background: none;
    box-shadow: none;
    color: var(--neon-hi);
    font: inherit;
    text-align: left;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
