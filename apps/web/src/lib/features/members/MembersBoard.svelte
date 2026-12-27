<script lang="ts">
  // The owner's page: make an invite link, take one back, and see who the
  // members are. Of a member it shows the commanders' names and two days, and
  // nothing they keep here.
  import { onDestroy, onMount, tick } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import { resolve } from '$app/paths';
  import {
    cancelInvite,
    getMembers,
    letMemberBackIn,
    makeInvite,
    stopMember,
    type Invite,
    type Member,
    type MembersAnswer,
    type NewInvite,
  } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import { goesOn, signInAndGoOn } from '$lib/auth/go-on';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Field from '$lib/components/kit/Field.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import { dayOf, lastHere, nameOf, refusal } from './members';

  let answer = $state<MembersAnswer | null>(null);
  let failed = $state(false);
  let problem = $state<string | null>(null);
  let busy = $state<string | null>(null);
  let note = $state('');
  // The link just made. It is nowhere else: gone when the page is left.
  let made = $state<NewInvite | null>(null);
  let copied = $state<'no' | 'yes' | 'failed'>('no');
  // The member the owner is asked about.
  let asking = $state<string | null>(null);
  let needsSignIn = $state(false);
  const lifetime = new AbortController();

  const members = $derived(answer?.members ?? []);
  const others = $derived(members.filter((member) => !member.is_owner).length);
  const fresh = $derived(
    answer === null || (answer.recently_signed_in && !needsSignIn),
  );
  const facts = $derived(
    answer === null
      ? ''
      : others === 0
        ? 'Only you so far'
        : `You and ${others} ${others === 1 ? 'other' : 'others'}`,
  );

  async function refresh(): Promise<void> {
    try {
      answer = await getMembers(lifetime.signal);
      failed = false;
    } catch {
      if (!lifetime.signal.aborted) failed = true;
    }
  }

  async function act(what: string, does: () => Promise<void>): Promise<void> {
    busy = what;
    problem = null;
    try {
      await does();
      await refresh();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) needsSignIn = true;
      else problem = refusal(cause);
      // What is shown may be old: somebody has used the link meanwhile.
      if (cause instanceof ApiError && cause.status === 404) await refresh();
    } finally {
      busy = null;
    }
  }

  function make(event: SubmitEvent): void {
    event.preventDefault();
    void act('make', async () => {
      copied = 'no';
      made = await makeInvite(note);
      note = '';
    });
  }

  async function copy(): Promise<void> {
    if (!made) return;
    try {
      await navigator.clipboard.writeText(made.link);
      copied = 'yes';
    } catch {
      copied = 'failed';
    }
  }

  function takeBack(invite: Invite): void {
    void act(invite.invite_id, async () => {
      await cancelInvite(invite.invite_id);
      if (made?.invite.invite_id === invite.invite_id) made = null;
    });
  }

  function stop(member: Member): void {
    void act(member.account_id, async () => {
      await stopMember(member.account_id);
      asking = null;
    });
  }

  const stopping = (member: Member): string => `stop ${member.account_id}`;

  /** Back from signing in to stop somebody: the question about them is open again. */
  async function goOn(): Promise<void> {
    await refresh();
    const asked = members.find((one) => goesOn(stopping(one)));
    if (!asked || asked.stopped) return;
    asking = asked.account_id;
    await tick();
    document
      .querySelector(`[data-member="${asked.account_id}"]`)
      ?.scrollIntoView?.({ block: 'center' });
  }

  function letBackIn(member: Member): void {
    void act(member.account_id, () => letMemberBackIn(member.account_id));
  }

  onMount(() => void goOn());
  onDestroy(() => lifetime.abort());
</script>

<PageHeader title="Members" {facts}>
  {#snippet actions()}
    <Key href={resolve('/account')}>Account</Key>
  {/snippet}
</PageHeader>

{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
{#if failed && answer !== null}
  <p class="problem" role="alert">
    This list may be old: it could not be read again just now.
  </p>
{/if}
{#if answer === null}
  <Panel>
    {#if failed}
      <p role="alert">The members could not be loaded.</p>
      <Key onclick={() => void refresh()}>Try again</Key>
    {:else}
      <p role="status">Loading the members…</p>
    {/if}
  </Panel>
{:else}
  <div class="parts">
    <div class="letting-in">
      <Panel title="Invite someone">
        {#if !answer.invites_ready}
          <p data-invites-not-ready>
            Invites are not ready yet: the database still needs migration 049.
            Until then nobody new can get in. Everybody who has an account can.
          </p>
        {:else if !fresh}
          <p>
            Letting somebody in needs a sign-in from the last 15 minutes, so
            that a browser you left open cannot do it.
          </p>
          <Key kind="main" onclick={() => auth.signIn()}>Sign in again</Key>
        {:else}
          <form onsubmit={make}>
            <Field label="Who is it for?" hint="If you like. Only you see it.">
              <input
                type="text"
                maxlength="80"
                autocomplete="off"
                bind:value={note}
              />
            </Field>
            <Key kind="main" type="submit" disabled={busy !== null}
              >{busy === 'make' ? 'Making…' : 'Make an invite link'}</Key
            >
          </form>
        {/if}
        {#if made}
          <div class="made" data-new-invite>
            <h3>
              {made.invite.note
                ? `The link for ${made.invite.note}`
                : 'The new link'}
            </h3>
            <code>{made.link}</code>
            <Key onclick={() => void copy()}
              >{copied === 'yes' ? 'Copied' : 'Copy the link'}</Key
            >
            <p role="status">
              {copied === 'failed'
                ? 'Copying did not work here: select the link and copy it by hand.'
                : `It lets one person in, until ${dayOf(made.invite.expires_at)}. It is shown only now, so copy it before you go on.`}
            </p>
          </div>
        {/if}
      </Panel>
      {#if answer.invites.length}
        <Panel title="Not used yet">
          <ul class="waiting">
            {#each answer.invites as invite (invite.invite_id)}
              <li>
                <div>
                  <strong>{invite.note ?? 'No name'}</strong>
                  <small>Until {dayOf(invite.expires_at)}</small>
                </div>
                <Key
                  disabled={busy !== null}
                  aria-label={`Take back the invite for ${invite.note ?? 'no name'}`}
                  onclick={() => takeBack(invite)}>Take back</Key
                >
              </li>
            {/each}
          </ul>
        </Panel>
      {/if}
    </div>
    <Panel title="Who is here">
      <ul class="members">
        {#each members as member (member.account_id)}
          <li data-member={member.account_id}>
            <div class="who">
              <strong>{nameOf(member)}</strong>
              {#if member.is_owner}<Badge tone="good">You</Badge>{/if}
              {#if member.stopped}<Badge tone="bad">Stopped</Badge>{/if}
              {#if member.invited === false && !member.is_owner}
                <Badge tone="quiet">From before invites</Badge>
              {/if}
            </div>
            <dl>
              <div>
                <dt>Joined</dt>
                <dd>{dayOf(member.joined)}</dd>
              </div>
              <div>
                <dt>Last here</dt>
                <dd>{lastHere(member.last_here)}</dd>
              </div>
              {#if member.invited_as}
                <div>
                  <dt>Invited as</dt>
                  <dd>{member.invited_as}</dd>
                </div>
              {/if}
            </dl>
            {#if member.is_owner}
              <!-- Nobody can put the owner out. -->
            {:else if member.stopped}
              {#if fresh}
                <Key
                  disabled={busy !== null}
                  aria-label={`Let back in: ${nameOf(member)}`}
                  onclick={() => letBackIn(member)}>Let back in</Key
                >
              {:else}
                <Key onclick={() => auth.signIn()}
                  >Sign in again to let them back in</Key
                >
              {/if}
            {:else if asking === member.account_id}
              <div
                class="ask"
                role="group"
                aria-label={`Stop access for ${nameOf(member)}?`}
              >
                <p>
                  <strong>Stop access?</strong>
                  They are signed out everywhere at once, and cannot sign in or send
                  from the plugin. Nothing of theirs is deleted, and you can let them
                  back in.
                  {#if !fresh}
                    This needs a sign-in from the last 15 minutes. You come back
                    to this question.
                  {/if}
                </p>
                {#if fresh}
                  <Key
                    kind="danger"
                    disabled={busy !== null}
                    onclick={() => stop(member)}
                    >{busy === member.account_id
                      ? 'Stopping…'
                      : 'Yes, stop access'}</Key
                  >
                {:else}
                  <Key
                    kind="main"
                    onclick={() => signInAndGoOn(stopping(member))}
                    >Sign in again</Key
                  >
                {/if}
                <Key disabled={busy !== null} onclick={() => (asking = null)}
                  >Keep them</Key
                >
              </div>
            {:else}
              <Key
                disabled={busy !== null}
                aria-label={`Stop access for ${nameOf(member)}`}
                onclick={() => (asking = member.account_id)}>Stop access…</Key
              >
            {/if}
          </li>
        {/each}
      </ul>
    </Panel>
  </div>
{/if}

<style>
  .parts {
    display: grid;
    grid-template-columns: minmax(20rem, 25rem) minmax(0, 1fr);
    align-items: start;
    gap: 1rem;
  }
  .letting-in {
    display: grid;
    gap: 1rem;
    min-width: 0;
  }
  @media (max-width: 62.5rem) {
    .parts {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  p {
    margin: 0 0 0.9rem;
    line-height: 1.5;
  }
  .problem {
    margin: 0 0.35rem 1rem;
  }
  form {
    display: grid;
    justify-items: start;
    gap: 0.9rem;
  }
  form > :global(.kit-field) {
    width: 100%;
  }
  .made {
    display: grid;
    justify-items: start;
    gap: 0.6rem;
    margin-top: 1.1rem;
    padding-top: 1rem;
    border-top: 1px solid var(--line);
  }
  .made p {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.88rem;
  }
  h3 {
    margin: 0;
    color: var(--heading);
    font-size: 1.05rem;
    overflow-wrap: anywhere;
  }
  code {
    width: 100%;
    padding: 0.6rem 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    font-size: 0.85rem;
    overflow-wrap: anywhere;
    user-select: all;
  }
  ul {
    display: grid;
    gap: 0.6rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem 1.2rem;
    padding: 0.8rem 0.95rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
  }
  li > div {
    min-width: 0;
  }
  strong {
    overflow-wrap: anywhere;
  }
  .waiting li > div {
    display: grid;
    flex: 1 1 9rem;
    gap: 0.15rem;
  }
  small {
    color: var(--text-muted);
  }
  .who {
    display: flex;
    flex: 1 1 14rem;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.7rem;
    font-size: 1.05rem;
  }
  dl {
    display: flex;
    flex: 2 1 20rem;
    flex-wrap: wrap;
    gap: 0.3rem 1.6rem;
    min-width: 0;
    margin: 0;
  }
  dt {
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  dd {
    margin: 0;
    font-size: 0.92rem;
    overflow-wrap: anywhere;
  }
  /* With room, each fact has its column, the same on every line. */
  @media (width > 80rem) {
    .members li {
      display: grid;
      grid-template-columns: minmax(12rem, 1fr) 27rem minmax(
          8.5rem,
          max-content
        );
    }
    .members dl {
      display: grid;
      grid-template-columns: 9.5rem 7rem minmax(0, 1fr);
    }
    .members li > :global(.kit-key) {
      justify-self: end;
    }
  }
  .ask {
    display: flex;
    flex: 1 1 100%;
    grid-column: 1 / -1;
    flex-wrap: wrap;
    gap: 0.6rem;
    padding-top: 0.7rem;
    border-top: 1px solid var(--line);
  }
  .ask p {
    flex: 1 1 100%;
    margin: 0;
  }
</style>
