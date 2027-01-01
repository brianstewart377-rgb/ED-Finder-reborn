<script lang="ts">
  // On Account: messages on this phone. Off until the member presses On, and the
  // phone asks them too. On a PC it lists their phones. What is sent, when and how is
  // the site's (apps/api/src/edfinder_api/phones).
  import { onMount } from 'svelte';
  import {
    addMemberPhone,
    changeMemberPhone,
    getMemberPhones,
    removeMemberPhone,
    testMemberPhone,
    type MemberPhone,
    type MemberPhones,
  } from '$lib/api/client';
  import { inItsWords } from '$lib/api/in-its-words';
  import { isApp, isApple, isTouch } from '$lib/as-an-app/install.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Switch from '$lib/components/kit/Switch.svelte';
  import { LANGUAGE } from '$lib/words/figures';
  import {
    canHave,
    here,
    isBlocked,
    nameHere,
    NotAllowed,
    switchOffHere,
    switchOnHere,
    whenOneComes,
  } from './this-phone';
  import WhereToLook from './WhereToLook.svelte';

  /** How long a test may take before the page says what to look at. */
  const TEST_MS = 15_000;
  const TRY_AGAIN = 'That did not work. Try again in a minute.';

  const phone = isTouch();
  const able = canHave();
  let answer = $state.raw<MemberPhones | null>(null);
  let known = $state<string | null>(null);
  let failed = $state(false);
  let blocked = $state(isBlocked());
  let busy = $state(false);
  let problem = $state('');
  /** The last test: which phone's, and how far it is. */
  let test = $state.raw<{
    phone: MemberPhone;
    mark: string | null;
    state: 'asking' | 'sent' | 'came' | 'late';
  } | null>(null);
  let waiting: ReturnType<typeof setTimeout> | undefined;
  // It can be here before the site has said that it went.
  const come: string[] = [];

  const standIn = (known_by: string): MemberPhone => ({
    phone_id: '',
    name: '',
    carrier: true,
    claim: true,
    says_little: false,
    added_at: '',
    signed_in: true,
    reached_at: null,
    through: '',
    known_by,
  });
  /** Until the site has answered: what will most likely be here, drawn and not to be
   * seen, so that nothing under this panel moves when the answer comes. Whether this
   * phone has an address its browser knows at once. */
  const drawn = $derived<Pick<MemberPhones, 'ready' | 'phones'>>(
    answer ?? { ready: true, phones: known ? [standIn(known)] : [] },
  );
  const mine = $derived(
    drawn.phones.find((one) => one.known_by === known) ?? null,
  );
  const others = $derived(drawn.phones.filter((one) => one !== mine));
  const day = new Intl.DateTimeFormat(LANGUAGE, {
    day: 'numeric',
    month: 'long',
  });

  async function look(): Promise<void> {
    blocked = isBlocked();
    const address = here().catch(() => null);
    if (!answer) void address.then((is) => (known = is));
    try {
      [known, answer] = await Promise.all([address, getMemberPhones()]);
      failed = false;
    } catch {
      // What is there stays there.
      failed = true;
    }
  }
  onMount(() => {
    void look();
    // Back from the phone's own settings.
    const back = () => {
      if (document.visibilityState === 'visible' && !busy) void look();
    };
    document.addEventListener('visibilitychange', back);
    const deaf = whenOneComes((mark) => {
      come.push(mark);
      if (test?.mark === mark) arrived();
    });
    return () => {
      document.removeEventListener('visibilitychange', back);
      deaf();
      clearTimeout(waiting);
    };
  });

  // One thing after another: Off, pressed while a tick is on its way, is not lost.
  // The first begins with the press itself: a browser asks for nothing later.
  let last: Promise<void> = Promise.resolve();
  let ahead = 0;
  function doing(work: () => Promise<void>): Promise<void> {
    const earlier = ahead > 0 ? last : null;
    ahead += 1;
    last = (async () => {
      if (earlier) await earlier;
      busy = true;
      problem = '';
      try {
        await work();
      } catch (cause) {
        problem = inItsWords(cause) ?? TRY_AGAIN;
      } finally {
        await look();
        ahead -= 1;
        busy = ahead > 0;
      }
    })();
    return last;
  }

  const on = () =>
    doing(async () => {
      test = null;
      try {
        const address = await switchOnHere(answer!.site_key!);
        await addMemberPhone({
          ...address,
          name: nameHere(),
          carrier: true,
          claim: true,
          says_little: false,
        });
      } catch (cause) {
        if (cause instanceof NotAllowed) {
          if (!isBlocked())
            problem =
              'Your phone asked, and nothing was chosen. Press On again, then “Allow”.';
          return;
        }
        // Not half on: an address that the site does not have.
        await switchOffHere().catch(() => undefined);
        throw cause;
      }
    });
  const off = (one: MemberPhone) =>
    doing(async () => {
      test = null;
      // Pressed twice, it is off once.
      if (!kept(one.phone_id)) return;
      const isThis = one.known_by === known;
      await removeMemberPhone(one.phone_id);
      if (isThis) await switchOffHere().catch(() => undefined);
    });
  type Choice = 'carrier' | 'claim' | 'says_little';
  const kept = (id: string) =>
    answer?.phones.find(({ phone_id }) => phone_id === id);
  async function choose(event: Event, what: Choice): Promise<void> {
    const box = event.currentTarget as HTMLInputElement;
    const id = mine!.phone_id;
    const { checked } = box;
    await doing(async () => {
      const one = kept(id);
      if (!one) return;
      const { name, carrier, claim, says_little } = one;
      await changeMemberPhone(id, {
        ...{ name, carrier, claim, says_little },
        [what]: checked,
      });
    });
    // As the site has it, also where it did not take it.
    box.checked = kept(id)?.[what] ?? false;
  }

  function arrived(): void {
    clearTimeout(waiting);
    test = test && { ...test, state: 'came' };
  }
  const tryIt = (one: MemberPhone) =>
    doing(async () => {
      clearTimeout(waiting);
      test = { phone: one, mark: null, state: 'asking' };
      const { outcome, mark } = await testMemberPhone(one.phone_id).catch(
        (cause: unknown) => {
          test = null;
          throw cause;
        },
      );
      if (outcome !== 'taken') {
        test = null;
        problem =
          outcome === 'gone'
            ? `${one.through} does not know this phone any more, so it is off. Press On again.`
            : outcome === 'later'
              ? `${one.through} has trouble just now. Try again in a few minutes.`
              : `${one.through} did not take it. That is not your phone’s doing.`;
        return;
      }
      test = { phone: one, mark, state: 'sent' };
      if (come.includes(mark)) arrived();
      else
        waiting = setTimeout(() => {
          if (test?.mark === mark) test = { ...test, state: 'late' };
        }, TEST_MS);
    });
</script>

{#snippet tested(one: MemberPhone)}
  {#if test?.phone.phone_id === one.phone_id}
    <div class="test" role="status" data-testid="phone-test">
      {#if test.state === 'asking'}Sending…
      {:else if test.state === 'sent'}{one.through} has it. Look at your phone.
      {:else if test.state === 'came'}
        It has come to this phone. If you do not see it:
        <WhereToLook why="came" />
      {:else if one === mine}
        Nothing yet. What to look at:
        <WhereToLook why="none" />
      {:else}
        Is it there? If not, open this page on that phone and try it there.
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet what()}
  <p>
    “Your carrier can jump again” and “Your claim runs out in 2 days”. Each
    comes once, also when your browser is shut.
  </p>
{/snippet}

<section
  class="identity-panel"
  aria-labelledby="phone-messages-heading"
  data-testid="phone-messages"
>
  <h2 id="phone-messages-heading">
    Messages on {phone ? 'this' : 'your'} phone
  </h2>
  {#if failed && !answer}
    <p role="alert">This could not be read just now.</p>
    <Key onclick={() => void look()}>Try again</Key>
  {:else}
    <div class:waiting={!answer} aria-hidden={answer ? undefined : 'true'}>
      {#if !drawn.ready}
        {@render what()}
        <p>This is not there yet.</p>
      {:else}
        {#if mine}
          <div class="row">
            <Switch
              label="Messages on this phone"
              options={[
                { value: 'off', text: 'Off' },
                { value: 'on', text: 'On' },
              ]}
              value="on"
              onchange={() => void off(mine)}
            />
            <Key disabled={busy} onclick={() => void tryIt(mine)}
              >Send me a test</Key
            >
          </div>
          {@render tested(mine)}
          <fieldset>
            <legend>Tell me</legend>
            <label
              ><input
                type="checkbox"
                checked={mine.carrier}
                onchange={(event) => void choose(event, 'carrier')}
              /> Your carrier can jump again</label
            >
            <label
              ><input
                type="checkbox"
                checked={mine.claim}
                onchange={(event) => void choose(event, 'claim')}
              /> Your claim runs out in 2 days</label
            >
          </fieldset>
          <fieldset>
            <legend>On the lock screen</legend>
            <label
              ><input
                type="checkbox"
                checked={mine.says_little}
                onchange={(event) => void choose(event, 'says_little')}
              /> Only “ED-Finder has news”</label
            >
          </fieldset>
          <p class="small">
            They stop when you are signed out here: after 30 days without a
            visit, or 90 days after you signed in.
          </p>
        {:else}
          {@render what()}
          {#if !phone}
            {#if others.length === 0}
              <p>Open this page on your phone and switch them on there.</p>
            {/if}
          {:else if isApple() && !isApp()}
            <p data-testid="phone-apple-first">
              First put ED-Finder on your Home Screen: in Safari press Share,
              then “Add to Home Screen”. Open it from there and come back to
              this page. It needs iOS 16.4 or newer.
            </p>
          {:else if !able}
            <p>
              {isApple()
                ? 'This needs iOS 16.4 or newer.'
                : 'This browser cannot have them. Chrome and Firefox can.'}
            </p>
          {:else if blocked}
            <p data-testid="phone-blocked">
              This phone blocks messages from ED-Finder. To let them through:
            </p>
            <WhereToLook why="blocked" />
            <p>Then come back here.</p>
          {:else}
            <Key kind="main" disabled={busy} onclick={() => void on()}
              >{busy ? 'Asking…' : 'On'}</Key
            >
            <p class="small">
              Your phone asks too: press “Allow”. Google, Mozilla or Apple
              brings the messages, and cannot read them.
            </p>
          {/if}
        {/if}
        {#if others.length > 0}
          <ul
            class="others"
            aria-label={mine ? 'Your other phones' : 'Your phones'}
          >
            {#each others as one (one.phone_id)}
              <li>
                <span
                  ><strong>{one.name}</strong>, since {day.format(
                    new Date(one.added_at),
                  )}{#if !one.signed_in}. Nobody is signed in there, so nothing
                    comes. Sign in on it once and it goes on.{/if}</span
                >
                {#if one.signed_in}<Key
                    disabled={busy}
                    aria-label={`Test: send a message to ${one.name}`}
                    onclick={() => void tryIt(one)}>Test</Key
                  >{/if}
                <Key
                  disabled={busy}
                  aria-label={`Off: no more messages on ${one.name}`}
                  onclick={() => void off(one)}>Off</Key
                >
                {@render tested(one)}
              </li>
            {/each}
          </ul>
        {/if}
        {#if problem}<p role="alert">{problem}</p>{/if}
      {/if}
    </div>
  {/if}
</section>

<style>
  .waiting {
    visibility: hidden;
  }
  p {
    margin: 0.35rem 0 0.7rem;
    font-size: 0.88rem;
    line-height: 1.5;
  }
  .small {
    margin: 0.6rem 0 0;
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem 1rem;
    margin: 0.6rem 0;
  }
  .test {
    margin: 0.4rem 0 0.8rem;
    font-size: 0.88rem;
    line-height: 1.5;
  }
  fieldset {
    margin: 0.7rem 0 0;
    padding: 0;
    border: 0;
  }
  legend {
    padding: 0;
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  label {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    min-height: 2.75rem;
    font-size: 0.92rem;
  }
  input {
    flex: none;
    width: 1.25rem;
    height: 1.25rem;
    margin: 0;
    accent-color: var(--accent);
  }
  .others {
    margin: 0.9rem 0 0;
    padding: 0.4rem 0 0;
    border-top: 1px solid var(--line);
    list-style: none;
  }
  .others li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.6rem;
    padding: 0.35rem 0;
    font-size: 0.88rem;
  }
  .others li > span {
    flex: 1 1 10rem;
  }
  .others .test {
    flex-basis: 100%;
    margin: 0;
  }
</style>
