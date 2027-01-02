<script lang="ts">
  // What the member's own mining runs gave, if they let the plugin send their sales:
  // the last one, what one merit cost them, and the ones before. Of both their
  // commanders, and for them alone.
  import {
    createInfiniteQuery,
    createQuery,
    useQueryClient,
  } from '@tanstack/svelte-query';
  import { tick } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import { resolve } from '$app/paths';
  import {
    deleteMyMiningRuns,
    getMyMiningRates,
    getMyMiningRuns,
    type MiningRate,
    type MiningRun,
    type MyMiningRuns,
  } from '$lib/api/client';
  import { inItsWords } from '$lib/api/in-its-words';
  import { queryKeys } from '$lib/api/query';
  import { signInEnded, whileOpen } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import SignInKey from '$lib/components/SignInKey.svelte';
  import SiteAway from '$lib/components/SiteAway.svelte';
  import BigNumber from '$lib/components/kit/BigNumber.svelte';
  import { ask } from '$lib/components/kit/ask';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import { SEND_MINING } from '$lib/components/plugin-sent';
  import { clockAndDay } from '$lib/features/haul/haul';
  import { counted, figure, millions } from '$lib/words/figures';
  import { dayInYear } from '$lib/words/on-day';
  import { thisMinute } from '$lib/words/this-minute';
  import type { Elsewhere } from './my-rates';
  import { CREDITS_A_MERIT, HIGH_RANK } from './rates';
  import {
    goodsOf,
    mayBeMore,
    runMerits,
    stoodShort,
    stoodWords,
  } from './runs';

  const client = useQueryClient();
  const account = $derived($auth.user?.account_id);
  const member = $derived($auth.authenticated && account !== undefined);
  const runs = createInfiniteQuery(() => ({
    queryKey: queryKeys.myMiningRuns(account ?? ''),
    queryFn: ({
      pageParam,
      signal,
    }: {
      pageParam: string | null;
      signal: AbortSignal;
    }) => getMyMiningRuns(pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: ({ older }: MyMiningRuns) => older,
    enabled: member,
    ...whileOpen({ mined: 0 }),
    retry: 0,
  }));
  const rates = createQuery(() => ({
    queryKey: queryKeys.myMiningRates(account ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) => getMyMiningRates(signal),
    enabled: member,
    ...whileOpen({ mined: 0 }),
    retry: 0,
  }));
  const answer = $derived(
    signInEnded(runs.error) ? undefined : runs.data?.pages[0],
  );
  const each = $derived(runs.data?.pages.flatMap((page) => page.runs) ?? []);
  const last = $derived(each.at(0));
  const soldFor = $derived(
    last ? `${figure(last.tons)} t for ${millions(last.credits)} credits` : '',
  );
  /** Whose it was is said only where there is more than one of them. */
  const several = $derived(
    new Set(each.map(({ journal_fid }) => journal_fid)).size > 1,
  );
  const whose = ({ commander, journal_fid }: MiningRun): string =>
    several ? (commander ?? journal_fid) : '';
  /** An older site does not know the address. */
  const tooEarly = $derived(
    answer?.ready === false ||
      (runs.error instanceof ApiError && runs.error.status === 404),
  );

  /** What the page goes by where they have no rate of their own of a kind. */
  const KINDS: readonly { of: Elsewhere; what: string; ours?: string }[] = [
    {
      of: 'usual',
      what: 'In a system of your power',
      ours: `our figure: ${figure(CREDITS_A_MERIT.usual)}`,
    },
    // Shown only where they have one: few sell there, and few are of that rank.
    { of: 'high-rank', what: `The same, at rank ${HIGH_RANK} and more` },
    { of: 'far-past', what: 'In one far past its level' },
    { of: 'free', what: 'In a free system', ours: 'not measured' },
    {
      of: 'anothers',
      what: "In another power's system",
      ours: 'nobody has a figure',
    },
  ];
  const own = $derived(rates.data?.rates ?? []);
  /** What one power favours says nothing of another: each has its own. */
  const powers = $derived([
    ...new Set([...own, ...(rates.data?.here ?? [])].map(({ power }) => power)),
  ]);
  const rateOf = (power: string | undefined, of: Elsewhere) =>
    own.find((one) => one.power === power && one.stood === of);
  /** In their power's own systems that they sold in, the newest first. The names are in the
   * runs. */
  const inSystems = $derived.by(() => {
    const names = new Map(
      each.map(({ system }) => [system.id64, system.name] as const),
    );
    return (rates.data?.here ?? [])
      .flatMap((rate) => {
        const name = names.get(rate.system_id64);
        return name && rate.stood === 'own' ? [{ ...rate, name }] : [];
      })
      .slice(0, 5);
  });
  const fromRuns = ({
    runs,
    least,
    most,
  }: Pick<MiningRate, 'runs' | 'least' | 'most'>): string =>
    `${counted(runs, 'run')}${least === most ? '' : `: ${figure(least)} to ${figure(most)}`}`;

  let deleting = $state(false);
  let said = $state('');
  let told = $state<HTMLElement>();
  let trouble = $state('');
  async function deleteAll(): Promise<void> {
    const agreed = await ask({
      title: 'Delete my runs?',
      words:
        'All your mining runs go from ED-Finder, and your own rates with them. Where to mine then goes by our figures again. Send past journals in EDMC brings back what its PC still has.',
      yes: 'Delete them',
      danger: true,
    });
    if (!agreed || !account) return;
    deleting = true;
    said = trouble = '';
    try {
      await deleteMyMiningRuns();
      said = 'Your runs are deleted.';
      await client.invalidateQueries({
        queryKey: queryKeys.myMining(account),
      });
      // The key that was pressed has gone with them.
      await tick();
      told?.focus({ preventScroll: true });
    } catch (cause) {
      trouble =
        inItsWords(cause) ??
        'They could not be deleted just now. Try again in a minute.';
    } finally {
      deleting = false;
    }
  }
</script>

{#snippet goods(run: MiningRun)}
  {@const sold = goodsOf(run)}
  <table>
    <thead>
      <tr>
        <th scope="col">Good</th>
        <th scope="col">Tons</th>
        <th scope="col">Credits</th>
        <th scope="col">Merits</th>
      </tr>
    </thead>
    <tbody>
      {#each sold as good (good.key)}
        <tr>
          <th scope="row"
            >{good.name}{#if good.from}<small>{good.from}</small>{/if}</th
          >
          <td>{figure(good.tons)} t</td>
          <td>{millions(good.credits)}</td>
          <td class="fig"
            >{good.merits === null
              ? 'not known'
              : good.merits
                ? figure(good.merits)
                : 'none'}</td
          >
        </tr>
      {/each}
    </tbody>
  </table>
{/snippet}

{#if $auth.loading}
  <p role="status">Loading your account…</p>
{:else if !$auth.authenticated && $auth.error}
  <SiteAway />
{:else if !member}
  <Nothing title="Sign in to see your runs" data-testid="runs-signed-out">
    Only you can see what you mined and sold.
    {#snippet keys()}<SignInKey />{/snippet}
  </Nothing>
{:else if tooEarly}
  <Nothing
    title="My runs comes with the next version of the site"
    data-testid="runs-not-yet"
  >
    The site cannot keep your sales yet. Nothing is wrong, and there is nothing
    for you to do.
  </Nothing>
{:else if !answer && runs.error}
  <Nothing
    trouble
    title="Your runs could not be read"
    data-testid="runs-problem"
  >
    {inItsWords(runs.error) ??
      'The site could not be reached. Press Look again in a minute.'}
    {#snippet keys()}<Key onclick={() => void runs.refetch()}>Look again</Key
      >{/snippet}
  </Nothing>
{:else if !answer}
  <p role="status">Reading your runs…</p>
{:else}
  <p class="said" role="status" tabindex="-1" bind:this={told}>{said}</p>
  {#if !last}
    <Panel title="No runs yet" data-testid="runs-none">
      <div class="steps">
        <p>
          Your runs come from EDMC, and only if you let it send them. On each PC
          you mine on:
        </p>
        <ol>
          <li>In EDMC open File, Settings, and the ED-Finder tab.</li>
          <li>
            Tick <strong>{SEND_MINING.name}</strong> and press Save or OK.
          </li>
          <li>
            For what you sold before that, press <strong
              >Send past journals</strong
            > in EDMC’s main window.
          </li>
        </ol>
        <p>
          From then on each sale of what you mined comes by itself, while you
          are pledged to a power. Only you can see it.
        </p>
        <p>
          Is there no such box? Then your plugin is an older one. The newest is
          on your <a href={resolve('/account')}>Account page</a>.
        </p>
      </div>
    </Panel>
  {:else}
    <div class="runs">
      <Panel title="Your last run" data-testid="last-run">
        <p class="under">
          {[
            clockAndDay(last.docked_at, thisMinute()),
            whose(last),
            `sold at ${last.station}, ${last.system.name ?? 'a system without a name here'}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <div class="last">
          <div>
            {#if mayBeMore(last) && !last.merits}<div class="not-known cut-key">
                <span>Merits</span>
                <strong>{runMerits(last)}</strong>
                <small>{soldFor}</small>
              </div>
            {:else}<BigNumber
                label={mayBeMore(last) ? 'Merits, at least' : 'Merits'}
                value={last.merits}
                format={(merits) => figure(merits)}
                note={soldFor}
              />{/if}
            <p class="stood">{stoodWords(last)}</p>
            {#if last.credits_a_merit}<p class="stood">
                One merit for <b>{figure(last.credits_a_merit)}</b> credits.
              </p>{/if}
          </div>
          {@render goods(last)}
        </div>
      </Panel>
      <div class="two">
        <Panel title="What one merit costs you" data-testid="own-rates">
          {#if rates.isPending}<p class="under" role="status">
              Reading your rates…
            </p>
          {:else if !rates.data}<p class="under">
              Your rates could not be read just now.
            </p>
          {:else}
            <p class="under">
              In credits, the middle one of your newest five runs. Where to mine
              goes first by what you got in the system itself, and else by what
              you got in others like it.
            </p>
            {#each powers.length ? powers : [undefined] as power (power)}
              {#if powers.length > 1}<h3>{power}</h3>{/if}
              <dl>
                {#each inSystems.filter((one) => one.power === power) as one (one.system_id64)}
                  <div>
                    <dt>In {one.name}</dt>
                    <dd>
                      <b>{figure(one.credits_a_merit)}</b><small
                        >{fromRuns(one)}</small
                      >
                    </dd>
                  </div>
                {/each}
                {#each KINDS as { of, what, ours } (of)}
                  {@const rate = rateOf(power, of)}
                  {#if rate || ours}<div>
                      <dt>{what}</dt>
                      <dd>
                        {#if rate}<b>{figure(rate.credits_a_merit)}</b><small
                            >{fromRuns(rate)}</small
                          >{:else}<span class="none">not from you yet</span
                          ><small>{ours}</small>{/if}
                      </dd>
                    </div>{/if}
                {/each}
              </dl>
            {/each}
          {/if}
        </Panel>
        <Panel title="Before that" data-testid="runs-before">
          {#if each.length > 1}
            <ul>
              {#each each.slice(1) as run (`${run.docked_at} ${run.journal_fid} ${run.market_id}`)}
                <li>
                  <details>
                    <summary>
                      <span class="what"
                        ><b>{run.system.name ?? run.station}</b><small
                          >{[
                            dayInYear(new Date(run.docked_at), thisMinute()),
                            whose(run),
                            stoodShort(run),
                            `${figure(run.tons)} t`,
                          ]
                            .filter(Boolean)
                            .join(' · ')}</small
                        ></span
                      >
                      <strong>{runMerits(run)} <small>merits</small></strong>
                    </summary>
                    <p class="under">
                      Sold at {run.station}. {stoodWords(run)}
                    </p>
                    {@render goods(run)}
                  </details>
                </li>
              {/each}
            </ul>
            {#if runs.hasNextPage}<div class="more">
                <Key
                  disabled={runs.isFetchingNextPage}
                  onclick={() => void runs.fetchNextPage()}
                  >{runs.isFetchingNextPage
                    ? 'Reading…'
                    : 'Show older ones'}</Key
                >
              </div>{/if}
            <p class="all">
              In all: {counted(answer.all.runs, 'run')},
              {answer.all.merits_not_known ? 'at least ' : ''}<b
                >{figure(answer.all.merits)}</b
              > merits.
            </p>
          {:else}<p class="under">This is your first one here.</p>{/if}
        </Panel>
      </div>
      <div class="foot">
        <Key kind="danger" disabled={deleting} onclick={() => void deleteAll()}
          >{deleting ? 'Deleting…' : 'Delete my runs'}</Key
        >
        <p>Only you can see them. They stay until you delete them.</p>
      </div>
      {#if trouble}<p class="trouble" role="alert">{trouble}</p>{/if}
    </div>
  {/if}
{/if}

<style>
  .runs,
  .two,
  .steps {
    display: grid;
    gap: 1rem;
  }
  p {
    margin: 0;
  }
  .said:empty {
    display: none;
  }
  .said {
    margin-bottom: 0.7rem;
    color: var(--ok);
  }
  .trouble {
    color: var(--danger);
  }
  .steps {
    max-width: 46rem;
    font-size: 0.95rem;
    line-height: 1.5;
  }
  ol {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding-left: 1.4rem;
    list-style: decimal;
  }
  a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  .under {
    margin-bottom: 0.7rem;
    color: var(--text-muted);
    font-size: 0.85rem;
    line-height: 1.45;
  }
  .last {
    display: grid;
    grid-template-columns: 19rem minmax(0, 1fr);
    gap: 1rem 1.6rem;
    align-items: start;
  }
  .not-known {
    display: grid;
    gap: 0.2rem;
    padding: 0.5rem 0.7rem 0.65rem;
    border: 1px dashed var(--line-strong);
    border-radius: var(--radius);
    background: var(--well-face);
  }
  .not-known span {
    color: var(--heading);
    font-family: var(--font-hud);
    font-weight: 700;
  }
  .not-known strong {
    font-family: var(--font-hud);
    font-size: 1.75rem;
    line-height: 1.1;
  }
  .stood {
    margin-top: 0.4rem;
    font-size: 0.88rem;
    line-height: 1.45;
  }
  .two {
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    align-items: start;
  }
  table {
    width: 100%;
    max-width: 46rem;
    border-collapse: collapse;
    font-size: 0.9rem;
  }
  thead th {
    padding: 0;
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 400;
    text-align: right;
  }
  th:first-child {
    width: 11rem;
    text-align: left;
  }
  tbody tr {
    border-top: 1px solid var(--line);
  }
  tbody :is(th, td) {
    padding: 0.4rem 0;
  }
  tbody th {
    font-weight: 650;
  }
  tbody th small {
    font-weight: 400;
  }
  td {
    width: 5rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .fig {
    color: var(--neon);
    font-weight: 650;
  }
  h3 {
    margin: 0.7rem 0 0.2rem;
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1rem;
  }
  dl {
    margin: 0;
  }
  dl div,
  summary {
    display: flex;
    gap: 1rem;
    align-items: center;
    justify-content: space-between;
    padding: 0.45rem 0;
    font-size: 0.9rem;
  }
  dl div,
  li {
    border-top: 1px solid var(--line);
  }
  ol li {
    border: 0;
  }
  dd {
    margin: 0;
    text-align: right;
  }
  dd b,
  summary strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.25rem;
    line-height: 1.2;
  }
  .none {
    color: var(--text-muted);
  }
  small {
    display: block;
    color: var(--text-muted);
    font-size: 0.78rem;
    line-height: 1.4;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  summary {
    cursor: pointer;
  }
  summary:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .what {
    position: relative;
    flex: 1;
    min-width: 0;
    padding-left: 1.3rem;
  }
  .what::before {
    content: '';
    position: absolute;
    top: 0.4rem;
    left: 0.15rem;
    width: 0.45rem;
    height: 0.45rem;
    border: solid var(--text-muted);
    border-width: 0 2px 2px 0;
    transform: rotate(-45deg);
  }
  details[open] .what::before {
    transform: rotate(45deg);
  }
  summary strong {
    text-align: right;
  }
  details table {
    margin-bottom: 0.7rem;
  }
  .more {
    margin-top: 0.6rem;
  }
  .all {
    padding-top: 0.6rem;
    border-top: 1px solid var(--line);
    font-size: 0.9rem;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1rem;
    align-items: center;
    font-size: 0.85rem;
  }
  @media (max-width: 60rem) {
    .last,
    .two {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (max-width: 40rem) {
    th:first-child {
      width: auto;
    }
  }
</style>
