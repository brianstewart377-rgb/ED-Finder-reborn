<script lang="ts">
  // At the top of Build and of a plan, only when there is something to say:
  // the question whether this browser's plans are the member's, that they are
  // signed out, and what was done when a plan was changed in two places.
  import { resolve } from '$app/paths';
  import { auth } from '$lib/auth/auth';
  import Key from '$lib/components/kit/Key.svelte';
  import { planStores } from '$lib/persistence/stores';
  import {
    looseCount,
    looseInWords,
    namesOf,
    noticeInWords,
  } from './account-words';
  import { planAccount } from './plan-account.svelte';

  let {
    system = null,
    oncopies,
  }: {
    /** The system whose plan is open here. */
    system?: string | null;
    /** Opens the list of the plan's named copies. */
    oncopies?: () => void;
  } = $props();

  const book = planStores.book;
  const question = $derived(planAccount.question);
  const left = $derived(planAccount.leftHere);
  const it = $derived(question && looseCount(question) === 1 ? 'it' : 'them');
  const words = $derived(
    question ? looseInWords({ ...question, plans: question.plans.length }) : '',
  );
  const notices = $derived(planAccount.onAccount ? $book.value.notices : []);
</script>

{#if question}
  <section
    class="kit-panel plan-account-notice"
    aria-labelledby="plan-question"
    data-plan-question
  >
    <div>
      <h2 id="plan-question">Keep {words} on your account?</h2>
      <p>
        {it === 'it' ? 'It is' : 'They are'} in this browser only{question.plans
          .length
          ? `: ${namesOf(question.plans)}`
          : ''}. On your account {it === 'it' ? 'it is' : 'they are'} the same on
        every PC and phone you sign in on. They are then on ED-Finder’s own server,
        and only you can see them.
        {#if question.onAccount}
          {question.onAccount === 1
            ? 'The plan already on your account shows here too, once you have chosen.'
            : `The ${question.onAccount} plans already on your account show here too, once you have chosen.`}
        {/if}
      </p>
      {#if planAccount.moveTrouble}<p role="alert">
          {planAccount.moveTrouble}
        </p>{/if}
    </div>
    <div class="keys">
      <Key
        kind="main"
        disabled={planAccount.moving}
        onclick={() => void planAccount.keep()}
        >{planAccount.moving ? 'Moving…' : `Keep ${it} on my account`}</Key
      >
      <Key
        disabled={planAccount.moving}
        title={`${it === 'it' ? 'It stays' : 'They stay'} here, and ${it === 'it' ? 'shows' : 'show'} when you are signed out`}
        onclick={() => planAccount.leave()}>Leave {it} in this browser</Key
      >
    </div>
  </section>
{:else if planAccount.signedOut && !$auth.loading}
  <section class="kit-panel plan-account-notice" data-plan-signed-out>
    <p>
      <strong>You are signed out.</strong> These are your plans as this browser last
      had them. What you change is saved to your account when you sign in again.
    </p>
    <div class="keys">
      <Key kind="main" onclick={() => auth.signIn()}>Sign in</Key>
      <Key
        title="Takes them off this page, for whoever uses this browser next. They stay on the account."
        onclick={() => planAccount.putAway()}>Put them away</Key
      >
    </div>
  </section>
{/if}

{#each notices as notice (notice.id)}
  <section class="kit-panel plan-account-notice" data-plan-notice={notice.kind}>
    <p role="status">{noticeInWords(notice)}</p>
    <div class="keys">
      {#if notice.kind !== 'brought'}
        {#if notice.system !== system}
          <Key href={resolve(`/build/plan?system=${notice.system}`)}
            >Open the plan</Key
          >
        {:else if oncopies}
          <Key onclick={oncopies}>See the copies</Key>
        {/if}
      {/if}
      <Key kind="quiet" onclick={() => planAccount.dismiss(notice)}>Got it</Key>
    </div>
  </section>
{/each}

{#if system !== null && planAccount.newer[system]}
  <p class="plan-account-left" role="status" data-plan-newer>
    This plan was changed on another device. You see it as it is now.
  </p>
{/if}

{#if left && !question && system === null && planAccount.onAccount && !planAccount.signedOut}
  <p class="plan-account-left" data-plan-left>
    {looseInWords({ ...left, plans: left.plans.length }).replace(
      /^./u,
      (first) => first.toUpperCase(),
    )}
    {looseCount(left) === 1 ? 'is' : 'are'} in this browser only, and not on your
    account.
    <button
      type="button"
      class="quiet-button"
      onclick={() => planAccount.askAgain()}>Bring over…</button
    >
  </p>
{/if}

<style>
  .plan-account-notice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem 1.25rem;
    margin-bottom: 1rem;
    padding: 0.9rem 1.1rem;
  }
  .plan-account-notice > :first-child {
    flex: 1 1 24rem;
    min-width: 0;
  }
  h2 {
    margin: 0 0 0.35rem;
    font-size: 1.2rem;
    line-height: 1.2;
  }
  p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  p + p {
    margin-top: 0.5rem;
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
  }
  .plan-account-left {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 0.75rem;
    margin: 0 0.35rem 1rem;
    color: var(--text-muted);
    font-size: 0.9rem;
  }
</style>
