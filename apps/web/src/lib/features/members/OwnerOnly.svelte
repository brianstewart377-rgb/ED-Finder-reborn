<script lang="ts">
  // What anybody but the owner sees at the owner's page. While the site has no
  // owner yet, the person who runs it can say so here, with the password that
  // only the machine it runs on knows (POST /api/v1/auth/owner/claim).
  import { ApiError } from '@ed-finder/api-client/core';
  import { resolve } from '$app/paths';
  import { claimOwner } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import Field from '$lib/components/kit/Field.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';

  let password = $state('');
  let busy = $state(false);
  let problem = $state<string | null>(null);
  let signInAgain = $state(false);

  async function claim(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    busy = true;
    problem = null;
    try {
      await claimOwner(password.trim());
      password = '';
      await auth.bootstrap();
    } catch (cause) {
      const status = cause instanceof ApiError ? cause.status : 0;
      signInAgain = status === 403;
      problem =
        status === 401
          ? 'That is not the password.'
          : status === 403
            ? 'This needs a fresh sign-in. Sign in again, and type it once more.'
            : status === 409
              ? 'This ED-Finder has an owner already.'
              : status === 429
                ? 'Too many tries. Wait a minute.'
                : 'That did not work just now. Try again in a minute.';
    } finally {
      busy = false;
    }
  }
</script>

<PageHeader title="Members">
  {#snippet actions()}
    <Key href={resolve($auth.authenticated ? '/account' : '/')}
      >{$auth.authenticated ? 'Account' : 'Home'}</Key
    >
  {/snippet}
</PageHeader>
<Panel>
  <p>This page is for the owner of this ED-Finder.</p>
  {#if $auth.ownerClaimAvailable}
    <form onsubmit={(event) => void claim(event)}>
      <Field
        label="The site’s admin password"
        hint="Nobody is the owner yet. If you run this site, the password is ADMIN_TOKEN in its settings file."
      >
        <input
          type="password"
          autocomplete="off"
          required
          maxlength="512"
          bind:value={password}
        />
      </Field>
      <Key kind="main" type="submit" disabled={busy || !password.trim()}
        >{busy ? 'Checking…' : 'I am the owner'}</Key
      >
    </form>
    {#if problem}<p role="alert">{problem}</p>{/if}
    {#if signInAgain}
      <Key onclick={() => auth.signIn()}>Sign in again</Key>
    {/if}
  {/if}
</Panel>

<style>
  p {
    margin: 0;
  }
  form {
    display: grid;
    justify-items: start;
    gap: 0.9rem;
    max-width: 30rem;
    margin-top: 1.2rem;
  }
  form > :global(.kit-field) {
    width: 100%;
  }
  p[role='alert'] {
    margin: 0.9rem 0;
  }
</style>
