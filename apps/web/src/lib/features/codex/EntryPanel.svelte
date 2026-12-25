<script lang="ts">
  // One entry of the codex, in the panel beside the page: when and where it was
  // found first, and in which regions it is found or was reported by
  // others.
  import { resolve } from '$app/paths';
  import type {
    CodexColour,
    CodexSpecies,
    ExobiologyCodex,
  } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { mapHref } from '$lib/features/map/map-href';
  import { millions } from '$lib/words/figures';
  import { onDay } from '$lib/words/on-day';
  import { LIFE, paintOfEntry, pictureOf, type Known } from './codex';
  import EntryPicture from './EntryPicture.svelte';
  import GalaxyRegions from './GalaxyRegions.svelte';
  import Glyph from './Glyph.svelte';
  import ReportedLately from './ReportedLately.svelte';

  let {
    open,
    entry,
    codex,
    known,
    region,
    everybodys,
    onregion,
    onclose,
  }: {
    open: boolean;
    entry: {
      key: string;
      species: CodexSpecies;
      colour: CodexColour | null;
    } | null;
    codex: ExobiologyCodex;
    known: Known;
    /** The region that is chosen on the page. */
    region: number | null;
    /** The finds are of more than one commander. */
    everybodys: boolean;
    onregion: (region: number) => void;
    onclose: () => void;
  } = $props();

  const nameOf = (id: number) =>
    codex.regions.find((one) => one.id === id)?.name ?? '';
  const finds = $derived((entry && known.finds.get(entry.key)) ?? []);
  /** The one of the chosen region, where there is one, or the first of all. */
  const first = $derived(
    finds.find(({ region_id }) => region_id === region) ?? finds[0] ?? null,
  );
  /** Each region once, with its first find. */
  const inRegions = $derived([
    ...new Map(
      finds
        .toReversed()
        .flatMap((one) =>
          one.region_id == null ? [] : [[one.region_id, one] as const],
        ),
    ).entries(),
  ]);
  const reported = $derived(
    entry
      ? [...(known.reported.get(entry.key) ?? [])]
          .filter((id) => !inRegions.some(([mine]) => mine === id))
          .toSorted((one, other) => nameOf(one).localeCompare(nameOf(other)))
      : [],
  );
  /** Not found yet, or not in the region that is chosen. The feed that says
   * where is of life alone. */
  const toFind = $derived(
    entry?.species.kind === LIFE &&
      (region === null
        ? finds.length === 0
        : !inRegions.some(([mine]) => mine === region)),
  );
  const depth = $derived(
    new Map([
      ...reported.map((id) => [id, 1] as const),
      ...inRegions.map(([id]) => [id, 4] as const),
    ]),
  );
  const shown = $derived(entry && pictureOf(entry));
  /** The one that did not load: the mark stands there as without it. */
  let missing = $state<string | null>(null);
  const picture = $derived(
    shown && shown.picture.url !== missing ? shown : null,
  );
  const times = $derived(finds.reduce((sum, one) => sum + one.times, 0));
  const whose = $derived(
    everybodys && first
      ? codex.commanders.find(({ fid }) => fid === first.commander_fid)?.name
      : null,
  );
</script>

<SidePanel
  id="codex-entry"
  heading={entry?.species.name ?? ''}
  subtitle={entry?.colour?.name}
  {open}
  {onclose}
>
  {#if entry}
    {#if picture}
      {#key picture.picture.url}
        <EntryPicture
          picture={picture.picture}
          alt={[entry.species.name, picture.shows?.name]
            .filter(Boolean)
            .join(', ')}
          note={picture.own ? undefined : `Shown in ${picture.shows?.name}`}
          onmissing={() => (missing = picture.picture.url)}
        />
      {/key}
    {/if}
    <div
      class={['hero', { small: picture }]}
      style:--paint={paintOfEntry(entry)}
    >
      <Glyph group={entry.species.genus} kind={entry.species.kind} />
      <p>
        {#if first}
          <strong>{times === 1 ? 'Found once' : `Found ${times} times`}</strong>
          {#if inRegions.length > 1}in {inRegions.length} regions{:else if inRegions.length === 1}in
            {nameOf(inRegions[0][0])}{/if}
        {:else}
          <strong>Not found yet</strong>
          {reported.length > 0 ? 'Others have reported it.' : ''}
        {/if}
      </p>
    </div>
    <dl>
      {#if first}
        <div>
          <dt>
            {region !== null && first.region_id === region
              ? 'First found here'
              : 'First found'}
          </dt>
          <dd>{onDay(first.first_at)}{whose ? `, by ${whose}` : ''}</dd>
        </div>
        {#if first.body_name || first.system_name}
          <div>
            <dt>Where</dt>
            <dd>
              {first.body_name ?? first.system_name}
              {#if first.system_name}<CopyText text={first.system_name} />{/if}
            </dd>
          </div>
        {/if}
      {/if}
      {#if entry.colour?.because}
        <div>
          <dt>Its colour comes from</dt>
          <dd>{entry.colour.because}</dd>
        </div>
      {/if}
      {#if entry.species.in_space}
        <div>
          <dt>Where it lives</dt>
          <dd>In space, not on a planet</dd>
        </div>
      {/if}
      {#if entry.species.value_cr}
        <div>
          <dt>A sample pays</dt>
          <dd>{millions(entry.species.value_cr)}</dd>
        </div>
      {/if}
    </dl>
    {#if first}
      <div class="keys">
        <Key
          href={mapHref(first.system_id64)}
          aria-label={`Show on map: ${first.system_name ?? 'its system'}`}
          >Show on map</Key
        >
        <Key
          href={resolve(`/system?system=${first.system_id64}`)}
          aria-label={`System page: ${first.system_name ?? 'its system'}`}
          >System page</Key
        >
      </div>
    {/if}
    {#if open && toFind}
      <ReportedLately
        species={entry.species}
        colour={entry.colour}
        regions={codex.regions}
        {region}
        commanders={codex.commanders}
      />
    {/if}
    <div class="map">
      <GalaxyRegions label={`Where ${entry.species.name} is found`} {depth} />
    </div>
    {#if inRegions.length > 0}
      <h3>Found in</h3>
      <ul>
        {#each inRegions as [id, find] (id)}
          <li>
            <button type="button" onclick={() => onregion(id)}
              >{nameOf(id)}</button
            >
            <span>{onDay(find.first_at)}</span>
          </li>
        {/each}
      </ul>
    {/if}
    {#if reported.length > 0}
      <h3>
        <Term
          label="Reported by others in"
          help="By players, from Canonn and ED-Finder's own ear. It can be in more regions than these."
        />
      </h3>
      <ul>
        {#each reported as id (id)}
          <li>
            <button type="button" onclick={() => onregion(id)}
              >{nameOf(id)}</button
            >
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</SidePanel>

<style>
  .hero {
    --glyph: 5rem;
    display: flex;
    align-items: center;
    gap: 1.1rem;
    margin-bottom: 1rem;
    padding: 1rem 1.2rem;
    border: 1px solid color-mix(in srgb, var(--paint) 55%, transparent);
    border-radius: var(--radius);
    background: radial-gradient(
      circle at 4rem 50%,
      color-mix(in srgb, var(--paint) 38%, transparent),
      transparent 70%
    );
    color: color-mix(in srgb, var(--paint) 80%, var(--text));
  }
  .hero.small {
    --glyph: 2.6rem;
    padding: 0.6rem 1rem;
  }
  .hero p {
    margin: 0;
    color: var(--text);
    line-height: 1.4;
  }
  .hero strong {
    display: block;
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.35rem;
    line-height: 1.15;
  }
  dl {
    display: grid;
    gap: 0.6rem;
    margin: 0 0 1rem;
  }
  dl div {
    display: grid;
    grid-template-columns: 9rem minmax(0, 1fr);
    gap: 0.2rem 0.8rem;
    align-items: baseline;
  }
  dt {
    color: var(--text-muted);
    font-size: 0.84rem;
  }
  dd {
    margin: 0;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-bottom: 1.1rem;
  }
  .map {
    max-width: 22rem;
    margin: 0 auto 1rem;
    border-radius: var(--radius-screen);
    box-shadow: var(--shadow-screen-flat);
  }
  h3 {
    margin: 1rem 0 0.4rem;
    font-size: 1rem;
  }
  ul {
    display: grid;
    gap: 0.2rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    align-items: baseline;
    border-bottom: 1px solid var(--line);
  }
  li span {
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  li button {
    min-height: 2.2rem;
    padding: 0;
    border: 0;
    background: none;
    box-shadow: none;
    color: var(--neon-hi);
    font-weight: 500;
    text-align: left;
  }
  li button:hover {
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  li button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
