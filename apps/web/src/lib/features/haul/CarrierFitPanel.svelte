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
    HaulCommanderHold,
  } from '$lib/api/client';
  import { asOf, buildNames, carrierLabel, siteType, tonnes } from './haul';
  import { Check } from '@lucide/svelte';
  import { inARow } from '$lib/words/in-a-row';
  import Term from '$lib/features/explore/Term.svelte';
  import { carrierToBringTo } from './bring-to';
  import { plannedCount } from './carrier-ahead';
  import { jumpsTo } from './carrier-fuel';
  import CarrierFuelLine from './CarrierFuelLine.svelte';
  import { loadTable, type LoadToBuy } from './load-to-buy';
  import LoadByLoad from './LoadByLoad.svelte';
  import { SMALL } from './loads';
  import {
    aboardAll,
    carrierRoom,
    fillRest,
    fitCarrier,
    fitSites,
    isUnfinished,
    nextOn,
    stockOn,
    withPlannedOn,
  } from './carrier-fit';
  import { isPlanned, type PlannedBuild } from './planned';

  // `builds` are the sites in the system being looked at that the member is
  // counting; a carrier is in one system, so the sites of other systems are
  // not offered. `carrierAt` is the oldest reading of all the carriers, for one
  // whose own is not known.
  // `onwhere` opens Where to buy for the sites of the load, by market number, and
  // says for which carrier it is.
  // `plan` is every step of the system's plan still to start, in its order. The
  // ticked ones are among `builds` too, and go on once the real sites are in.
  // `onplan` ticks them, or takes the tick off: so the page, Where to buy and
  // EDMC's tracker go on with the same load.
  // `places` says where the carriers are from this system, with their fuel.
  let {
    builds,
    carriers,
    carrierAt = null,
    systemName,
    places = [],
    holds = [],
    shown = true,
    named = null,
    plan = [],
    placeOf = () => null,
    onplan,
    onwhere,
    onload,
  }: {
    builds: readonly HaulBuild[];
    carriers: readonly HaulCarrier[];
    carrierAt?: string | null;
    systemName: string;
    places?: readonly HaulCarrierPlace[];
    /** What each commander's ship holds. */
    holds?: readonly HaulCommanderHold[];
    /** Whether the panel is open. */
    shown?: boolean;
    plan?: readonly PlannedBuild[];
    /** "Body 2", once it is known. */
    placeOf?: (build: PlannedBuild) => string | null;
    onplan?: (builds: readonly PlannedBuild[], on: boolean) => void;
    /** What the page's top says one load finishes: a build, by market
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
    /** The ticks there are once Add it or Take it off has done its work. */
    ticks?: string;
  }>({ for: '', carrier: null, apart: null });
  const ticksOf = (ids: readonly string[]): string => [...ids].sort().join(',');
  const ticks = $derived(
    ticksOf(builds.filter(isPlanned).map((build) => build.planned.id)),
  );
  const now = $derived(
    pressed.for === namedKey || pressed.ticks === ticks ? pressed : null,
  );
  // Those keys change what the top names, and not which carrier is asked about:
  // what was picked holds for what the top names after them.
  $effect(() => {
    if (pressed.ticks === ticks)
      pressed = {
        for: namedKey,
        carrier: pressed.carrier,
        apart: pressed.apart,
      };
  });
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
  // What is being built, and what is ticked of the plan.
  const real = $derived(open.filter((build) => !isPlanned(build)));
  const later = $derived(open.filter(isPlanned));
  /** What of each good is on these carriers, together. */
  const held = (these: readonly HaulCarrier[]): Record<string, number> =>
    stockOn([...open, ...plan], these);
  const stock = $derived(held(carriers));
  const fit = $derived(
    carrier && room !== null && open.length > 0
      ? withPlannedOn(
          fitCarrier(fitSites(real), stock, room, undefined, named?.build),
          fitSites(real),
          fitSites(later),
          stock,
        )
      : null,
  );
  const rows = $derived.by(() => {
    const byId = new Map(open.map((build) => [build.market_id, build]));
    return (fit?.sites ?? []).map((site) => ({
      site,
      build: byId.get(site.id)!,
    }));
  });
  const inLoad = $derived(rows.filter((row) => row.site.state === 'in'));
  /** How many of them are being built, and how many are only planned. */
  const plannedIn = $derived(
    inLoad.filter((row) => isPlanned(row.build)).length,
  );
  const realIn = $derived(inLoad.length - plannedIn);
  // The plan's next builds for the room that is left, once every real site is
  // in: as long as one is not, the room is for that.
  const steps = $derived(
    plan.filter(
      (step) => !inLoad.some((row) => row.site.id === step.market_id),
    ),
  );
  const next = $derived(
    room === null || realIn < real.length
      ? null
      : nextOn(
          fitSites(inLoad.map((row) => row.build)),
          fitSites(steps),
          stock,
          fit?.spareT ?? room,
        ),
  );
  const offers = $derived(
    (next?.fits ?? []).map((one, index) => ({ ...one, step: steps[index] })),
  );
  const offersT = $derived(offers.reduce((sum, one) => sum + one.addsT, 0));
  /** The plan's very next one, where it is too big for the room. A ticked one
   * is in the list of what is left out. */
  const tooBig = $derived(
    next?.short && !later.some((build) => build.market_id === next.short!.id)
      ? { ...next.short, step: steps[0] }
      : null,
  );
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

  /** "to finish all 3 sites and bring 1 planned build": what a load does. */
  const doesText = $derived.by((): string => {
    const parts = [
      ...(real.length > 0 ? [`finish ${sitesText(realIn, real.length)}`] : []),
      ...(plannedIn > 0 ? [`bring ${plannedCount(plannedIn)}`] : []),
      ...(filled ? ['fill the rest'] : []),
    ];
    return `to ${inARow(parts)}`;
  });
  const coversText = $derived(
    inARow([
      ...(real.length > 0 ? [sitesText(realIn, real.length)] : []),
      ...(plannedIn > 0 ? [plannedCount(plannedIn)] : []),
    ]),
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

  /** Puts planned builds on the load shown, or takes them off: on the carrier
   * that is shown. */
  function tick(these: readonly PlannedBuild[], on: boolean): void {
    const moved = these.map(({ planned }) => planned.id);
    const others = builds
      .filter(isPlanned)
      .map((build) => build.planned.id)
      .filter((id) => !moved.includes(id));
    pressed = {
      for: namedKey,
      carrier: carrier?.carrier_id ?? null,
      apart: null,
      ticks: ticksOf(on ? [...others, ...moved] : others),
    };
    onplan?.(these, on);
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
    {holds}
    {shown}
    onwhere={onload}
  />
{/snippet}

{#snippet fromThePlan()}
  {#if onplan && offers.length > 0}
    <div class="fit-next" data-testid="haul-fit-next">
      <p>
        {offers.length === 1
          ? "Your plan's next build fits whole in the room that is left:"
          : "Your plan's next 2 builds fit whole in the room that is left:"}
      </p>
      <ul class="fit-sites">
        {#each offers as { step, addsT }, index (step.market_id)}
          {@const where = placeOf(step)}
          <li data-testid={`haul-fit-next-${step.planned.id}`}>
            <strong>{step.site_name}</strong>
            {#if where}<span class="fit-meta">{where}</span>{/if}
            <span class="fit-meta"
              >{addsT === 0
                ? 'already aboard'
                : `${tonnes(addsT)} more to load`}</span
            >
            {#if index === 0}
              <button
                type="button"
                class="secondary-button fit-step-key"
                aria-label={`Add it: ${step.site_name}`}
                onclick={() => tick([step], true)}
                data-testid="haul-fit-add">Add it</button
              >
            {/if}
          </li>
        {/each}
      </ul>
      {#if offers.length > 1}
        <p>
          <button
            type="button"
            class="secondary-button"
            onclick={() =>
              tick(
                offers.map(({ step }) => step),
                true,
              )}
            data-testid="haul-fit-add-all"
            >Add the next {offers.length}: {tonnes(offersT)}</button
          >
        </p>
      {/if}
    </div>
  {:else if onplan && tooBig}
    <p class="state-copy" data-testid="haul-fit-next-too-big">
      The next build of your plan does not fit whole: {tooBig.step.site_name} takes
      {tonnes(tooBig.addsT)} more, and {tonnes(fit?.spareT ?? room ?? 0)} of room
      is left.
    </p>
  {/if}
  {#if onplan && (offers.length > 0 || plannedIn > 0)}
    <p class="state-copy" data-testid="haul-fit-planned-note">
      <Term of="estimate" />: the usual tonnes, not the game's own list yet. A
      planned build's goods cannot be unloaded until you have placed its site in
      the game, so they stay on the carrier until then.
    </p>
  {/if}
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
        {@render fromThePlan()}
      {:else if fit}
        <p class="fit-result" role="status" data-testid="haul-fit-result">
          {#if filled}
            Load <strong>{tonnes(filled.loadT)}</strong>
            {doesText}: {restText}. That leaves {tonnes(filled.spareT)} of room.
          {:else if fit.loadT === 0}
            Nothing to load: {onOthers
              ? 'what is on your carriers'
              : 'what is already aboard'} covers {coversText}.
          {:else}
            Load <strong>{tonnes(fit.loadT)}</strong>
            {doesText}. That leaves {tonnes(fit.spareT)} of room.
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
        {@render fromThePlan()}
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
                {#if onplan && isPlanned(row.build)}
                  {@const step = row.build}
                  <button
                    type="button"
                    class="secondary-button fit-step-key"
                    aria-label={`Take it off: ${siteName(step)}`}
                    onclick={() => tick([step], false)}
                    data-testid={`haul-fit-off-${step.planned.id}`}
                    >Take it off</button
                  >
                {/if}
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
            good first. The next builds of your plan are offered once every site is
            in, two at a time and in the plan's order, because that is the order to
            build in. Where the next one does not fit whole, a smaller one after it
            is not offered. You can still tick any of them in the list.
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
  .fit-next {
    display: grid;
    gap: 0.5rem;
  }
  /* At the end of its row, and no taller than the row was. */
  .fit-step-key {
    align-self: center;
    margin-left: auto;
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
  .fit-sites li:has(.fit-step-key) {
    align-items: center;
  }
  .fit-next li {
    border-left: 3px dashed var(--field-line);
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
