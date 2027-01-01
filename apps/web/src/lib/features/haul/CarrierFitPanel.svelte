<script lang="ts">
  // Fill a carrier: which whole construction sites one load of a carrier could
  // finish. A site is finished when every good it still needs is aboard, so
  // the page takes the room the carrier has left and what the member's carriers
  // already hold, as Haul does, and picks the sites it could finish together: the
  // most sites, then the least to load. Every figure for that is already on the page. Where no
  // whole site fits, or two carriers share the work, it goes load by load
  // (LoadByLoad.svelte).
  import type {
    HaulBuild,
    HaulCarrier,
    HaulCarrierPlace,
  } from '$lib/api/client';
  import { asOf, buildNames, carrierLabel, siteType, tonnes } from './haul';
  import { Check } from '@lucide/svelte';
  import { inARow } from '$lib/words/in-a-row';
  import { carrierToBringTo } from './bring-to';
  import { jumpsTo } from './carrier-fuel';
  import CarrierFuelLine from './CarrierFuelLine.svelte';
  import { loadTable, type LoadToBuy } from './load-to-buy';
  import LoadByLoad from './LoadByLoad.svelte';
  import { SMALL } from './loads';
  import {
    aboardAll,
    carrierRoom,
    carrierStock,
    fillRest,
    fitCarrier,
    fitSites,
    isUnfinished,
  } from './carrier-fit';

  // `builds` are the sites in the system being looked at that the member is
  // counting; a carrier is in one system, so the sites of other systems are
  // not offered. `carrierAt` is the oldest reading of all the carriers, for one
  // whose own is not known.
  // `onwhere` opens Where to buy for the sites of the load, by market number, and
  // says for which carrier it is.
  // `places` says where the carriers are from this system, with their fuel.
  let {
    builds,
    carriers,
    carrierAt = null,
    systemName,
    places = [],
    shown = true,
    named = null,
    onwhere,
    onload,
  }: {
    builds: readonly HaulBuild[];
    carriers: readonly HaulCarrier[];
    carrierAt?: string | null;
    systemName: string;
    places?: readonly HaulCarrierPlace[];
    /** Whether the panel is open. */
    shown?: boolean;
    /** What the page's top says one load finishes: the build, by market
     * number, and the carrier to load, or each of them. The panel opens on
     * that, so that the two say the same. */
    named?: { build: number; carriers: readonly string[] } | null;
    onwhere?: (markets: number[], carrierId: string) => void;
    /** Opens Where to buy for one load of many. */
    onload?: (load: LoadToBuy) => void;
  } = $props();

  // The carrier asked about: the one the member picked, else the one the top
  // names, else the first whose room is known, else the first. Or all of them,
  // with the goods shared out: only where it is known how much each can hold.
  const ALL = 'all';
  // What was picked here holds for what the top named then: once it names
  // another build or carrier, the panel opens on that.
  const namedKey = $derived(
    named ? `${named.build}:${named.carriers.join(',')}` : '',
  );
  let pressed = $state.raw<{
    for: string;
    carrier: string | null;
    apart: number | null;
  }>({ for: '', carrier: null, apart: null });
  const now = $derived(pressed.for === namedKey ? pressed : null);
  const picked = $derived(now?.carrier ?? null);
  const apart = $derived(now?.apart ?? null);
  /** One load of each carrier finishes the build, and nothing was picked. */
  const each = $derived(
    picked === null && named !== null && named.carriers.length > 1,
  );
  const rooms = $derived(carriers.map(carrierRoom));
  const canShare = $derived(carriers.length > 1 && !rooms.includes(null));
  const carrier = $derived(
    carriers.find((one) => one.carrier_id === picked) ??
      carriers.find((one) => one.carrier_id === named?.carriers[0]) ??
      carriers.find((one) => carrierRoom(one) !== null) ??
      carriers[0] ??
      null,
  );
  const name = $derived(
    carrier ? carrierLabel(carrier, carriers.indexOf(carrier)) : '',
  );
  const place = $derived(
    places.find((one) => one.carrier_id === carrier?.carrier_id) ?? null,
  );
  const jumps = $derived(jumpsTo(place?.distance_ly));
  const capacity = $derived(carrier?.capacity_t ?? null);
  const room = $derived(carrier ? carrierRoom(carrier) : null);
  const readAt = $derived(carrier?.read_at ?? carrierAt);
  const open = $derived(builds.filter(isUnfinished));
  /** What of each good is on these carriers, together. */
  const held = (these: readonly HaulCarrier[]): Record<string, number> => {
    const sum: Record<string, number> = {};
    for (const one of these)
      for (const [symbol, count] of Object.entries(carrierStock(open, one)))
        sum[symbol] = (sum[symbol] ?? 0) + count;
    return sum;
  };
  const stock = $derived(held(carriers));
  const fit = $derived(
    carrier && room !== null && open.length > 0
      ? fitCarrier(fitSites(open), stock, room, undefined, named?.build)
      : null,
  );
  const rows = $derived(
    fit ? fit.sites.map((site, index) => ({ site, build: open[index] })) : [],
  );
  const inLoad = $derived(rows.filter((row) => row.site.state === 'in'));
  const leftOut = $derived(rows.filter((row) => row.site.state !== 'in'));
  // "Fill the rest": goods of the sites that were left out, for the room the
  // whole sites leave, in the order the sites have on the page. Offered where
  // that room is worth a stop, and put on when the member asks for it.
  const rest = $derived(
    fit && capacity !== null && fit.spareT >= capacity * SMALL
      ? fillRest(fit, fitSites(open), stock)
      : null,
  );
  // Asked for with this carrier and these whole sites: another load is asked
  // about anew.
  const restKey = $derived(
    `${carrier?.carrier_id}:${inLoad.map((row) => row.site.id).join(',')}`,
  );
  let fillsRest = $state<string | null>(null);
  const filled = $derived(fillsRest === restKey ? rest : null);
  const restOf = (id: number) =>
    filled?.sites.find((site) => site.id === id) ?? null;
  /** "14,781 t of the 21,295 t still to load for Ferrari Landing (69%)". */
  const restText = $derived(
    inARow(
      (rest?.sites ?? []).map((site) => {
        const build = open.find((one) => one.market_id === site.id);
        return `${tonnes(site.tonnes)} of the ${tonnes(site.ofT)} still to load for ${build ? siteName(build) : 'a site'} (${Math.floor((site.tonnes / site.ofT) * 100)}%)`;
      }),
    ),
  );
  const loadNow = $derived(filled?.load ?? fit?.load ?? []);
  const loadNowT = $derived(filled?.loadT ?? fit?.loadT ?? 0);
  const others = $derived(carriers.filter((one) => one !== carrier));
  /** What the sites in the load need and another carrier has. */
  const onOthersT = $derived.by(() => {
    if (!carrier || others.length === 0) return 0;
    const own = held([carrier]);
    const needed: Record<string, number> = {};
    for (const { build } of inLoad)
      for (const { symbol, left } of build.needs.goods)
        needed[symbol] = (needed[symbol] ?? 0) + left;
    return Object.entries(needed).reduce(
      (sum, [symbol, left]) =>
        sum +
        Math.max(
          0,
          Math.min(left, stock[symbol] ?? 0) - Math.min(left, own[symbol] ?? 0),
        ),
      0,
    );
  });
  const onOthers = $derived(
    onOthersT === 0
      ? null
      : `${tonnes(onOthersT)} ${inLoad.length === 1 ? 'it needs' : 'they need'} is on ${
          others.length === 1
            ? carrierLabel(others[0], carriers.indexOf(others[0]))
            : 'your other carriers'
        } already.`,
  );
  // Where no whole site fits, the carriers share the goods out, or the one
  // there is goes load by load. A single site can be looked at so too.
  const shares = $derived(
    canShare &&
      open.length > 0 &&
      (picked === ALL || each || (picked === null && inLoad.length === 0)),
  );
  /** The goods of this one build are shared out, and not those of all. */
  const sharedAlone = $derived(
    each ? (open.find((one) => one.market_id === named?.build) ?? null) : null,
  );
  const alone = $derived(
    leftOut.find((row) => row.site.id === apart)?.build ?? null,
  );
  const byLoad = $derived(shares || alone !== null || inLoad.length === 0);
  // The goods are named as the game's list names them.
  const goodNames = $derived(
    new Map(
      open.flatMap((build) =>
        build.needs.goods.map((good): [string, string] => [
          good.symbol,
          good.name ?? good.symbol,
        ]),
      ),
    ),
  );

  /** "the site", "all 3 sites" or "2 of the 3 sites". */
  function sitesText(count: number, of: number): string {
    if (count === of) return of === 1 ? 'the site' : `all ${of} sites`;
    return `${count} of the ${of} sites`;
  }

  function pick(which: string | null): void {
    pressed = { for: namedKey, carrier: which, apart: null };
    fillsRest = null;
  }
  function takeApart(which: number | null): void {
    pressed = { for: namedKey, carrier: picked, apart: which };
  }

  /** Where to buy for the whole sites and the rest together: the goods of
   * this one load, to the tonne. */
  function whereForAll(): void {
    if (!carrier || !filled) return;
    onload?.({
      about: `A full load for ${name}`,
      needs: loadTable(filled.load, goodNames),
      system: open.find((build) => build.system_id64)?.system_id64 ?? null,
      bringTo: carrierToBringTo(place),
      found: null,
    });
  }

  function siteName(build: HaulBuild): string {
    return buildNames(build).site;
  }
</script>

{#snippet loads(sites: readonly HaulBuild[], these: readonly HaulCarrier[])}
  <LoadByLoad
    builds={sites}
    carriers={these}
    mine={carriers}
    {systemName}
    {places}
    {shown}
    onwhere={onload}
  />
{/snippet}

<section class="fit" aria-label="Fill a carrier" data-testid="haul-fit">
  {#if carriers.length === 0}
    <p class="state-copy" data-testid="haul-fit-no-carrier">
      Haul has not read any carrier of yours yet, so it cannot say what would
      fit. Open Carrier Management in the game while EDMC is running, and your
      carrier will appear here.
    </p>
  {:else if carrier}
    {#if carriers.length > 1}
      <fieldset class="fit-carriers">
        <legend>Which carrier</legend>
        {#each carriers as one, slot (one.carrier_id)}
          {@const free = carrierRoom(one)}
          {@const chosen = !shares && one.carrier_id === carrier.carrier_id}
          <button
            type="button"
            class="secondary-button"
            aria-pressed={chosen}
            onclick={() => pick(one.carrier_id)}
            data-testid={`haul-fit-carrier-${one.carrier_id}`}
          >
            <span class="fit-carrier-name"
              >{carrierLabel(one, slot)}{#if chosen}<Check
                  size={16}
                  aria-hidden="true"
                />{/if}</span
            >
            <small
              >{free === null
                ? 'room not known'
                : `${tonnes(free)} free`}</small
            >
          </button>
        {/each}
        {#if canShare}
          <button
            type="button"
            class="secondary-button"
            aria-pressed={shares}
            onclick={() => pick(ALL)}
            data-testid="haul-fit-carrier-all"
          >
            <span class="fit-carrier-name"
              >{carriers.length === 2
                ? 'Both together'
                : `All ${carriers.length} together`}{#if shares}<Check
                  size={16}
                  aria-hidden="true"
                />{/if}</span
            >
            <small
              >{tonnes(rooms.reduce<number>((sum, one) => sum + (one ?? 0), 0))} free</small
            >
          </button>
        {/if}
      </fieldset>
    {/if}
    {#if shares}
      {#if named && named.carriers.length > 1 && open.length > 1}
        <p>
          <button
            type="button"
            class="secondary-button"
            onclick={() => pick(sharedAlone ? ALL : null)}
            data-testid="haul-fit-each"
            >{sharedAlone
              ? `All ${open.length} sites`
              : `Only ${siteName(open.find((one) => one.market_id === named.build) ?? open[0])}`}</button
          >
        </p>
      {/if}
      {@render loads(sharedAlone ? [sharedAlone] : open, carriers)}
    {:else if room === null || capacity === null}
      <p class="state-copy" data-testid="haul-fit-no-room">
        Haul does not know how much {name} can hold yet. It learns that when you open
        Carrier Management in the game while EDMC is running.
      </p>
    {:else if fit && byLoad}
      {#if alone && inLoad.length > 0}
        <p>
          <button
            type="button"
            class="secondary-button"
            onclick={() => takeApart(null)}
            data-testid="haul-fit-whole"
            >Back to the sites that fit whole</button
          >
        </p>
      {/if}
      {@render loads(alone ? [alone] : open, [carrier])}
      {#if carriers.length > 1 && !canShare}
        <p class="state-copy" data-testid="haul-fit-not-shared">
          Not shared out between your carriers: Haul does not know how much each
          can hold. Open Carrier Management on each of them once while EDMC is
          running.
        </p>
      {/if}
    {:else}
      <p class="fit-room" data-testid="haul-fit-room">
        <strong>{tonnes(room)}</strong> of room on {name}. It can hold {tonnes(
          capacity,
        )} and {#if aboardAll(carrier) > carrier.counted_t}has {tonnes(
            aboardAll(carrier),
          )} aboard. Haul knows which goods {tonnes(carrier.counted_t)} of that are{:else}Haul
          counts {tonnes(carrier.counted_t)} aboard{/if}{#if readAt},
          {asOf(readAt)}{/if}.
      </p>
      {#if open.length === 0}
        <p class="state-copy" data-testid="haul-fit-no-sites">
          No ticked build in {systemName} still needs anything. Tick the builds you
          are working on, on the left.
        </p>
      {:else if fit}
        <p class="fit-result" role="status" data-testid="haul-fit-result">
          {#if filled}
            Load <strong>{tonnes(filled.loadT)}</strong> to finish
            {sitesText(inLoad.length, open.length)} and fill the rest: {restText}.
            That leaves {tonnes(filled.spareT)} of room.
          {:else if fit.loadT === 0}
            Nothing to load: {onOthers
              ? 'what is on your carriers'
              : 'what is already aboard'} covers {sitesText(
              inLoad.length,
              open.length,
            )}.
          {:else}
            Load <strong>{tonnes(fit.loadT)}</strong> to finish
            {sitesText(inLoad.length, open.length)}. That leaves {tonnes(
              fit.spareT,
            )} of room.
          {/if}
          {onOthers ?? ''}
        </p>
        {#if filled}
          <p class="fit-rest" data-testid="haul-fit-rest">
            <button
              type="button"
              class="secondary-button"
              onclick={() => (fillsRest = null)}
              data-testid="haul-fit-rest-undo"
              >Only the sites that fit whole</button
            >
          </p>
        {:else if rest}
          <p class="fit-rest" data-testid="haul-fit-rest">
            <span>The room that is left takes {restText}.</span>
            <button
              type="button"
              class="secondary-button"
              onclick={() => (fillsRest = restKey)}
              data-testid="haul-fit-fill-rest">Fill the rest</button
            >
          </p>
        {/if}
        {#if place && jumps}
          <CarrierFuelLine
            carrier={place}
            way={`To ${systemName}: ${jumps}`}
            to={systemName}
            loadT={loadNowT}
          />
        {/if}
        {#if !fit.exact}
          <p class="state-copy" data-testid="haul-fit-inexact">
            There are too many ways to choose to look at them all, so this is a
            good load, not proved the best.
          </p>
        {/if}
        {#if inLoad.length > 0}
          <h3>In the load</h3>
          <ul class="fit-sites fit-in" data-testid="haul-fit-in">
            {#each inLoad as row (row.site.id)}
              <li data-testid={`haul-fit-site-${row.site.id}`}>
                <strong>{siteName(row.build)}</strong>
                {#if siteType(row.build.site_type)}<span class="fit-meta"
                    >{siteType(row.build.site_type)}</span
                  >{/if}
                <span class="fit-meta">needs {tonnes(row.site.leftT)}</span>
                {#if row.site.loadT === 0}<span class="fit-mark"
                    >Already aboard</span
                  >{/if}
              </li>
            {/each}
          </ul>
        {/if}
        {#if loadNow.length > 0}
          <h3>What to load</h3>
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <div
            class="fit-scroll"
            role="region"
            aria-label="What to load"
            tabindex="0"
          >
            <table class="fit-load" data-testid="haul-fit-load">
              <thead>
                <tr>
                  <th scope="col">Good</th>
                  <th scope="col">The sites need</th>
                  <th scope="col"
                    >{carriers.length > 1
                      ? 'On your carriers'
                      : 'Already aboard'}</th
                  >
                  <th scope="col">To load</th>
                </tr>
              </thead>
              <tbody>
                {#each loadNow as line (line.symbol)}
                  <tr data-testid={`haul-fit-good-${line.symbol}`}>
                    <th scope="row"
                      >{goodNames.get(line.symbol) ?? line.symbol}</th
                    >
                    <td>{tonnes(line.needed)}</td>
                    <td>{tonnes(line.aboard)}</td>
                    <td><strong>{tonnes(line.tonnes)}</strong></td>
                  </tr>
                {/each}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colspan="3">Total to load</th>
                  <td data-testid="haul-fit-load-total">{tonnes(loadNowT)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          {#if onwhere && loadNowT > 0}
            <p>
              <button
                type="button"
                class="secondary-button"
                onclick={() =>
                  filled
                    ? whereForAll()
                    : onwhere(
                        inLoad.map((row) => row.build.market_id),
                        carrier.carrier_id,
                      )}
                data-testid="haul-fit-where"
              >
                Where to buy this load
              </button>
            </p>
          {/if}
        {/if}
        {#if leftOut.length > 0}
          <h3>Left out</h3>
          <ul class="fit-sites fit-out" data-testid="haul-fit-out">
            {#each leftOut as row (row.site.id)}
              <li data-testid={`haul-fit-site-${row.site.id}`}>
                <strong>{siteName(row.build)}</strong>
                {#if siteType(row.build.site_type)}<span class="fit-meta"
                    >{siteType(row.build.site_type)}</span
                  >{/if}
                <span class="fit-meta">needs {tonnes(row.site.leftT)}</span>
                <span class="fit-why">
                  {#if restOf(row.site.id)}
                    {tonnes(restOf(row.site.id)!.tonnes)} of it is in this load: the
                    rest of the room.
                  {:else if row.site.state === 'too-big'}
                    Does not fit: {tonnes(row.site.loadT)} to load, and the room is
                    {tonnes(room)}.
                    <button
                      type="button"
                      class="fit-apart"
                      onclick={() => takeApart(row.site.id)}
                      data-testid={`haul-fit-apart-${row.site.id}`}
                      >Take it load by load</button
                    >
                  {:else}
                    Fits on its own ({tonnes(row.site.loadT)} to load), but not together
                    with the sites above.
                  {/if}
                </span>
              </li>
            {/each}
          </ul>
        {/if}
        <details class="fit-how" data-testid="haul-fit-how">
          <summary>How this is worked out</summary>
          <p class="state-copy">
            A site fits when the carrier can hold everything it still needs.
            What your carriers already hold is counted once, so sites that need
            the same goods share it. Haul picks the sites that finish together:
            the most of them, then the least to load. Where the top of the page
            says that one load finishes a build, that build is always in it,
            ticked or not. Apart from that one, only the ticked builds in {systemName}
            are looked at. Fill the rest puts goods of the sites that were left out
            into the room that remains, in the order of the list and the most of a
            good first.
          </p>
        </details>
      {/if}
    {/if}
  {/if}
</section>

<style>
  .fit {
    display: grid;
    gap: 0.9rem;
    align-content: start;
  }
  .fit h3 {
    margin: 0.4rem 0 0;
    color: var(--heading);
    font-size: 1.15rem;
  }
  .fit p {
    margin: 0;
  }
  .fit-carriers {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .fit-carriers legend {
    margin-bottom: 0.35rem;
    padding: 0;
    color: var(--text-dim);
    font-size: 0.8rem;
  }
  .fit-carriers button {
    display: grid;
    gap: 0.1rem;
    text-align: left;
  }
  .fit-carrier-name {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .fit-carriers small {
    color: inherit;
    font-weight: 400;
  }
  .fit-room {
    color: var(--text-muted);
  }
  .fit-room strong {
    color: var(--text);
  }
  .fit-result {
    padding: 0.85rem 1.1rem;
    border: 1px solid var(--number-line);
    border-radius: var(--radius);
    background: var(--number-face);
    box-shadow: var(--shadow-well);
    font-size: 1.05rem;
  }
  .fit-result strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.7rem;
    line-height: 1;
    text-shadow: var(--number-glow);
  }
  /* What the room that is left would take, and the key that puts it on. */
  .fit-rest {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.9rem;
  }
  .fit-sites {
    display: grid;
    gap: 0.4rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .fit-sites li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.75rem;
    padding: 0.55rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--row-face);
  }
  .fit-in li {
    border-left: 3px solid var(--ok);
  }
  .fit-out li {
    border-left: 3px solid var(--warn);
  }
  .fit-meta,
  .fit-why {
    color: var(--text-muted);
  }
  .fit-why {
    flex-basis: 100%;
  }
  .fit-apart {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  .fit-mark {
    padding: 0.05rem 0.5rem;
    border: 1px solid var(--badge-good-line);
    border-radius: var(--radius-pill);
    background: var(--badge-good-face);
    color: var(--badge-good-text);
    font-size: 0.75rem;
    font-weight: 600;
  }
  .fit-scroll {
    overflow-x: auto;
  }
  .fit-load {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.88rem;
    font-variant-numeric: tabular-nums;
  }
  .fit-load td strong {
    color: var(--neon);
  }
  .fit-load th,
  .fit-load td {
    padding: 0.45rem 0.6rem;
    border-bottom: 1px solid var(--line);
    text-align: right;
    white-space: nowrap;
  }
  .fit-load th[scope='row'],
  .fit-load thead th:first-child {
    text-align: left;
  }
  .fit-load thead th {
    color: var(--text-dim);
    font-size: 0.8rem;
    white-space: normal;
    vertical-align: bottom;
  }
  .fit-load tfoot th,
  .fit-load tfoot td {
    border-bottom: none;
    font-weight: 700;
  }
  /* On a phone the last column is the one that matters: keep it in view. */
  @media (max-width: 40rem) {
    .fit-load {
      font-size: 0.85rem;
    }
    .fit-load th,
    .fit-load td {
      padding-inline: 0.2rem;
    }
    .fit-load thead th {
      font-size: 0.75rem;
    }
    .fit-load th[scope='row'] {
      padding-left: 0;
      white-space: normal;
    }
  }
  .fit-how summary {
    width: fit-content;
    cursor: pointer;
    color: var(--neon);
  }
  .fit-how p {
    margin-top: 0.5rem;
  }
</style>
