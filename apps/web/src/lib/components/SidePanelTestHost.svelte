<script lang="ts">
  // A page with two side panels, and a pop-out that opens over them.
  import { untrack } from 'svelte';
  import InspectPopout from './InspectPopout.svelte';
  import SidePanel from './SidePanel.svelte';

  let {
    early = false,
    openFirst = false,
  }: {
    early?: boolean;
    /** Open as the page comes up, by its address. */ openFirst?: boolean;
  } = $props();
  let first = $state(untrack(() => openFirst));
  let menu = $state<HTMLDetailsElement>();
  let third = $state(false);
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
<details bind:this={menu}>
  <summary>Menu</summary>
  <button
    onclick={() => {
      if (menu) menu.open = false;
      third = true;
    }}>Open third</button
  >
</details>
<SidePanel
  id="third"
  heading="Third panel"
  trigger={() => menu?.querySelector('summary')}
  open={third}
  onclose={() => (third = false)}
>
  {#snippet actions()}<button>Undo</button>{/snippet}
  <p>Third contents</p>
</SidePanel>
<SidePanel
  id="first"
  heading="First panel"
  subtitle="About it"
  {early}
  trigger={firstButton}
  quiet={openFirst}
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
