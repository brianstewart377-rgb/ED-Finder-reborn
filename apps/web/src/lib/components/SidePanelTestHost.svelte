<script lang="ts">
  // A page with two side panels, and a pop-out that opens over them.
  import InspectPopout from './InspectPopout.svelte';
  import SidePanel from './SidePanel.svelte';

  let { early = false }: { early?: boolean } = $props();
  let first = $state(false);
  let second = $state(false);
  let popout = $state(false);
  let popoutButton = $state<HTMLButtonElement>();
  let firstButton = $state<HTMLButtonElement>();
</script>

<button bind:this={firstButton} onclick={() => (first = true)}
  >Open first</button
>
<button onclick={() => (second = true)}>Open second</button>
<button>Elsewhere</button>
<SidePanel
  id="first"
  heading="First panel"
  subtitle="About it"
  {early}
  trigger={firstButton}
  open={first}
  onclose={() => (first = false)}
>
  <label>Tonnes <input /></label>
  <label>Tick <input type="checkbox" /></label>
  <button onclick={() => (second = true)}>Second from first</button>
  <button bind:this={popoutButton} onclick={() => (popout = true)}
    >Open pop-out</button
  >
</SidePanel>
<SidePanel
  id="second"
  heading="Second panel"
  label="Second panel, in full"
  width="wide"
  open={second}
  onclose={() => (second = false)}
>
  <p>Second contents</p>
</SidePanel>
<InspectPopout
  id="popout"
  title="Pop-out"
  kind="compare"
  open={popout}
  trigger={popoutButton}
  onclose={() => (popout = false)}><p>Over it</p></InspectPopout
>
