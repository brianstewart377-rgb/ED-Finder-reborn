<script lang="ts">
  // The Map's panel for Colonies: how many systems can be claimed today and how long the
  // first port has, the signs on the map (each line of the key switches its own), what to
  // claim next with the station that sells the claim, and all that has a sign as lists,
  // for the keyboard.
  import type { Snippet } from 'svelte';
  import { resolve } from '$app/paths';
  import { auth } from '$lib/auth/auth';
  import SignInKey from '$lib/components/SignInKey.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import CommanderSwitch from '$lib/features/build/CommanderSwitch.svelte';
  import { notKnownText } from '$lib/features/build/commanders';
  import { findTheNextOne } from '$lib/features/claims/next-colony';
  import { findClaimable } from '$lib/features/explore/find-link';
  import { figure } from '$lib/words/figures';
  import type { ColoniesRowId, ColoniesView } from './colonies-view';
  import type { createMyClaiming } from './my-claiming.svelte';
  import type { createMyColonies } from './my-colonies.svelte';
  import SignedSystem from './SignedSystem.svelte';
  import SignKey from './SignKey.svelte';

  /** How many systems a list shows, as the layers' lists do. */
  const LISTED = 50;

  let {
    view,
    claiming,
    colonies,
    off,
    picked,
    camera,
    onswitch,
    onpick,
  }: {
    view: ColoniesView;
    claiming: ReturnType<typeof createMyClaiming>;
    colonies: ReturnType<typeof createMyColonies>;
    off: ReadonlySet<ColoniesRowId>;
    picked: string | null;
    /** The keys that move the camera. */
    camera: Snippet;
    onswitch: (row: ColoniesRowId) => void;
    onpick: (id64: string) => void;
  } = $props();

  const WHAT = {
    colonies: 'your systems',
    sites: 'how your first ports stand',
    claims: 'what can be claimed',
  };
  const failed = $derived(
    Object.entries(claiming.asked).flatMap(([what, stands]) =>
      stands === 'failed' ? [what as keyof typeof WHAT] : [],
    ),
  );
  const many = (id: ColoniesRowId): string => {
    const asked = id === 'building' ? 'sites' : 'colonies';
    return claiming.visitor || claiming.asked[asked] === 'failed'
      ? 'not known'
      : '…';
  };
  /** A visitor has nothing of their own: only the line of Find's results. */
  const rows = $derived(
    claiming.visitor === 'signed-out'
      ? view.rows.filter(({ id }) => id.startsWith('result'))
      : view.rows,
  );
  /** Something has a sign, so that the key says something. */
  const some = $derived(view.all.length > 0);
  const waits = $derived(
    Object.values(claiming.asked).includes('waiting') && !failed.length,
  );
  const look = $derived(
    findTheNextOne(
      claiming.may,
      claiming.sites?.claims ?? [],
      claiming.commanders,
    ),
  );
</script>

{#if claiming.visitor === 'checking'}
  <p class="quiet" role="status">Checking your sign-in…</p>
{:else if claiming.visitor === 'not-checked'}
  <p class="quiet" role="alert">
    Your sign-in could not be checked.
    <button type="button" class="again" onclick={() => void auth.bootstrap()}
      >Try again</button
    >
  </p>
{:else if claiming.visitor === 'signed-out'}
  <Nothing
    title="Sign in to see your colonies here"
    data-testid="map-view-signed-out"
  >
    Your systems, how far a claim reaches from them, and what you planned or
    saved.
    {some
      ? 'What you last found in Find is on the map without an account.'
      : 'What you find in Find comes here without an account.'}
    {#snippet keys()}<SignInKey />{/snippet}
  </Nothing>
{/if}

{#if claiming.visitor !== 'checking' && (some || claiming.visitor !== 'signed-out')}
  <dl class="figures">
    <div>
      <dt>Claim today</dt>
      <dd data-testid="map-claim-today">
        {claiming.asked.claims === 'failed'
          ? 'not known'
          : view.today === null || waits
            ? '…'
            : figure(view.today)}
      </dd>
    </div>
    {#if view.due}
      <div>
        <dt>First port due in</dt>
        <dd data-testid="map-first-port-due">{view.due}</dd>
      </div>
    {/if}
  </dl>

  {#if colonies.commanders.length > 1}
    <details class="whose" data-testid="map-whose">
      <summary
        >Systems of <b
          >{colonies.picked?.commander_name ?? 'all your commanders'}</b
        ></summary
      >
      <CommanderSwitch commanders={colonies.commanders} />
      <p class="quiet">
        Each commander has one claim at a time. A claim can be bought from a
        port of either.
      </p>
    </details>
  {/if}
  {#if failed.length}
    <p class="quiet" role="alert" data-testid="map-view-trouble">
      Just now this could not be read: {failed
        .map((one) => WHAT[one])
        .join(' and ')}.
      <button type="button" class="again" onclick={claiming.again}
        >Try again</button
      >
    </p>
  {/if}
  {#if colonies.notKnown > 0}
    <p class="careful" data-map-whose-not-known>
      {notKnownText(colonies.notKnown)}
    </p>
  {/if}
  {#if !colonies.claimsKnown && colonies.every?.length}
    <p class="careful" data-map-claims-unknown>
      This may include other commanders’ systems. To fix it, press Send past
      journals in the plugin once.
    </p>
  {/if}

  {#if colonies.every?.length === 0}
    <p class="quiet" data-testid="map-no-colonies">
      No system of yours is known yet. In EDMC, press Send past journals in the
      ED-Finder plugin once.
    </p>
  {/if}

  <section aria-labelledby="map-signs">
    <h2 id="map-signs">On the map</h2>
    <SignKey {rows} {off} {many} {onswitch} />
    <p class="quiet hint">Filled: can be claimed today. Hollow: not yet.</p>
    {@render camera()}
  </section>

  <section aria-labelledby="map-next">
    <h2 id="map-next">Claim next</h2>
    {#if view.waits.length}
      <p class="quiet" data-testid="map-claim-waits">
        {view.waits.join(' ')} A commander has one claim at a time{view.next
          .length
          ? ': these are for after that.'
          : '.'}
      </p>
    {/if}
    {#if view.next.length}
      <ol class="next">
        {#each view.next as row (row.id64)}
          <SignedSystem {row} {picked} {onpick} />
        {/each}
      </ol>
    {:else if failed.includes('claims')}
      <p class="quiet">Not known just now.</p>
    {:else if !waits}
      <p class="quiet" data-testid="map-nothing-to-claim">
        {view.rows.some(
          ({ id, count }) =>
            ['flag', 'result'].includes(id) && count !== 'none',
        )
          ? 'Nothing you planned, saved or last found in Find is in reach of a station that sells claims.'
          : 'Nothing planned, saved or found in Find yet.'}
      </p>
      <div class="look">
        <Key
          href={resolve((look?.href ?? findClaimable()) as '/find')}
          title={look?.title}
          >{look && colonies.every?.length
            ? look.label
            : 'Find one you can claim now'}</Key
        >
      </div>
    {/if}
  </section>

  {#if some}
    <details class="all" data-testid="map-all-signs">
      <summary>Every system with a sign</summary>
      {#each view.all as part (part.id)}
        <h3>{part.name}</h3>
        <ol class="next">
          {#each part.systems.slice(0, LISTED) as row (row.id64)}
            <SignedSystem {row} {picked} {onpick} />
          {/each}
        </ol>
        {#if part.systems.length > LISTED}<p class="quiet">
            The first {LISTED} of {figure(part.systems.length)}.
          </p>{/if}
      {/each}
    </details>
  {/if}
{/if}

<style>
  h2,
  h3 {
    margin: 0 0 0.45rem;
    font-size: 1.1rem;
    line-height: 1.2;
  }
  h3 {
    margin-top: 0.8rem;
    font-size: 0.9rem;
  }
  ol,
  dl,
  p {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .quiet,
  .careful {
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.45;
  }
  .careful {
    color: var(--warn);
  }
  .hint {
    margin-top: 0.4rem;
  }
  .figures {
    display: grid;
    grid-auto-columns: 1fr;
    grid-auto-flow: column;
    gap: 0.5rem;
  }
  .figures > div {
    padding: 0.45rem 0.7rem 0.4rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--well-face);
  }
  dt {
    color: var(--text-muted);
    font-size: 0.76rem;
  }
  dd {
    margin: 0;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.4rem;
    font-weight: 700;
    line-height: 1.15;
  }
  summary {
    min-height: 1.5rem;
    color: var(--text);
    font-size: 0.86rem;
    cursor: pointer;
  }
  /* One line, close under the figures: the list has to be in sight. */
  .whose {
    margin-top: -0.7rem;
  }
  .whose b {
    color: var(--name);
  }
  .whose .quiet {
    margin-top: 0.4rem;
  }
  .again {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent-hi);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  .look {
    margin-top: 0.5rem;
  }
  .next {
    display: grid;
    gap: 0.3rem;
  }
  #map-signs,
  #map-next {
    margin-bottom: 0.4rem;
  }
  #map-next + .quiet {
    margin-bottom: 0.45rem;
  }
  button:focus-visible,
  summary:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
</style>
