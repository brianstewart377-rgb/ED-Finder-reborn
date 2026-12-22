<script lang="ts">
  // Steel or HUD: how the whole site looks. It changes colours, metal, corners
  // and lettering, and never where anything is.
  import { LOOKS } from '$lib/look/look';
  import { look } from '$lib/persistence/stores';
  import Switch from './kit/Switch.svelte';
</script>

<div class="look-switch">
  <Switch
    label="Look"
    options={LOOKS}
    value={$look.value}
    onchange={(value) => look.set(value)}
  />
</div>

<style>
  .look-switch {
    flex: none;
    font-size: 0.8rem;
  }
  @media (max-width: 640px) {
    .look-switch {
      font-size: 0.72rem;
    }
    .look-switch :global(button) {
      min-height: 2rem;
      padding: 0 0.6em;
    }
  }
</style>
