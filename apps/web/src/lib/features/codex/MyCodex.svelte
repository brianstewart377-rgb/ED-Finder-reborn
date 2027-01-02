<script lang="ts">
  // "My codex": all the member has found, by region of the galaxy, by kind and
  // by colour, and what there is still to find. The site answers once with what
  // there is and what is found; the rest is counted here.
  import { onMount, tick, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { resolve } from '$app/paths';
  import {
    getExobiologyCodex,
    type CodexFind,
    type ExobiologyCodex,
  } from '$lib/api/client';
  import { whenChanged } from '$lib/api/pulse';
  import { signInEnded } from '$lib/api/while-open';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import Switch from '$lib/components/kit/Switch.svelte';
  import CommanderSwitch from '$lib/features/build/CommanderSwitch.svelte';
  import { pickedCommander } from '$lib/features/build/commanders';
  import type { Whose } from '$lib/features/exobiology/codex-mark';
  import Term from '$lib/features/explore/Term.svelte';
  import type { LastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import { commanderShown } from '$lib/persistence/stores';
  import { figure } from '$lib/words/figures';
  import { onDay } from '$lib/words/on-day';
  import {
    counts,
    depthOf,
    everySpecies,
    genera,
    KINDS,
    LIFE,
    nearlyDone,
    newest,
    ofKind,
    paintOfEntry,
    pictureOf,
    shownOf,
    whatIsKnown,
    type Kind,
    type Known,
    type Shown,
  } from './codex';
  import EntryPanel from './EntryPanel.svelte';
  import GalaxyRegions from './GalaxyRegions.svelte';
  import GroupRow from './GroupRow.svelte';
  import KindKeys from './KindKeys.svelte';
  import RegionList from './RegionList.svelte';
  import Swatch from './Swatch.svelte';

  let {
    where,
    shown: inView = true,
    onnearme,
  }: {
    where: LastSeen;
    /** The view is open. */
    shown?: boolean;
    /** Opens the targets near them, with only what is not in this codex yet:
     * that of the commander who is picked, or null for all of theirs. */
    onnearme?: (whose: Whose | null) => void;
  } = $props();

  let codex = $state.raw<ExobiologyCodex | null>(null);
  let trouble = $state.raw<unknown>(null);
  const asking = new AbortController();
  async function ask(): Promise<boolean> {
    trouble = null;
    try {
      codex = await getExobiologyCodex(asking.signal);
      return true;
    } catch (cause) {
      if (!asking.signal.aborted) trouble = cause;
      return false;
    }
  }
  onMount(() => {
    void ask();
    // Lines of the journals have come in since: the page beside the game goes
    // along. All of them are read for it, so not at once, and not while they are
    // on another view: then it is asked for as they come back to this one.
    const stop = whenChanged({ flown: 300 }, () =>
      inView ? ask() : (behind = true),
    );
    return () => {
      stop();
      asking.abort();
    };
  });

  let behind = false;
  $effect(() => {
    if (!inView || !behind) return;
    behind = false;
    untrack(() => void ask());
  });

  let kind = $state<Kind>(LIFE);
  let region = $state<number | null>(null);
  /** What they pressed themself, and keep; nothing yet. */
  let wanted = $state<Shown | null>(null);
  let way = $state<'map' | 'list'>('map');
  let pressed = $state<string | null>(null);
  let panelOpen = $state(false);

  const commanders = $derived(
    (codex?.commanders ?? []).map(({ fid, name }) => ({
      commander_name: name,
      journal_fid: fid,
    })),
  );
  const picked = $derived(pickedCommander($commanderShown.value, commanders));
  const commander = $derived(picked?.journal_fid ?? null);
  const all = $derived(codex ? everySpecies(codex) : []);
  const NONE: Known = {
    finds: new Map(),
    reported: new Map(),
    regions: new Map(),
  };
  const byKind = $derived(
    new Map(
      KINDS.map(({ id }) => {
        const species = ofKind(all, id);
        return [
          id,
          {
            species,
            known: codex ? whatIsKnown(codex, species, commander) : NONE,
          },
        ] as const;
      }),
    ),
  );
  const species = $derived(byKind.get(kind)!.species);
  const known = $derived(byKind.get(kind)!.known);
  const ofKinds = $derived(
    new Map(
      [...byKind].map(([id, one]) => [
        id,
        counts(one.species, one.known, null),
      ]),
    ),
  );
  /** Whether it is known what others reported: of stars and planets it is not. */
  const others = $derived(codex?.reported_kinds.includes(kind) ?? false);
  const choices = $derived(shownOf(others));
  /** In the whole galaxy others have reported nearly all there is. In a region
   * it tells what to look for. */
  const wish = $derived(wanted ?? (region === null ? 'found' : 'reported'));
  const shown = $derived(
    choices.some(({ value }) => value === wish) ? wish : 'found',
  );
  const here = $derived(codex?.here?.id ?? null);
  const count = $derived(counts(species, known, region));
  const rows = $derived(genera(species, known, region, shown));
  const latest = $derived(newest(known, region, 3));
  const nearly = $derived(nearlyDone(species, known, region, 3));
  const regionName = $derived(
    codex?.regions.find(({ id }) => id === region)?.name ?? null,
  );
  const depth = $derived(
    new Map(
      [...known.regions].map(([id, { entries }]) => [
        id,
        depthOf(entries.size),
      ]),
    ),
  );
  const figures = $derived(
    new Map(
      [...known.regions].flatMap(([id, { entries }]) =>
        entries.size ? [[id, figure(entries.size)] as const] : [],
      ),
    ),
  );
  function wordsOf(id: number): string {
    const one = known.regions.get(id);
    return [
      one?.entries.size ? `${figure(one.entries.size)} found` : 'None found',
      one?.reported.size
        ? `${figure(one.reported.size)} more found by others`
        : '',
    ]
      .filter(Boolean)
      .join(', ');
  }

  // Which groups are open: the newest find's to begin with, and then as pressed.
  const opened = new SvelteSet<string>();
  const shut = new SvelteSet<string>();
  const firstOpen = $derived(
    all.find(({ code }) => code === latest[0]?.find.species)?.genus ??
      rows[0]?.genus,
  );
  const idOf = (genus: string) => `${kind} ${genus}`;
  const isOpen = (genus: string) =>
    opened.has(idOf(genus)) || (genus === firstOpen && !shut.has(idOf(genus)));
  function toggle(genus: string): void {
    const id = idOf(genus);
    if (isOpen(genus)) {
      opened.delete(id);
      shut.add(id);
    } else {
      opened.add(id);
      shut.delete(id);
    }
  }

  /** The species and the colour that a key is about. */
  function entryOf(key: string | null) {
    const [code, of] = (key ?? '').split('|');
    const one = all.find((each) => each.code === code);
    return key && one
      ? {
          key,
          species: one,
          colour: one.colours.find((each) => each.code === of) ?? null,
        }
      : null;
  }
  /** "Red, Inner Orion Spur, 24 December 2026"; its region only where that is
   * not the one chosen. */
  const newestLine = (colour: string | undefined, find: CodexFind): string =>
    [
      colour,
      region === null &&
        codex?.regions.find(({ id }) => id === find.region_id)?.name,
      onDay(find.first_at),
    ]
      .filter(Boolean)
      .join(', ');
  /** The small picture of the very thing, never of another colour. */
  function thumbOf(one: ReturnType<typeof entryOf>): string | null {
    const shown = one && pictureOf(one);
    return shown?.own ? shown.picture.thumb : null;
  }
  const pictured = $derived(latest.some(({ key }) => thumbOf(entryOf(key))));
  const entry = $derived(entryOf(pressed));
  function press(key: string): void {
    pressed = key;
    panelOpen = true;
  }
  let list = $state<HTMLElement>();
  async function goTo(code: string, genus: string): Promise<void> {
    if (!isOpen(genus)) toggle(genus);
    await tick();
    list
      ?.querySelector(`[data-species="${code}"]`)
      ?.scrollIntoView({ block: 'center' });
  }
  function pick(next: Kind): void {
    kind = next;
    panelOpen = false;
  }
</script>

{#if trouble && !codex}
  {#snippet again()}<Key kind="main" onclick={() => void ask()}>Try again</Key
    >{/snippet}
  <Nothing
    trouble
    title="Your codex could not be read"
    keys={signInEnded(trouble) ? undefined : again}
    data-testid="codex-problem"
  >
    {signInEnded(trouble)
      ? 'Sign in again to see your codex.'
      : 'Try again in a minute.'}
  </Nothing>
{:else if codex === null}
  <p role="status">Opening your codex…</p>
{:else}
  <div class="top">
    <p>
      {#if codex.read_to}By your journals, up to {onDay(codex.read_to)}.{/if}
      <a href={resolve('/account')}
        >{codex.read_to ? 'Upload older ones' : 'Upload your journals'}</a
      >
    </p>
    <CommanderSwitch {commanders} label="Whose codex to show" />
  </div>
  {#if codex.finds.length === 0}
    <div class="first">
      <Panel title="Nothing in your codex yet" data-testid="codex-first">
        <ol>
          <li>
            <strong>From now on</strong>
            In EDMC's settings, on the ED-Finder tab, tick "Send my exploration to
            ED-Finder".
          </li>
          <li>
            <strong>From before</strong>
            <a href={resolve('/account')}>Upload your journals</a>. All you ever
            scanned comes in with them.
          </li>
        </ol>
      </Panel>
    </div>
  {/if}
  <KindKeys {kind} of={ofKinds} onpick={pick} />
  <div class="two">
    <section class="where kit-panel" aria-label="Where in the galaxy">
      <div class="bar">
        <Switch
          label="How to choose a region"
          options={[
            { value: 'map', text: 'Map' },
            { value: 'list', text: 'List' },
          ]}
          value={way}
          onchange={(next) => (way = next)}
        />
        {#if region !== null}
          <Key onclick={() => (region = null)}>Whole galaxy</Key>
        {:else if here !== null}
          <Key onclick={() => (region = here)}>Where I am</Key>
        {/if}
      </div>
      <div class="screen">
        {#if way === 'map'}
          <GalaxyRegions
            label="The galaxy's 42 regions, from above"
            {depth}
            {figures}
            words={wordsOf}
            selected={region}
            {here}
            place={where.chosen?.place ?? null}
            onpick={(next) => (region = next)}
          />
        {:else}
          <RegionList
            regions={codex.regions}
            {known}
            words={wordsOf}
            {here}
            selected={region}
            onpick={(next) => (region = next)}
          />
        {/if}
      </div>
    </section>

    <section class="what" aria-labelledby="codex-scope" bind:this={list}>
      <header>
        <div>
          <h2 id="codex-scope">{regionName ?? 'The whole galaxy'}</h2>
          <p class="counts" data-testid="codex-counts">
            <span
              ><strong>{figure(count.found)}</strong>
              {kind !== LIFE
                ? 'found'
                : count.found === 1
                  ? 'colour found'
                  : 'colours found'}</span
            >
            {#if kind === LIFE}
              <span><strong>{figure(count.species)}</strong> species</span>
            {/if}
            {#if region === null}
              <span
                ><strong>{figure(count.regions)}</strong> of {codex.regions
                  .length} regions</span
              >
            {/if}
            {#if others}
              <span
                ><strong>{figure(count.reported)}</strong> more found by others</span
              >
            {/if}
          </p>
        </div>
        {#if kind === LIFE && where.chosen !== null && onnearme}
          <Key
            title="Targets near you with a well paid species or colour that you have not found in their region"
            onclick={() =>
              onnearme(
                picked && {
                  fid: picked.journal_fid,
                  commander: picked.commander_name,
                },
              )}
            data-testid="codex-near-me">New ones near me</Key
          >
        {/if}
        <Switch
          label="What to show"
          options={choices}
          value={shown}
          onchange={(next) => (wanted = next)}
        />
      </header>
      {#if latest.length > 0}
        <div class="notes">
          <div class="note" data-testid="codex-newest">
            <h3>Newest</h3>
            <ul>
              {#each latest as { key, find } (key)}
                {@const one = entryOf(key)}
                <li>
                  <button type="button" onclick={() => press(key)}>
                    <Swatch
                      paint={one ? paintOfEntry(one) : undefined}
                      picture={thumbOf(one)}
                      wide={pictured}
                    />
                    <span
                      ><strong>{one?.species.name}</strong><small
                        >{newestLine(one?.colour?.name, find)}</small
                      ></span
                    >
                  </button>
                </li>
              {/each}
            </ul>
          </div>
          {#if nearly.length > 0}
            <div class="note" data-testid="codex-nearly">
              <h3>
                Nearest to done{#if region !== null}<small
                    ><Term
                      label="of those known here"
                      help="Those you or others have found in this region. The totals in the list are of every colour there is: some never grow here."
                    /></small
                  >{/if}
              </h3>
              <ul>
                {#each nearly as { species: one, entries, found, of } (one.code)}
                  <li>
                    <button
                      type="button"
                      onclick={() => void goTo(one.code, one.genus)}
                    >
                      <span class="grow"
                        ><strong>{one.name}</strong><span
                          class="pips"
                          aria-hidden="true"
                          >{#each entries as each (each.key)}<i
                              class:on={each.state === 'found'}
                              style:--paint={paintOfEntry(each)}
                            ></i>{/each}</span
                        ></span
                      >
                      <small>{found} of {of}</small>
                    </button>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}
        </div>
      {/if}
      {#if rows.length === 0}
        <p class="none" data-testid="codex-none">
          {region === null ? 'Nothing found yet.' : 'Nothing found here yet.'}
          {#if species.length > 0}
            <Key onclick={() => (wanted = 'all')}>Show what there is</Key>
          {/if}
        </p>
      {:else}
        <ul class="groups" data-testid="codex-groups">
          {#each rows as row (row.genus)}
            <GroupRow
              {row}
              {kind}
              open={isOpen(row.genus)}
              pressed={panelOpen ? pressed : null}
              ontoggle={() => toggle(row.genus)}
              onentry={press}
            />
          {/each}
        </ul>
      {/if}
    </section>
  </div>
  <div class="thanks">
    <p>
      Names, colours and regions from EDDI and Canonn, pictures from Canonn,
      with thanks.
    </p>
    <details>
      <summary>About the pictures</summary>
      <p>
        Players took them in the game. They are shown with the Canonn Research
        Group's permission, each with its photographer's name.
      </p>
      <p>
        ED-Finder was created using assets and imagery from Elite Dangerous,
        with the permission of Frontier Developments plc, for non-commercial
        purposes. It is not endorsed by nor reflects the views or opinions of
        Frontier Developments and no employee of Frontier Developments was
        involved in the making of it.
      </p>
    </details>
  </div>
  <EntryPanel
    open={panelOpen && entry !== null}
    {entry}
    {codex}
    {known}
    {region}
    everybodys={commanders.length > 1 && commander === null}
    onregion={(next) => (region = next)}
    onclose={() => (panelOpen = false)}
  />
{/if}

<style>
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem 2rem;
    margin-bottom: 0.8rem;
    padding-inline: 0.35rem;
    font-size: 0.88rem;
  }
  p {
    margin: 0;
  }
  a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  .first {
    margin-bottom: 0.9rem;
  }
  ol {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr));
    gap: 1rem 2rem;
    margin: 0;
    padding: 0;
    list-style: none;
    line-height: 1.5;
  }
  ol strong {
    display: block;
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1.1rem;
  }
  .two {
    display: grid;
    grid-template-columns: minmax(0, 11fr) minmax(0, 13fr);
    gap: 1rem;
    align-items: start;
  }
  /* The map stays while the list goes by, all of it to be seen at once. */
  .where {
    position: sticky;
    top: 0.6rem;
    max-width: calc(100vh - 5rem);
    padding: 0.35rem;
  }
  /* In the picture's corners, where there is no galaxy. */
  .bar {
    position: absolute;
    inset: 1rem 1rem auto;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    pointer-events: none;
  }
  .bar > :global(*) {
    pointer-events: auto;
  }
  .screen {
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: var(--radius-screen);
    background: var(--well-face);
    box-shadow: var(--shadow-screen-flat);
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    margin-bottom: 0.7rem;
    padding-inline: 0.35rem;
  }
  h2 {
    margin: 0;
    font-size: 1.25rem;
    line-height: 1.15;
  }
  .counts {
    display: flex;
    flex-wrap: wrap;
    gap: 0 1rem;
    color: var(--text-muted);
    font-size: 0.88rem;
  }
  .counts strong {
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
  }
  .notes {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(15rem, 100%), 1fr));
    gap: 0.6rem;
    margin-bottom: 0.7rem;
  }
  .note {
    padding: 0.6rem 0.4rem 0.4rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--panel);
  }
  .note h3 {
    margin: 0 0 0.2rem;
    padding-inline: 0.5rem;
    font-size: 0.95rem;
  }
  .note h3 small {
    margin-left: 0.5rem;
    font-family: var(--font-sans);
  }
  .grow + small {
    white-space: nowrap;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .note:only-child ul {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  }
  .note button {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    width: 100%;
    min-height: 2.6rem;
    padding: 0.25rem 0.5rem;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    box-shadow: none;
    color: var(--text);
    text-align: left;
  }
  .note button:hover {
    background: var(--neon-soft);
  }
  .note button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .note strong {
    display: block;
    font-size: 0.88rem;
    font-weight: 600;
    line-height: 1.25;
  }
  .note small {
    color: var(--text-muted);
    font-size: 0.76rem;
    font-weight: 450;
    line-height: 1.3;
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  .pips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.22rem;
    margin-top: 0.2rem;
  }
  .pips i {
    width: 0.65rem;
    height: 0.65rem;
    border: 1.5px solid color-mix(in srgb, var(--paint) 70%, transparent);
    border-radius: 50%;
  }
  .pips i.on {
    border-color: var(--paint);
    background: var(--paint);
  }
  .none {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
    padding: 1rem 0.35rem;
  }
  .thanks {
    margin: 1.4rem 0.35rem 0;
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.5;
  }
  summary {
    width: fit-content;
    padding-block: 0.25rem;
    color: var(--neon-hi);
    cursor: pointer;
  }
  summary:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  details p {
    max-width: 48rem;
    margin-top: 0.3rem;
  }
  .groups {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.45rem;
  }
  .groups > :global(:is(.some, .open)) {
    grid-column: 1 / -1;
  }
  @media (max-width: 40rem) {
    .groups {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (max-width: 60rem) {
    .two {
      grid-template-columns: minmax(0, 1fr);
    }
    .where {
      position: relative;
      top: 0;
      max-width: 40rem;
    }
  }
</style>
