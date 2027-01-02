<script lang="ts">
  // "My samples": what the member would lose by dying now, sample by sample,
  // and what they have been paid each month. All of it from their journals, as
  // uploaded or as the plugin sent them, so how far those go is said first.
  import { resolve } from '$app/paths';
  import type { ExobiologySample, PluginKey } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import Badge from '$lib/components/kit/Badge.svelte';
  import BigNumber from '$lib/components/kit/BigNumber.svelte';
  import { signInEnded } from '$lib/api/while-open';
  import Key from '$lib/components/kit/Key.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import { pickedCommander } from '$lib/features/build/commanders';
  import BringButton from './BringButton.svelte';
  import CommanderSwitch from '$lib/features/build/CommanderSwitch.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import { commanderShown } from '$lib/persistence/stores';
  import { auth } from '$lib/auth/auth';
  import { asItWas, asOf as asOfWhen, onBoard } from './as-of';
  import type { Carried } from './carried.svelte';
  import { onDay, whyNotRead } from './exobiology';
  import PlayedElsewhere from './PlayedElsewhere.svelte';
  import IncomeChart from './IncomeChart.svelte';
  import {
    isLastTold,
    NOT_CHECKED_WORDS,
    NOT_KNOWN_WORDS,
    notKnownHeading,
    takenOf,
  } from './lost';
  import LostWithDeath from './LostWithDeath.svelte';
  import {
    bonusWords,
    isFinished,
    carries,
    counted,
    credits,
    FIRST_SAMPLES,
    freshLine,
    moreThanTheSum,
    goneElsewhereLine,
    olderHeading,
    olderLine,
    placeOf,
    restOf,
    unseenLine,
    worthOf,
    worthSelling,
    type MissingPart,
  } from './my-samples';
  import { carriedBy } from './selling';
  import NothingKey from './NothingKey.svelte';
  import SaidEmpty from './SaidEmpty.svelte';
  import { createSaying } from './saying.svelte';
  import SellingPlaces from './SellingPlaces.svelte';
  import SoldSince from './SoldSince.svelte';

  let {
    carried,
    pcs,
    onbring,
  }: {
    carried: Carried;
    /** What each of the member's PCs sends. */
    pcs: readonly PluginKey[];
    /** Opens what brings this commander's journals up to date, or fills the
     * part that is missing. */
    onbring: (fid: string | null, missing?: MissingPart) => void;
  } = $props();

  const answer = $derived(carried.answer);
  const where = createLastSeen();
  let everySample = $state(false);

  // All of them together come first; then each, for the switch.
  const commanders = $derived(
    (answer?.holdings ?? []).flatMap(({ commander, journal_fid }) =>
      commander && journal_fid
        ? [{ commander_name: commander, journal_fid }]
        : [],
    ),
  );
  const picked = $derived(pickedCommander($commanderShown.value, commanders));
  const holding = $derived(
    answer?.holdings.find(
      (one) => picked && one.journal_fid === picked.journal_fid,
    ) ??
      answer?.holdings[0] ??
      null,
  );
  // Where to sell it is from where the one who carries it is.
  const seller = $derived(answer && holding && carriedBy(answer, holding));
  const places = $derived(carried.places(seller));
  /** Enough for a large figure and the way to a place to sell. */
  const much = $derived(Boolean(holding && worthSelling(holding)));
  $effect(() => {
    if (answer && holding && much) void carried.look(seller);
  });
  /** Whose each sample is goes without saying for one commander's. */
  const everybodys = $derived(commanders.length > 1 && picked === null);
  /** With all of them together: what each has, the one who plays first. */
  const each = $derived(
    everybodys
      ? (answer?.holdings ?? [])
          .filter((one) => one.commander && one.journal_fid)
          .map((one) => ({
            ...one,
            plays: where.of(one.journal_fid ?? null)?.plays?.now === true,
          }))
          .toSorted(
            (one, other) =>
              Number(other.plays) - Number(one.plays) ||
              other.total_cr - one.total_cr,
          )
      : [],
  );
  const now = $derived(carried.now);
  const asOf = $derived(
    answer && holding && asOfWhen(answer, holding, now, pcs),
  );
  /** The moment every figure here is of, when that is not now. */
  const old = $derived(onBoard(asOf, now));
  /** They said it themselves, and nothing newer is known. */
  const said = $derived(Boolean(asOf?.said && !asOf.apart));
  const saying = createSaying(
    () => $auth.user?.account_id ?? '',
    (found) => void carried.take(found),
  );
  const older = $derived(holding?.older ?? []);
  /** What each death took, while one of them is still to be taken again. */
  const taken = $derived(takenOf(holding));
  /** The deaths of which the site had no time to work that out. */
  const notKnown = $derived(holding?.taken_not_known ?? []);
  const samples = $derived(
    holding ? [...holding.samples, ...holding.unfinished] : [],
  );
  const olderSamples = $derived(older.flatMap((one) => one.samples));
  const every = $derived(samples.length + olderSamples.length);
  const rows = $derived(
    everySample ? samples : samples.slice(0, FIRST_SAMPLES),
  );
  const scans = $derived(holding?.scans ?? null);
  const more = $derived(Boolean(holding && moreThanTheSum(holding)));
  const fidOf = (one: Pick<MissingPart, 'commander'>): string | null =>
    answer?.holdings.find((each) => each.commander === one.commander)
      ?.journal_fid ??
    holding?.journal_fid ??
    null;
</script>

{#if carried.failed}
  <p role="alert" data-testid="exo-mine-problem">
    {whyNotRead(carried.trouble)}
    {#if !signInEnded(carried.trouble)}<Key onclick={() => void carried.ask()}
        >Try again</Key
      >{/if}
  </p>
{:else if answer === null}
  <p role="status">Reading your journals…</p>
{:else if holding === null || answer.holdings.every((one) => !one.read_to)}
  <Panel title="No journals yet" data-testid="exo-mine-empty">
    <p class="words">
      Upload your journals on the <a href={resolve('/account')}>Account page</a> and
      this shows the samples you have not sold, what they are worth, and what you
      earned each month. The plugin can send them too: tick "Send my exploration to
      ED-Finder" in its settings.
    </p>
  </Panel>
{:else}
  <div class="top">
    <p data-testid="exo-fresh">
      {#if holding.read_to}<Term
          label={freshLine(holding, old === null ? now : null)}
          help="What you did after that is not in it."
        />{:else}{freshLine(holding)}{/if}
      <!-- What the plugin sends comes by itself. -->
      {#if old === null && !holding.by_plugin && !answer.plugin_sends}<a
          href={resolve('/account')}>Upload newer ones</a
        >{/if}
    </p>
    <CommanderSwitch
      {commanders}
      label="Whose samples to show"
      onpick={() => (everySample = false)}
    />
  </div>

  {#if notKnown.length > 0}
    <div class="not-known">
      <Panel title={notKnownHeading(notKnown, now)} data-testid="exo-not-known">
        <p class="words">{NOT_KNOWN_WORDS}</p>
      </Panel>
    </div>
  {/if}
  {#each taken as one (`${one.journal_fid} ${one.at}`)}<LostWithDeath
      taken={one}
      {now}
      newest={one === taken[0]}
      lastTold={isLastTold(one, taken)}
    />{/each}
  <div class="two">
    <Panel title="On board" data-testid="exo-lose">
      <div class="risk">
        {#if much}
          <div role="heading" aria-level="3">
            <BigNumber
              label={old === null
                ? `If you die now you lose ${more ? 'at least' : 'about'}`
                : `${asItWas(old)}${more ? ', at least' : ''}`}
              value={holding.total_cr}
              format={credits}
              quiet={old !== null}
            />
          </div>
        {:else if holding.total_cr > 0}
          <h3 class="nothing">Nothing worth selling on board</h3>
          <p class="words" data-testid="exo-little">
            {credits(holding.total_cr)} credits{old ?? ''}.
          </p>
        {:else}
          <h3 class="nothing">
            {older.length > 0
              ? `Nothing on board for certain${asOf?.apart ? '' : (old ?? '')}`
              : more
                ? 'What you would lose is not known'
                : old === null
                  ? 'You are carrying nothing to lose'
                  : `Nothing on board${said ? '' : old}`}
          </h3>
        {/if}
        {#if each.length > 1 && much}
          <ul class="each" data-testid="exo-each">
            {#each each as one (one.journal_fid)}
              <li>
                <button
                  type="button"
                  onclick={() => commanderShown.set(one.journal_fid!)}
                  >{one.commander}</button
                >
                {#if one.plays}<Badge tone="good">Playing</Badge>{/if}
                <span>{carries(one)}</span>
              </li>
            {/each}
          </ul>
        {/if}
        <SaidEmpty {answer} {holding} {saying} {now} />
        {#if old !== null && asOf}
          <SoldSince
            {asOf}
            {now}
            nothing={!much && older.length === 0}
            onbring={() => onbring(holding.journal_fid ?? null)}
          />
        {/if}
        <PlayedElsewhere
          {asOf}
          {now}
          onbring={(whose) => onbring(fidOf({ commander: whose }))}
        />
        {#each holding.elsewhere ?? [] as one (one.commander)}
          <p class="words" data-testid="exo-elsewhere">
            {goneElsewhereLine(one, now)}
            <BringButton
              words="Send the missing flights"
              onpress={() => onbring(fidOf(one))}
            />
          </p>
        {/each}
        {#each older as one (one.commander)}
          <p class="older" data-testid="exo-older">
            {olderLine(one, now)}
            {#if one.hole_from}
              <BringButton
                words="Fill it in"
                onpress={() => onbring(fidOf(one), one)}
              />
            {:else}
              <!-- No part of the journals here is missing: another PC's are. -->
              <BringButton
                words="Send the missing flights"
                onpress={() => onbring(fidOf(one))}
              />
            {/if}
          </p>
        {/each}
        {#if holding.not_checked}
          <p class="older" data-testid="exo-not-checked">{NOT_CHECKED_WORDS}</p>
        {/if}
        {#each holding.unseen ?? [] as one (one.commander)}
          <p class="words" data-testid="exo-unseen">
            {unseenLine(one, now)}
            <BringButton
              words="Fill it in"
              onpress={() => onbring(fidOf(one), one)}
            />
          </p>
        {/each}
        {#if much || holding.total_cr === 0}<NothingKey
            {answer}
            {holding}
            {saying}
            explain
          />{/if}
        {#if scans && much}
          <div class="shares" aria-hidden="true">
            <i style:flex-grow={holding.samples_cr}></i>
            <i class="scans" style:flex-grow={scans.worth_cr}></i>
          </div>
        {/if}
        {#if much || holding.total_cr === 0}
          <dl>
            <div>
              <dt>
                <span class="key" aria-hidden="true"></span>
                <Term of="samples" />
              </dt>
              <dd>
                {credits(holding.samples_cr)}
                <small
                  >{counted(holding.samples_total, 'sample')}{bonusWords(
                    holding,
                  )}{#if older.length === 1 && older[0].hole_to && !everybodys && holding.samples_total > 0},
                    since {onDay(older[0].hole_to)}{/if}</small
                >
              </dd>
            </div>
            <div>
              <dt>
                <span class="key scans" aria-hidden="true"></span>
                <Term of="scans" />
              </dt>
              <dd>
                {#if scans}
                  {scans.complete ? '' : 'at least '}{credits(scans.worth_cr)}
                  <small
                    >{counted(scans.bodies, 'body', 'bodies')} in {counted(
                      scans.systems,
                      'system',
                    )}{#if scans.mapped > 0}, {scans.mapped} mapped{/if}</small
                  >
                {:else}
                  Not added up
                  <small>There are too many to read just now.</small>
                {/if}
              </dd>
            </div>
          </dl>
        {/if}
        {#if !much}
          <!-- Nobody flies anywhere for that. -->
        {:else if places === 'not read'}
          <p class="words" data-testid="exo-sell-problem">
            The nearest place to sell could not be read right now.
          </p>
        {:else if places}
          <SellingPlaces {holding} commander={seller} where={places} {now} />
        {/if}
        <p class="words">
          <Term
            of="on-board"
            label="What you lose if you die"
            help="Killed on foot, players report, you lose only the samples."
          />
          {#if holding.last_death && !taken.some(({ at }) => at === holding.last_death?.at)}
            You last died on {onDay(holding.last_death.at)}{holding.last_death
              .ship_lost
              ? ' and lost everything then.'
              : ', on foot, and kept your scans.'}
          {/if}
        </p>
      </div>
    </Panel>
    <div class="beside">
      <Panel title={`Samples on board${old ?? ''}`}>
        {#if every === 0}
          <p class="words">
            {said ? 'None, as you said.' : 'None, by these journals.'}
          </p>
        {:else}
          <table class="samples" data-testid="exo-samples">
            <thead>
              <tr>
                <th scope="col">Species</th>
                <th scope="col">Where</th>
                <th scope="col">Scanned</th>
                <th scope="col">Worth</th>
              </tr>
            </thead>
            <tbody>
              {#each rows as sample, place (place)}
                {@render line(sample)}
              {/each}
            </tbody>
            {#if olderSamples.length > 0 && (everySample || every <= FIRST_SAMPLES)}
              <tbody class="may-be-gone" data-testid="exo-older-samples">
                <tr>
                  <th colspan="4" scope="rowgroup">{olderHeading(older)}</th>
                </tr>
                {#each olderSamples as sample, place (place)}
                  {@render line(sample)}
                {/each}
              </tbody>
            {/if}
          </table>
          <div class="more">
            {#if !everySample && every > FIRST_SAMPLES}
              <Key onclick={() => (everySample = true)}>Show all {every}</Key>
            {:else if holding.samples_total > holding.samples.length}
              <p class="words">
                The best paid {holding.samples.length} of {holding.samples_total}.
                The sum counts them all.
              </p>
            {/if}
            {#if holding.samples_without_price > 0}
              <p class="words">
                ED-Finder has no price for {holding.samples_without_price} of them,
                so they are not in the sum.
              </p>
            {/if}
          </div>
        {/if}
      </Panel>
      <IncomeChart
        {holding}
        upTo={asOf && !asOf.upToDate && holding.read_to
          ? onDay(holding.read_to)
          : null}
      />
    </div>
  </div>
{/if}

{#snippet line(sample: ExobiologySample)}
  {@const place = placeOf(sample)}
  {@const worth = worthOf(sample)}
  <tr data-testid="exo-sample">
    <th scope="row">
      {sample.name}
      <small
        >{onDay(sample.scanned_at)}{#if everybodys && sample.commander}, <span
            data-testid="exo-whose">{sample.commander}</span
          >{/if}</small
      >
    </th>
    <td>
      <span class="system"
        >{#each place.system.split(' ') as part, at (at)}{at ? ' ' : ''}<span
            class="part"
            >{part}{#if sample.system_name && at === place.system.split(' ').length - 1}<CopyText
                text={sample.system_name}
              />{/if}</span
          >{/each}</span
      >
      <small>{place.planet}</small>
      {#if !isFinished(sample) && sample.system_name}
        <!-- It is worth nothing before the rest of it is taken. -->
        <NextInEdmc
          small
          stop={{
            system_id64: sample.system_id64,
            system: sample.system_name,
            words: restOf(sample),
          }}
          commander={answer?.holdings.find(
            (one) => one.commander && one.commander === sample.commander,
          )?.journal_fid}
        />
      {/if}
    </td>
    <td class="done">
      <span class="pips" aria-hidden="true"
        >{#each [1, 2, 3] as pip (pip)}<i class:on={sample.scans >= pip}
          ></i>{/each}</span
      >
      {isFinished(sample)
        ? 'All 3'
        : `${sample.scans} of 3${sample.scans === 3 ? ', not analysed yet' : ''}`}
    </td>
    <td class="worth">
      <strong>{worth.amount}</strong>
      <small>{worth.why}</small>
    </td>
  </tr>
{/snippet}

<style>
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem 2rem;
    margin-bottom: 0.9rem;
    padding-inline: 0.35rem;
    font-size: 0.88rem;
  }
  .top p {
    margin: 0;
  }
  a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  .not-known {
    margin-bottom: 0.9rem;
  }
  .two {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    align-items: start;
    gap: 0.9rem;
    margin-bottom: 0.9rem;
  }
  .beside {
    display: grid;
    align-content: start;
    gap: 0.9rem;
    min-width: 0;
  }
  .each {
    display: grid;
    gap: 0.3rem;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 0.95rem;
  }
  .each li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.6rem;
  }
  .each span {
    font-variant-numeric: tabular-nums;
  }
  .each button {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  @media (pointer: coarse) {
    .each button {
      padding-block: 0.4rem;
      margin-block: -0.4rem;
    }
  }
  .each button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .risk {
    display: grid;
    align-content: start;
    gap: 0.9rem;
  }
  .nothing {
    margin: 0;
    font-family: var(--font-hud);
    font-size: 1.6rem;
    font-weight: 700;
  }
  .risk :global(.kit-big-number strong) {
    font-size: clamp(3.6rem, 6vw, 5.4rem);
  }
  /* How much of it is samples and how much scans. */
  .shares {
    display: flex;
    gap: 3px;
    height: 0.7rem;
  }
  .shares i {
    flex: 1 1 0;
    min-width: 3px;
    border-radius: var(--bar-radius);
    background: var(--cool);
  }
  .shares .scans,
  .key.scans {
    background: var(--accent);
  }
  .key {
    display: inline-block;
    width: 0.7rem;
    height: 0.7rem;
    margin-right: 0.3rem;
    border-radius: 2px;
    background: var(--cool);
  }
  dl {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem 2rem;
    margin: 0;
  }
  dt {
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  dd {
    margin: 0.15rem 0 0;
    font-family: var(--font-hud);
    font-size: 1.7rem;
    font-weight: 700;
    line-height: 1.1;
  }
  small {
    display: block;
    margin-top: 0.1rem;
    /* A commander's name can be 22 letters with no space. */
    overflow-wrap: anywhere;
    color: var(--text-muted);
    font-family: var(--font-sans);
    font-size: 0.78rem;
    font-weight: 400;
    line-height: 1.4;
  }
  .words {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.88rem;
    line-height: 1.55;
  }
  .samples {
    width: 100%;
    border-collapse: collapse;
  }
  .samples th,
  .samples td {
    padding: 0.6rem 0.75rem;
    border-top: 1px solid var(--line);
    font-weight: 400;
    text-align: left;
    vertical-align: top;
  }
  .samples thead th {
    border-top: 0;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .samples tbody th {
    font-weight: 650;
  }
  .older {
    margin: 0;
    font-size: 0.95rem;
    line-height: 1.5;
  }
  .may-be-gone th[colspan] {
    padding-top: 1rem;
    color: var(--warn);
    font-size: 0.88rem;
  }
  .may-be-gone .worth strong {
    color: var(--text-muted);
  }
  .samples tbody tr:hover {
    background: var(--neon-soft);
  }
  /* Each part of a name stays whole, and the last one keeps its button. */
  .system {
    overflow-wrap: anywhere;
  }
  .part {
    white-space: nowrap;
  }
  .done {
    white-space: nowrap;
  }
  .pips {
    display: inline-flex;
    gap: 3px;
    margin-right: 0.4rem;
  }
  .pips i {
    width: 0.55rem;
    height: 0.55rem;
    border: 1px solid var(--line-strong);
    border-radius: 50%;
  }
  .pips .on {
    border-color: var(--ok);
    background: var(--ok);
  }
  .worth {
    font-variant-numeric: tabular-nums;
  }
  .worth strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.25rem;
    line-height: 1.1;
  }
  .more {
    margin-top: 0.8rem;
  }
  .more p {
    margin: 0.5rem 0 0;
  }
  @media (max-width: 62.5rem) {
    .two {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (max-width: 43.75rem) {
    .samples th,
    .samples td {
      padding-inline: 0.3rem;
      font-size: 0.88rem;
    }
    .pips {
      display: flex;
      margin-bottom: 0.2rem;
    }
  }
  /* The narrowest phones, or larger letters: each sample under the other, with
     its worth at the right of how far it is. */
  @media (max-width: 22rem) {
    .samples,
    .samples tbody {
      display: block;
    }
    .samples thead {
      display: none;
    }
    .samples tbody tr {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      padding-block: 0.5rem;
      border-top: 1px solid var(--line);
    }
    .samples tbody :is(th, td) {
      padding-block: 0.15rem;
      border-top: 0;
    }
    .samples tbody th,
    .samples td:nth-child(2) {
      grid-column: 1 / -1;
    }
    .samples .worth {
      text-align: right;
    }
  }
</style>
