<script lang="ts">
  // What to look at on the phone when a message does not come: `blocked`, where
  // the browser says no for the member; `came`, where the browser has got it and
  // the phone does not show it; `none`, where nothing has come. The names are the
  // ones in Google's, Mozilla's and Apple's own help; some makers have others.
  import { isApp, isApple } from '$lib/as-an-app/install.svelte';
  import { browserHere } from './this-phone';

  let { why }: { why: 'blocked' | 'came' | 'none' } = $props();

  const apple = isApple();
  const browser = browserHere();
  // Put on the home screen from Chrome, it is an app of its own to the phone.
  const app =
    isApp() && browser === 'Chrome' ? 'ED-Finder' : (browser ?? 'your browser');
</script>

<ul data-testid="phone-where-to-look">
  {#if why !== 'blocked'}
    <li>
      Swipe down from the top of the screen. It may be there without a sound.
    </li>
  {/if}
  {#if apple}
    <li>In the phone’s Settings: Notifications, ED-Finder, allowed.</li>
    {#if why !== 'blocked'}<li>No Focus is on.</li>{/if}
  {:else}
    {#if why === 'blocked' && app === 'Firefox'}
      <li>
        In Firefox: the three dots, Settings, Site permissions, Exceptions,
        ed-finder.app, Notification, Allowed.
      </li>
    {:else if why === 'blocked' && app === 'Chrome'}
      <li>
        In Chrome, on this page: the three dots, Site controls, Permissions,
        Notifications, Allow.
      </li>
    {:else if why === 'blocked' && app !== 'ED-Finder'}
      <li>In {app}: its settings for this site, Notifications, Allow.</li>
    {/if}
    <li>
      In the phone’s Settings: Notifications, App notifications, {app}, on.
    </li>
    {#if why !== 'blocked'}<li>“Do not disturb” is off.</li>{/if}
    {#if why === 'none'}
      <li>
        In the phone’s Settings: Apps, {app}, Battery, not “Restricted”. A phone
        that saves its battery can bring a message late.
      </li>
    {/if}
  {/if}
</ul>

<style>
  ul {
    margin: 0.3rem 0 0;
    padding-left: 1.1rem;
    list-style: disc;
    font-size: 0.85rem;
    line-height: 1.5;
  }
  li + li {
    margin-top: 0.3rem;
  }
</style>
