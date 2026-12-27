<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { onMount, untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { queryClient } from '$lib/api/query';
  import { install } from '$lib/as-an-app/install.svelte';
  import { keepScreenOn } from '$lib/as-an-app/screen-on';
  import { auth } from '$lib/auth/auth';
  import { parseId64, type Id64 } from '$lib/domain/id64';
  import { wearLook } from '$lib/look/look';
  import { usePersistenceContext } from '$lib/persistence/context';
  import { hydrateApplicationStores } from '$lib/persistence/stores';
  import { sayStillHere } from '$lib/phone-messages/still-here';
  import { planAccount } from '$lib/features/plan/account/plan-account.svelte';
  import { applyLegacyHash } from '$lib/routing/legacy-hash';
  import Beat from './Beat.svelte';
  import GoTo from './go-to/GoTo.svelte';
  import LateSystemOverlay from './LateSystemOverlay.svelte';
  import WordsFoot from './WordsFoot.svelte';

  let { children } = $props<{ children: import('svelte').Snippet }>();
  const persistence = usePersistenceContext();
  const { selectedSystem } = persistence;
  let persistenceReady = $state(false);

  const detailId = $derived.by((): Id64 | null => {
    const raw = page.url.searchParams.get('system');
    if (!raw) return null;
    try {
      return parseId64(raw);
    } catch {
      return null;
    }
  });

  const exploreSelection = $derived(page.url.pathname === '/find');
  const urlSelection = $derived.by((): Id64 | null => {
    if (!exploreSelection) return detailId;
    const values = page.url.searchParams.getAll('selected');
    if (values.length !== 1) return null;
    try {
      return parseId64(values[0]);
    } catch {
      return null;
    }
  });

  // The System page is the canonical detail route. The modal lifecycle is retained
  // only as a Find-context affordance, never as a competing route model.

  function establishUrlSelection(): void {
    // Find owns even an absent selection. Other routes keep the
    // detail-driven selection without clearing on omission.
    if (!urlSelection && !exploreSelection) return;
    if (get(selectedSystem).value !== urlSelection)
      selectedSystem.set(urlSelection);
  }

  $effect(() => {
    if (persistenceReady) establishUrlSelection();
  });

  // Another member has signed in in this browser: every page starts again for
  // them, with nothing left on it, or kept in memory, of the member before.
  let shownFor: string | null = null;
  let turn = $state(0);
  $effect(() => {
    const member = $auth.user?.account_id;
    if (!member || member === shownFor) return;
    if (shownFor !== null) {
      queryClient.clear();
      turn = untrack(() => turn) + 1;
    }
    shownFor = member;
  });

  onMount(wearLook);
  onMount(keepScreenOn);
  onMount(install.listen);
  onMount(sayStillHere);
  // Before anything reads the plans: whose they are is decided here.
  onMount(() => planAccount.start());
  onMount(() => {
    hydrateApplicationStores();
    establishUrlSelection();
    persistenceReady = true;

    const normaliseLegacyHash = () =>
      applyLegacyHash(location, (url) => {
        // eslint-disable-next-line svelte/no-navigation-without-resolve -- compatibility destination is closed and validated
        void goto(url, { replaceState: true });
      });
    normaliseLegacyHash();
    window.addEventListener('hashchange', normaliseLegacyHash);
    void auth.bootstrap();

    return () => window.removeEventListener('hashchange', normaliseLegacyHash);
  });
</script>

<Beat />
<a class="skip-link" href="#main-content">Skip to main content</a>
{#key turn}
  <div id="main-content" tabindex="-1">
    {@render children()}
    <!-- The Map is as high as the window, with no foot. -->
    {#if page.url.pathname !== '/map'}<WordsFoot />{/if}
  </div>
  {#if exploreSelection}<LateSystemOverlay id64={detailId} />{/if}
{/key}
<GoTo />
