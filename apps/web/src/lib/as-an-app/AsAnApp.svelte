<script lang="ts">
  // On Account: the site as an app of its own, and on a phone whether its
  // screen stays on. There is nothing here on a PC that has it as an app.
  import Key from '$lib/components/kit/Key.svelte';
  import Switch from '$lib/components/kit/Switch.svelte';
  import { screenOn } from '$lib/persistence/stores';
  import { install, isApp, isApple, isTouch } from './install.svelte';
  import { canKeepScreenOn } from './screen-on';

  const app = isApp();
  const screen = isTouch() && canKeepScreenOn();
  screenOn.hydrate();
</script>

{#if !app || screen}
  <section class="identity-panel" aria-labelledby="as-an-app-heading">
    <h2 id="as-an-app-heading">
      {app ? 'On this phone' : 'ED-Finder as an app'}
    </h2>
    {#if !app}
      <p>An icon of its own, and no browser bars.</p>
      {#if install.offered}
        <Key onclick={() => void install.ask()} data-testid="install"
          >Install</Key
        >
      {:else}
        <p data-testid="install-how">
          {isApple()
            ? 'In Safari, press Share, then “Add to Home Screen”.'
            : 'In your browser’s menu, press “Install” or “Add to Home screen”.'}
        </p>
      {/if}
    {/if}
    {#if screen}
      <div class="screen">
        <p>
          <strong>Keep the screen on</strong>
          while ED-Finder is in view. It uses more battery.
        </p>
        <Switch
          label="Keep the screen on"
          options={[
            { value: 'off', text: 'Off' },
            { value: 'on', text: 'On' },
          ]}
          value={$screenOn.value}
          onchange={(value) => screenOn.set(value)}
        />
      </div>
    {/if}
  </section>
{/if}

<style>
  p {
    margin: 0.35rem 0 0.7rem;
    font-size: 0.88rem;
    line-height: 1.5;
  }
  .screen {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }
  .screen p {
    margin: 0;
  }
  p + .screen,
  :global(.kit-key) + .screen {
    margin-top: 0.9rem;
    padding-top: 0.9rem;
    border-top: 1px solid var(--line);
  }
</style>
