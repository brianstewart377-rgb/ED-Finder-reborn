<script lang="ts">
  // The card for the site chosen in System layout: everything about the site
  // in one place, and its name, facility, body and status changed where they
  // are shown. Every change goes through the plan's own rules (updateSite,
  // removeSite and the Primary Port locks in model.ts); the card adds none.
  // It is the one place a build is changed: System layout's tiles and table,
  // Build order's names and the Summary all open it.
  import { onDestroy, tick } from 'svelte';
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
  } from '$lib/api';
  import type { HaulSite } from '$lib/api/client';
  import { asOf, tonnes } from '$lib/features/haul/haul';
  import Badge from '$lib/components/kit/Badge.svelte';
  import { ask as askThem } from '$lib/components/kit/ask';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import { bodyLook } from './body-colours';
  import DockedBuildIt from './DockedBuildIt.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import EconomyBar from './EconomyBar.svelte';
  import {
    buildEconomy,
    economyColour,
    economyTotal,
    economyWords,
    type EconomyWhySelection,
  } from './economy-presentation';
  import { facilityShortName, stepOnBody } from './facility-names';
  import {
    progressText,
    siteOfStep,
    sitesForStep,
    type JoinedSites,
  } from './haul-sites';
  import { facilityLayouts, layoutChoiceWords } from './layouts';
  import {
    bodyWords,
    facilityFitsLocation,
    locationLabel,
    nonCurrentLocation,
    placeName,
    type PlannerLocation,
  } from './locations';
  import {
    facilitySlotKind,
    otherFirstPorts,
    primaryPortLocks,
    PRIMARY_PORT_PROTECTION,
    type PlannerModel,
    type PlannerSite,
  } from './model';
  import type { GoodsTable } from './goods';
  import PlanIcon from './PlanIcon.svelte';
  import {
    peopleRange,
    portGrowthHelp,
    portPeople,
    partWords,
    systemPeople,
  } from './population';
  import PortSells from './PortSells.svelte';
  import PortWant from './PortWant.svelte';
  import type { WantToSell } from './sell-ways';
  import PortInGame from './PortInGame.svelte';
  import Planet from './Planet.svelte';
  import {
    blockedSteps,
    changedStats,
    facilityPad,
    facilityUnlocks,
    prerequisiteStates,
  } from './picker-details';
  import {
    earnsWhenFinished,
    needsMorePoints,
    PLAN_WORDS,
    pointsShort,
    ordinal,
    restatesStatus,
    resultLabel,
    stepReasonLabel,
    type Tier,
  } from './presentation';
  import {
    facilityOptionLabel,
    marketLinks,
    siteFeeds,
    STATUS_LABELS,
    siteCardTitle,
  } from './site-card';
  import { STAT_ROWS, statScale, type PlanStats } from './stats-presentation';
  import HaulLink from './HaulLink.svelte';
  import ShopLink from './ShopLink.svelte';
  import SnapshotBar from './SnapshotBar.svelte';
  import SnapshotChange from './SnapshotChange.svelte';
  import {
    createSnapshots,
    figureChange,
    linkShifts,
    portThen,
    type Snapshots,
  } from './snapshots';
  import NotFirstPort from './NotFirstPort.svelte';
  import TakeOffHaul from './TakeOffHaul.svelte';

  type Patch = Partial<
    Pick<
      PlannerSite,
      'name' | 'status' | 'body_ref' | 'facility_id' | 'slot_kind' | 'layout'
    >
  >;
  let {
    site,
    model,
    facilities,
    locations,
    bodies,
    systemName,
    evaluation,
    stale,
    view,
    closeButton = true,
    onclose,
    onupdate,
    onremove,
    onfirstport,
    onselectsite,
    onwhy,
    oneconomywhy,
    realSites = null,
    joined = {},
    lookingForSites = false,
    onlink,
    onlook,
    onoffhaul,
    onasking,
    snapshots = createSnapshots(),
    goods = null,
    want = null,
    gameSystem,
  }: {
    site: PlannerSite;
    model: PlannerModel;
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    bodies: PlanBodiesV1;
    systemName: string;
    evaluation: PlanEvaluationV1 | null;
    stale: boolean;
    /** Built so far or Whole plan built, as the Summary shows it. */
    view: 'now' | 'after_plan';
    /** Off inside a side panel, whose own bar has the name, the step and
     * Close. */
    closeButton?: boolean;
    onclose: () => void;
    onupdate: (id: string, patch: Patch) => void;
    onremove: (id: string) => void;
    /** Another build was the first port: the two change places. False when
     * the plan could not be changed. */
    onfirstport?: (id: string) => boolean;
    /** Shows another site's card: a site this one is linked with. */
    onselectsite: (id: string) => void;
    onwhy: (id: string) => void;
    oneconomywhy: (selection: EconomyWhySelection) => void;
    /** The member's real construction sites in this system, from Haul; null
     * for a visitor, and until they are known. */
    realSites?: readonly HaulSite[] | null;
    /** Which step the member has said each real site is. */
    joined?: JoinedSites;
    /** While Haul is being asked again for the member's sites. */
    lookingForSites?: boolean;
    /** The member said a real site is this step ("Docked? Build it"). */
    onlink?: (siteId: string, marketId: number) => void;
    /** Ask Haul again for the member's sites. */
    onlook?: () => void;
    /** Take a real site off the member's Haul list (it was demolished in
     * the game). Throws when the site will not. Without it, nothing is
     * asked. */
    onoffhaul?: (marketId: number) => Promise<void>;
    /** Which real site the card is asking about just now (null once it is
     * not), so that Build order does not list it as a site not in the plan. */
    onasking?: (marketId: number | null) => void;
    /** The page's snapshots: this site's outlasts the card. */
    snapshots?: Snapshots;
    /** Which economy each building good comes with, from the catalogue. */
    goods?: GoodsTable | null;
    /** Asks for the ways to have this port sell a good, and adds one. */
    want?: WantToSell | null;
    /** The plan's system: a finished port's card then says what the port is
     * in the game. Without it, nothing is asked. */
    gameSystem?: string;
  } = $props();

  const id = $props.id();
  const STATUSES: PlannerSite['status'][] = [
    'planned',
    'building',
    'complete',
    'demolished',
  ];
  let element = $state<HTMLElement>();
  let editing = $state(false);
  let draft = $state('');
  let nameInput = $state<HTMLInputElement>();
  let nameButton = $state<HTMLButtonElement>();
  let statusSelect = $state<HTMLSelectElement>();

  const facilityById = $derived(
    new Map(facilities.map((facility) => [facility.id, facility])),
  );
  const index = $derived(
    model.sites.findIndex((item) => item.site_id === site.site_id),
  );
  const facility = $derived(facilityById.get(site.facility_id));
  const title = $derived(siteCardTitle(site, facilities));
  const layouts = $derived(facilityLayouts(site.facility_id));
  const locks = $derived(index === 0 ? primaryPortLocks(site) : null);
  const otherPorts = $derived(
    otherFirstPorts(
      model,
      (facilityId) => facilityById.get(facilityId)?.is_port ?? false,
    ),
  );
  /** A build with where it stands: "Orbis at body 2". */
  const whereItStands = (other: PlannerSite) =>
    stepOnBody(
      other,
      facilityById.get(other.facility_id),
      facilities,
      bodyWords(other.body_ref, locations, systemName),
    );
  const step = $derived(
    evaluation?.steps.find((item) => item.site_id === site.site_id),
  );
  const location = $derived(
    site.body_ref
      ? locations.find((item) => item.body_ref === site.body_ref)
      : undefined,
  );
  const nonCurrent = $derived(nonCurrentLocation(bodies, site.body_ref));
  /** A port's own people once it is full, and how much of the system's they
   * are in the view the page shows. Null for a build that is no port, and for
   * a port this cannot be said of. */
  const people = $derived.by(() => {
    if (site.status === 'demolished') return null;
    const own = portPeople(site, locations);
    if (own?.people == null) return null;
    const system = systemPeople(model.sites, locations, view);
    const counted = system.ports.some((port) => port.site_id === site.site_id);
    return {
      range: peopleRange(own.people),
      help: portGrowthHelp(own),
      share:
        counted && system.ports.length > 1
          ? partWords(own.people, system.total)
          : null,
    };
  });
  const facilityOptions = $derived(
    facilities.filter(
      (option) =>
        // The Primary Port must stay a port, and a site keeps to what fits
        // where it is; move it first to build something else.
        (index !== 0 || option.is_port) &&
        (!location || facilityFitsLocation(option, location)),
    ),
  );
  const bodyOptions = $derived(
    locations.filter(
      (option) =>
        // A site stays shown where it is, even where it no longer fits: the
        // game once let anything be built on a star's belt, and those sites
        // are still there.
        option.body_ref === site.body_ref ||
        // Nothing goes on the surface of a body known not to be landable,
        // even a facility the catalogue no longer has.
        ((site.slot_kind !== 'surface' || option.is_landable !== false) &&
          (!facility || facilityFitsLocation(facility, option))),
    ),
  );
  /** The real site this step is, by what the member said or by its name. */
  const real = $derived(
    realSites ? siteOfStep(index, realSites, model.sites, joined) : null,
  );
  // "Docked? Build it": for a member, on a build not yet linked to a real
  // site. On every planned build, which is what the member goes and places; on
  // one already marked as being built, only when Haul has a site it could be.
  const fitting = $derived(
    realSites && real === null
      ? sitesForStep(site, realSites, model.sites, joined).fits.length
      : 0,
  );
  const canLink = $derived(
    realSites !== null &&
      onlink !== undefined &&
      real === null &&
      (site.status === 'planned' ||
        (site.status === 'building' && fitting > 0)),
  );
  let docking = $state(false);
  let dockedButton = $state<HTMLButtonElement>();
  let heading = $state<HTMLElement>();
  async function openDocked(): Promise<void> {
    docking = true;
    await tick();
    element
      ?.querySelector('[data-testid="plan-docked-box"]')
      ?.scrollIntoView?.({ block: 'nearest' });
  }
  async function closeDocked(): Promise<void> {
    docking = false;
    await tick();
    dockedButton?.focus();
  }
  // The real site, still being built, of a step the member has just set to
  // demolished: they are asked, under Status, whether to take it off Haul.
  // It is kept here because a demolished step is no longer matched to it.
  let leaving = $state<HaulSite | null>(null);
  function ask(site: HaulSite | null): void {
    leaving = site;
    onasking?.(site?.market_id ?? null);
  }
  onDestroy(() => {
    if (leaving) onasking?.(null);
  });
  function setStatus(status: PlannerSite['status']): void {
    // Demolished in the game, and Haul still lists the site: ask.
    if (status === 'demolished' && real?.state === 'building' && onoffhaul)
      ask(real);
    else if (leaving) ask(null);
    onupdate(site.site_id, { status });
  }
  async function stopAsking(): Promise<void> {
    ask(null);
    await tick();
    statusSelect?.focus();
  }
  const ports = $derived(evaluation?.economies[view] ?? []);
  const portEconomy = $derived(
    ports.find((port) => port.site_id === site.site_id),
  );
  /** What it sells, in the view the page shows. */
  const portGoods = $derived(
    evaluation?.goods?.[view].find((port) => port.site_id === site.site_id),
  );
  /** A port that starts with its body's economies, at a body whose kind Plan
   * does not know: nothing is said of its goods, rather than that it has
   * none. (An industrial outpost, say, starts with its own.) */
  const kindUnknown = $derived(
    portEconomy?.economies.length === 0 ||
      (!!facility?.is_colony_port &&
        !!evaluation?.economies.notes.some(
          (note) =>
            ['unknown_body_kind', 'unknown_body_ref'].includes(note.code) &&
            note.body_ref === site.body_ref,
        )),
  );
  /** The economy it is drawn in on the page. */
  const economy = $derived(
    buildEconomy(facility, portEconomy?.economies ?? []),
  );
  /** "Tier 1, in orbit of body 3". */
  const whereWords = $derived.by(() => {
    const tier = facility ? `Tier ${facility.tier}, ` : '';
    if (!location) return `${tier}not on a body yet`;
    const place = site.slot_kind === 'surface' ? 'surface of' : 'orbiting';
    return `${tier}${place} ${bodyWords(location.body_ref, locations, systemName)}`;
  });
  const nowEconomies = $derived(
    evaluation?.economies.now.find((port) => port.site_id === site.site_id)
      ?.economies ?? [],
  );
  const afterEconomies = $derived(
    evaluation?.economies.after_plan.find(
      (port) => port.site_id === site.site_id,
    )?.economies ?? [],
  );
  const links = $derived(marketLinks(portEconomy));
  /** This site's snapshot. Its step's figures are the same in Built so far
   * and Whole plan built; a port's economies and links are not, so those are compared
   * only in the view the snapshot was taken in. */
  const snapshot = $derived(snapshots.site(site.site_id));
  const stepThen = $derived(
    snapshot?.evaluation.steps.find((item) => item.site_id === site.site_id),
  );
  const sameView = $derived(snapshot?.view === view ? snapshot : null);
  const linkRows = $derived(
    linkShifts(portEconomy, sameView ? portThen(sameView, site.site_id) : null),
  );
  const resultThen = $derived(
    step && stepThen && stepThen.result !== step.result
      ? resultLabel[stepThen.result]
      : null,
  );
  function takeSnapshot(): void {
    if (evaluation)
      snapshots.setSite(site.site_id, {
        taken_at: new Date(),
        view,
        evaluation,
      });
  }
  const feeds = $derived(siteFeeds(site.site_id, ports));
  const siteNames = $derived(
    Object.fromEntries(
      model.sites.map((item) => [item.site_id, siteName(item)]),
    ),
  );
  const cargoTonnes = $derived.by(() => {
    const cargo = evaluation?.cargo;
    if (site.status !== 'planned' || !cargo) return null;
    if (cargo.first_port?.site_id === site.site_id)
      return cargo.first_port.tonnes;
    return (
      cargo.sites.find((item) => item.site_id === site.site_id)?.tonnes ?? null
    );
  });
  const viewLabel = $derived(
    view === 'now' ? PLAN_WORDS.now : PLAN_WORDS.afterThePlan,
  );
  const TIERS: readonly Tier[] = [2, 3];
  /** What a step being built will earn once finished: "Whole plan built"
   * counts it already, the step's own figures not yet. */
  const finished = $derived(step ? earnsWhenFinished(step, facility) : null);
  /** The tiers this step is short of, each with how many points. */
  const shortTiers = $derived(
    step
      ? TIERS.flatMap((tier) => {
          const short = pointsShort(step, tier);
          return short === null ? [] : [{ tier, short }];
        })
      : [],
  );
  /** The reasons not already said beside the figures. */
  const otherReasons = $derived(
    step?.reasons.filter(
      (reason) =>
        !shortTiers.some(
          ({ tier }) =>
            reason === (tier === 2 ? 'INSUFFICIENT_T2' : 'INSUFFICIENT_T3'),
        ),
    ) ?? [],
  );

  // What the build adds, from the catalogue, in the facility picker's words.
  const pad = $derived(facility ? facilityPad(facility) : null);
  /** Its own five figures, 0 where the catalogue has none; nothing from an
   * older API that sends no stats, so the card claims nothing then. */
  const figures = $derived.by((): PlanStats | null => {
    const stats = facility?.stats;
    if (!stats) return null;
    return Object.fromEntries(
      STAT_ROWS.map(([key]) => [key, stats[key] ?? 0]),
    ) as PlanStats;
  });
  const statRows = $derived(facility && figures ? changedStats(facility) : []);
  /** The Summary's scale, on this one build's figures: the largest of its
   * five, so that its rows compare. */
  const figureScale = $derived(
    figures ? statScale({ now: figures, after_plan: figures }) : 0,
  );
  const unlocks = $derived(facility ? facilityUnlocks(facility) : []);
  const blocked = $derived(
    site.status === 'planned' && step?.result === 'BLOCKED',
  );
  /**
   * What it needs first, against the plan, for a planned step only: Plan's
   * check never looks again at a site that is built or being built
   * (cpe/budget.py). The sites before it are the ones that check counts:
   * every complete or building site wherever it is in the list, and the
   * planned steps above this one. The picker's rule then leaves out the
   * demolished ones and those whose own step is blocked.
   */
  const requirements = $derived.by(() => {
    if (!facility || site.status !== 'planned') return [];
    const before = model.sites.filter(
      (item, at) =>
        item.site_id !== site.site_id &&
        (item.status === 'complete' ||
          item.status === 'building' ||
          at < index),
    );
    const states = prerequisiteStates(
      facility,
      facilities,
      before,
      blockedSteps(evaluation?.steps ?? [], site.site_id),
    );
    return states.map((requirement, at) => {
      const group = facility.prerequisites[at];
      const later = model.sites.some(
        (item, place) =>
          place > index &&
          item.status === 'planned' &&
          group.includes(item.facility_id),
      );
      return requirement.state === 'missing' && later
        ? {
            ...requirement,
            text: `${requirement.text} (the one in the plan comes later in the build order)`,
          }
        : requirement;
    });
  });
  const addsSomething = $derived(
    site.status === 'demolished' ||
      pad !== null ||
      figures !== null ||
      unlocks.length > 0 ||
      requirements.length > 0 ||
      blocked,
  );

  /** The facility's name: where it is, or its step, stands beside it. */
  function facilityWords(facilityId: string): string {
    const found = facilityById.get(facilityId);
    return found ? facilityShortName(found, facilities) : facilityId;
  }

  function siteName(item: PlannerSite): string {
    return item.name || facilityWords(item.facility_id);
  }

  /** The figure after this step: red where this step is short of that tier
   * or, when it is short of none, where the figure is below 0. */
  function afterIsRed(tier: Tier): boolean {
    if (!step) return false;
    if (shortTiers.length) return shortTiers.some((item) => item.tier === tier);
    return (tier === 2 ? step.t2_after : step.t3_after) < 0;
  }

  /** "Mining Outpost (step 49)", for a button that shows that site. */
  function siteLabel(siteId: string): string {
    const at = model.sites.findIndex((item) => item.site_id === siteId);
    return at < 0 ? siteId : `${siteName(model.sites[at])} (step ${at + 1})`;
  }

  function points(t2: number, t3: number): string {
    return t2 || t3 ? `${t2} T2 / ${t3} T3` : 'Nothing';
  }

  /** What the card says when the site gives no port anything. */
  function feedsNothing(): string {
    if (!facility?.economy) return 'Gives no economy.';
    if (site.status === 'demolished') return 'Gives nothing: it is demolished.';
    if (view === 'now' && site.status !== 'complete')
      return 'Gives nothing now: it is not finished yet.';
    return 'Feeds no port in this plan.';
  }

  async function startEditing(): Promise<void> {
    draft = site.name;
    editing = true;
    await tick();
    nameInput?.focus();
    nameInput?.select();
  }

  async function stopEditing(save: boolean): Promise<void> {
    const name = draft.trim();
    editing = false;
    if (save && name !== site.name) onupdate(site.site_id, { name });
    await tick();
    nameButton?.focus();
  }

  function nameKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void stopEditing(true);
    } else if (event.key === 'Escape') {
      // Only the name editing stops: the card stays open.
      event.preventDefault();
      event.stopPropagation();
      void stopEditing(false);
    }
  }

  async function remove(): Promise<void> {
    // The card can be another one's by the time of the answer.
    const { site_id } = site;
    const agreed = await askThem({
      title: `Remove step ${index + 1}, ${title}, from the plan?`,
      words: 'It goes from the build order too.',
      yes: 'Remove it',
    });
    if (!agreed) return;
    onremove(site_id);
  }

  // Escape closes the card only while focus is inside it, so it never takes
  // the key from a dialog that is open over the plan. Heard on the card
  // itself, before the side panel it may stand beside hears it.
  function keydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    onclose();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape alone, from the controls inside; every one of them is a real control) -->
<section
  bind:this={element}
  class="plan-pane site-card"
  aria-label={`Selected site: ${title}`}
  data-plan-site-card={site.site_id}
  onkeydown={keydown}
>
  {#if closeButton}<div class="site-card-head">
      <p class="site-card-step">
        Step {index + 1}{#if index === 0}<span
            class="plan-chip site-card-primary"
            ><span aria-hidden="true">★</span> Primary Port</span
          >{/if}
      </p>
      <button
        type="button"
        class="site-card-close"
        aria-label="Close site card"
        onclick={onclose}>{PLAN_WORDS.close}</button
      >
      <h2 bind:this={heading} class="site-card-title" tabindex="-1">
        <span class="plan-sr-only">Selected site:</span>
        {title}
      </h2>
    </div>{/if}

  <!-- What it is, at a glance: where, how far along, and in which economy. -->
  <div class="site-card-hero">
    {#if location}<Planet
        look={bodyLook(location)}
        size={64}
        ringed={location.has_rings}
      />{/if}
    <div>
      <p class="site-card-marks">
        <Badge
          tone={site.status === 'complete'
            ? 'good'
            : site.status === 'building'
              ? 'plain'
              : 'quiet'}>{STATUS_LABELS[site.status]}</Badge
        >
        {#if blocked}<Badge tone="bad">{resultLabel.BLOCKED}</Badge>{/if}
        {#if economy}<strong
            class="site-card-economy"
            title={economy.label}
            style:--economy-colour={economyColour(economy.name)}
            >{economyWords(economy.name)}</strong
          >{/if}
      </p>
      <p>
        {whereWords}
      </p>
    </div>
  </div>

  <!-- What comes next for it, before all there is to read and to change. -->
  {#if real || cargoTonnes !== null || canLink}
    <div class="site-card-next" data-plan-site-next>
      {#if real}<p
          class="site-card-real"
          title="This build follows that site. To unlink it, open Your sites."
          data-testid="plan-card-real-site"
        >
          <span class="site-card-label">In game</span>
          {#if real.site_name !== title}<strong
              >{real.site_name ?? 'A site not named yet'}</strong
            >{/if}
          <span>{progressText(real)}, {asOf(real.read_at)}</span>
        </p>{/if}
      {#if cargoTonnes !== null && !real}<p class:stale>
          About {tonnes(cargoTonnes)} to haul (estimate).
        </p>{/if}
      {#if canLink || real?.state === 'building' || (cargoTonnes !== null && realSites !== null && real === null)}
        <div class="site-card-keys">
          {#if real?.state === 'building'}
            <HaulLink
              system={model.system_id64}
              market={real.market_id}
              about={title}
            />
          {:else if cargoTonnes !== null && realSites !== null && real === null}
            <ShopLink
              system={model.system_id64}
              step={site.site_id}
              about={title}
            />
          {/if}
          {#if canLink}<button
              bind:this={dockedButton}
              type="button"
              class="site-card-docked"
              aria-expanded={docking}
              title={fitting > 0
                ? 'Haul has read a construction site of yours here that is not in the plan yet. Is it this build?'
                : 'Placed this build in the game and docked at it? Link the real site to it'}
              onclick={() => void (docking ? closeDocked() : openDocked())}
              data-testid={`plan-docked-${site.site_id}`}
              >Docked? Build it</button
            >{/if}
        </div>
      {/if}
    </div>
  {/if}
  {#if docking && canLink && realSites}
    <DockedBuildIt
      step={site}
      {index}
      label={title}
      sites={realSites}
      planSites={model.sites}
      {joined}
      looking={lookingForSites}
      onlink={(found, patch) => {
        onlink?.(site.site_id, found.market_id);
        if (Object.keys(patch).length > 0) onupdate(site.site_id, patch);
        docking = false;
        // The button has gone: the hand goes to the card's name.
        // In a side panel that is the panel's own heading.
        void tick().then(() =>
          (
            heading ??
            element?.closest('.side-panel')?.querySelector<HTMLElement>('h2')
          )?.focus({ preventScroll: true }),
        );
      }}
      {onlook}
      onclose={() => void closeDocked()}
    />
  {/if}

  <SnapshotBar
    {snapshot}
    {view}
    ready={!!step && !stale}
    byView={facility?.is_port ? 'economies' : 'none'}
    ontake={takeSnapshot}
    onclear={() => snapshots.setSite(site.site_id, null)}
  />

  <div class="site-card-fields">
    <div class="site-card-field">
      <span class="site-card-label" id={`${id}-name`}>Name</span>
      {#if editing}
        <div class="site-card-name-edit">
          <input
            bind:this={nameInput}
            bind:value={draft}
            maxlength="64"
            aria-labelledby={`${id}-name`}
            placeholder={facilityWords(site.facility_id)}
            onkeydown={nameKeydown}
          />
          <button
            type="button"
            aria-label="Save the name"
            title="Save the name"
            onclick={() => stopEditing(true)}
            ><span aria-hidden="true">✓</span></button
          >
          <button
            type="button"
            aria-label="Cancel"
            title="Cancel"
            onclick={() => stopEditing(false)}
            ><span aria-hidden="true">✕</span></button
          >
        </div>
      {:else}
        <button
          bind:this={nameButton}
          type="button"
          class="site-card-name"
          aria-label={`Change the name: ${site.name || 'no name yet'}`}
          title="Change the name"
          onclick={startEditing}
          ><span class:plan-muted={!site.name}
            >{site.name || 'No name yet'}</span
          ><span aria-hidden="true" class="site-card-pencil">✎</span></button
        >
      {/if}
    </div>
    <label class="site-card-field">
      <span class="site-card-label">Facility</span>
      <select
        value={site.facility_id}
        disabled={locks?.facility ?? false}
        aria-describedby={locks?.facility ? `${id}-protection` : undefined}
        onchange={(event) => {
          const chosen = facilityById.get(event.currentTarget.value);
          if (chosen)
            onupdate(site.site_id, {
              facility_id: chosen.id,
              slot_kind: facilitySlotKind(chosen),
            });
        }}
      >
        {#if !facilityOptions.some((option) => option.id === site.facility_id)}<option
            value={site.facility_id}
            disabled
            >{facility
              ? facilityOptionLabel(facility, facilities)
              : site.facility_id} (choose one that fits)</option
          >{/if}
        {#each ['orbital', 'surface'] as kind (kind)}
          {@const group = facilityOptions.filter(
            (option) => facilitySlotKind(option) === kind,
          )}
          {#if group.length}
            <optgroup label={kind === 'orbital' ? 'Orbital' : 'Surface'}>
              {#each group as option (option.id)}<option value={option.id}
                  >{facilityOptionLabel(option, facilities)}</option
                >{/each}
            </optgroup>
          {/if}
        {/each}
      </select>
    </label>
    {#if layouts.length}
      <!-- What it is built as in the game. It changes nothing Plan checks,
           so it stays open to change on a Primary Port whose facility is
           locked: a record of the layout that was built. -->
      <!-- No label element: the word in it can be pressed, and would take the
           label from the list. -->
      <div class="site-card-field">
        <span class="site-card-label"><Term of="layout" /></span>
        <select
          value={site.layout ?? ''}
          aria-label="Layout"
          data-plan-site-layout
          onchange={(event) =>
            onupdate(site.site_id, {
              layout: event.currentTarget.value || undefined,
            })}
        >
          <option value="">Not chosen</option>
          {#each layouts as layout, at (layout)}<option value={layout}
              >{layoutChoiceWords(layouts, at)}</option
            >{/each}
        </select>
      </div>
    {/if}
    <label class="site-card-field half">
      <span class="site-card-label">Body</span>
      <select
        value={site.body_ref ?? ''}
        disabled={locks?.body ?? false}
        aria-describedby={locks?.body ? `${id}-protection` : undefined}
        onchange={(event) =>
          onupdate(site.site_id, {
            body_ref: event.currentTarget.value || null,
          })}
      >
        {#if nonCurrent}<option value={site.body_ref} disabled
            >{locationLabel(site.body_ref, locations, bodies, systemName)} (no longer
            current)</option
          >{/if}
        <option value="">Unplaced</option>
        {#each bodyOptions as option (option.body_ref)}<option
            value={option.body_ref}>{placeName(option, systemName)}</option
          >{/each}
      </select>
    </label>
    <label class="site-card-field half">
      <span class="site-card-label">Status</span>
      <select
        bind:this={statusSelect}
        value={site.status}
        disabled={locks?.status ?? false}
        aria-describedby={locks?.status ? `${id}-protection` : undefined}
        onchange={(event) =>
          setStatus(event.currentTarget.value as PlannerSite['status'])}
      >
        {#each locks?.allowedStatuses ?? STATUSES as status (status)}<option
            value={status}>{STATUS_LABELS[status]}</option
          >{/each}
      </select>
    </label>
    {#if leaving && onoffhaul}
      {@const gone = leaving}
      <TakeOffHaul
        site={gone}
        onyes={() => onoffhaul(gone.market_id)}
        onclose={() => void stopAsking()}
      />
    {/if}
    {#if locks}<p id={`${id}-protection`} class="plan-muted">
        {PRIMARY_PORT_PROTECTION}
      </p>{/if}
    {#if onfirstport && model.sites[0]}
      <NotFirstPort
        first={index === 0 &&
          (site.status !== 'planned' || !!otherPorts.length)}
        others={otherPorts}
        step={(other) => model.sites.indexOf(other) + 1}
        describe={whereItStands}
        status={(other) => STATUS_LABELS[other.status]}
        now={{ name: whereItStands(model.sites[0]), step: index + 1 }}
        onchoose={onfirstport}
      />
    {/if}
  </div>

  {#if gameSystem && facility?.is_port && site.status === 'complete'}
    <PortInGame
      systemId={gameSystem}
      step={site}
      {real}
      plan={evaluation && bodies.economy_facts_generation_id != null
        ? nowEconomies
        : null}
      {stale}
    />
  {/if}

  <section class="site-card-part" aria-labelledby={`${id}-points`}>
    <h3 id={`${id}-points`}>
      <Term of="tier" label="Construction points" />
    </h3>
    {#if !step}
      <p class="plan-muted">Worked out once Plan has checked the plan.</p>
    {:else}
      <div class:stale>
        <dl class="site-card-points">
          <div>
            <dt>Costs</dt>
            <dd>{points(step.cost_t2, step.cost_t3)}</dd>
          </div>
          <div>
            <dt>
              {#if finished}<Term
                  label="Earns"
                  help="You get these points when it is finished. “Whole plan built” counts them already; “After this step” does not yet."
                />{:else}Earns{/if}
            </dt>
            <dd>
              {#if finished}<span class="site-card-later" data-plan-site-earns
                  >{points(finished.t2, finished.t3)} when finished</span
                >{:else}{points(step.reward_t2, step.reward_t3)}{/if}
            </dd>
          </div>
          <div>
            <dt>After this step</dt>
            <dd data-plan-site-after>
              <span>
                {#each TIERS as tier, at (tier)}{at > 0 ? ' / ' : ''}<span
                    data-tier={tier}
                    class:negative={afterIsRed(tier)}
                    >{tier === 2 ? step.t2_after : step.t3_after} T{tier}</span
                  >
                  {#if stepThen}<SnapshotChange
                      change={tier === 2
                        ? figureChange(step.t2_after, stepThen.t2_after)
                        : figureChange(step.t3_after, stepThen.t3_after)}
                    />{/if}{/each}
              </span>
              {#each shortTiers as { tier, short } (tier)}<span
                  class="site-card-short"
                  data-short-tier={tier}>{needsMorePoints(short, tier)}</span
                >{/each}
            </dd>
          </div>
          {#if step.counted_port_number !== null}
            <div>
              <dt><Term of="port-price" /></dt>
              <dd>{ordinal(step.counted_port_number)}</dd>
            </div>
          {/if}
        </dl>
        {#if resultThen || !restatesStatus(site.status, step.result)}<p
            class="site-card-result"
            data-result={step.result}
          >
            <PlanIcon kind={step.result} />
            {resultLabel[step.result]}
            {#if resultThen}<span class="site-card-was" data-plan-site-was
                >(was {resultThen})</span
              >{/if}
          </p>{/if}
        {#if otherReasons.length}
          <ul class="site-card-reasons">
            {#each otherReasons as reason (reason)}<li>
                {stepReasonLabel(step, reason)}
              </li>{/each}
          </ul>
        {/if}
      </div>
    {/if}
    <button
      type="button"
      class="site-card-why"
      disabled={!step}
      onclick={() => onwhy(site.site_id)}>Why?</button
    >
  </section>

  {#if addsSomething}
    <section
      class="site-card-part"
      aria-labelledby={`${id}-adds`}
      data-plan-site-adds
    >
      <h3 id={`${id}-adds`}>What it adds</h3>
      {#if site.status === 'demolished'}
        <p class="plan-muted">Adds nothing now: demolished.</p>
      {:else}
        {#if pad}<p data-plan-site-pad>
            <Term of="pads" label="Largest pad" />: {pad.words}
          </p>{/if}
        {#if people}<p data-plan-site-people>
            <Term of="people-when-full" help={people.help} />: about
            {people.range}{people.share
              ? `, ${people.share} of the system's`
              : ''}
          </p>{/if}
        {#if figures}
          {#if statRows.length}
            <div class="site-card-stats">
              {#each statRows as stat (stat.key)}
                <div data-plan-site-stat={stat.key}>
                  <Gauge
                    kind="balance"
                    value={figures[stat.key]}
                    max={figureScale}
                    text={stat.value}
                    label={stat.name}
                  />
                </div>
              {/each}
            </div>
          {:else}
            <p class="plan-muted">Changes none of the system's stats.</p>
          {/if}
        {/if}
        {#if blocked}<p class="plan-muted" class:stale data-plan-site-blocked>
            Its figures still count in “Whole plan built” while this step is
            blocked, as its economy does. Its construction points do not.
          </p>{/if}
        {#if unlocks.length}
          <p class="site-card-label" id={`${id}-unlocks`}>Unlocks</p>
          <ul class="site-card-unlocks" aria-labelledby={`${id}-unlocks`}>
            {#each unlocks as unlock, at (at)}<li>
                <span class="site-card-unlock-kind">{unlock.kind}:</span>
                {unlock.text}
              </li>{/each}
          </ul>
        {/if}
        {#each requirements as requirement, at (at)}<p
            class="site-card-requirement"
            class:stale
            data-requirement={requirement.state}
          >
            <span class="site-card-mark" aria-hidden="true"
              >{requirement.state === 'met' ? '✓' : '⚠'}</span
            >
            {requirement.text}
          </p>{/each}
      {/if}
    </section>
  {/if}

  {#if goods && portGoods && bodies.economy_facts_generation_id != null}
    <section class="site-card-part" aria-labelledby={`${id}-sells`}>
      <h3 id={`${id}-sells`}>What it sells · {viewLabel}</h3>
      {#if kindUnknown}
        <p class="plan-muted">
          Not known: Plan has no record of what kind of body this is, and so of
          the economies a port here starts with.
        </p>
      {:else}
        <div class:stale>
          <PortSells
            port={portGoods}
            table={goods}
            place={site.slot_kind}
            economies={portEconomy?.economies ?? []}
            {facilities}
          />
        </div>
        <!-- What is added is only planned, so it is a question about the whole
             plan. -->
        {#if want && view === 'after_plan'}
          <PortWant
            siteId={site.site_id}
            port={portGoods}
            ports={evaluation?.goods?.after_plan ?? []}
            table={goods}
            {facilities}
            {want}
            portName={siteLabel}
            bodyName={(ref) => bodyWords(ref, locations, systemName) ?? ref}
            atStar={location?.kind === 'belt'}
          />
        {/if}
      {/if}
    </section>
  {/if}

  {#if facility?.is_port}
    <section class="site-card-part" aria-labelledby={`${id}-economy`}>
      <h3 id={`${id}-economy`}>Economy · {viewLabel}</h3>
      {#if bodies.economy_facts_generation_id == null}
        <p class="plan-muted">
          This system's economy data is not available yet.
        </p>
      {:else if !evaluation}
        <p class="plan-muted">Worked out once Plan has checked the plan.</p>
      {:else if !portEconomy}
        <p class="plan-muted">
          {view === 'now' && site.status !== 'complete'
            ? 'No economy now: it is not finished yet.'
            : 'No economy is worked out for this port.'}
        </p>
      {:else}
        <div class:stale>
          <EconomyBar
            siteId={site.site_id}
            {view}
            now={nowEconomies}
            after={afterEconomies}
            scale={Math.max(
              1,
              economyTotal(nowEconomies),
              economyTotal(afterEconomies),
            )}
            {siteNames}
            onwhy={oneconomywhy}
            then={sameView
              ? (portThen(sameView, site.site_id)?.economies ?? [])
              : null}
            explain
          />
          <h4 id={`${id}-links`}><Term of="market-links" /></h4>
          {#if linkRows.length}
            <table
              class="site-card-links"
              aria-labelledby={`${id}-links`}
              data-plan-market-links
            >
              <thead>
                <tr>
                  <th scope="col">Economy</th>
                  <th scope="col"><Term of="strong-link" label="Strong" /></th>
                  <th scope="col"><Term of="weak-link" label="Weak" /></th>
                </tr>
              </thead>
              <tbody>
                {#each linkRows as row (row.economy)}
                  <tr>
                    <th scope="row"
                      ><span
                        class="site-card-swatch"
                        style:background={economyColour(row.economy)}
                        aria-hidden="true"
                      ></span>{economyWords(row.economy)}</th
                    >
                    <td
                      >{row.strong}
                      <SnapshotChange change={row.strong_change} /></td
                    >
                    <td
                      >{row.weak}
                      <SnapshotChange change={row.weak_change} /></td
                    >
                  </tr>
                {/each}
              </tbody>
            </table>
          {:else}
            <p class="plan-muted">No market links reach this port.</p>
          {/if}
          {#if links.strongFrom.length}
            <p class="site-card-label" id={`${id}-from`}>Strong links from:</p>
            <ul class="site-card-sites" aria-labelledby={`${id}-from`}>
              {#each links.strongFrom as source (source)}<li>
                  <button type="button" onclick={() => onselectsite(source)}
                    >{siteLabel(source)}</button
                  >
                </li>{/each}
            </ul>
          {/if}
        </div>
      {/if}
    </section>
  {/if}

  {#if evaluation && bodies.economy_facts_generation_id != null && (!facility?.is_port || feeds.strong.length > 0)}
    <section class="site-card-part" aria-labelledby={`${id}-feeds`}>
      <h3 id={`${id}-feeds`}>
        {facility?.is_port ? 'What it gives' : `Market links · ${viewLabel}`}
      </h3>
      <div class:stale>
        {#if feeds.strong.length}
          <p class="site-card-label" id={`${id}-feeds-list`}>
            Sends a strong link to:
          </p>
          <ul class="site-card-sites" aria-labelledby={`${id}-feeds-list`}>
            {#each feeds.strong as feed (feed.portId)}<li>
                <button type="button" onclick={() => onselectsite(feed.portId)}
                  >{siteLabel(feed.portId)}</button
                >
                <span class="plan-muted"
                  >{feed.economies.map(economyWords).join(', ')}</span
                >
              </li>{/each}
          </ul>
        {/if}
        {#if feeds.weakOnly}
          <p data-plan-site-weak>
            {feeds.strong.length
              ? 'And a weak link to'
              : 'Sends a weak link to'}
            {feeds.weakOnly}
            {feeds.strong.length ? 'other ' : ''}{feeds.weakOnly === 1
              ? 'port'
              : 'ports'}.
          </p>
        {/if}
        {#if !feeds.strong.length && !feeds.weakOnly}
          <p class="plan-muted">{feedsNothing()}</p>
        {/if}
      </div>
    </section>
  {/if}

  {#if !locks}
    <div class="site-card-foot">
      <button type="button" class="site-card-remove" onclick={remove}
        >{PLAN_WORDS.removeBuild}</button
      >
    </div>
  {/if}
</section>

<style>
  .site-card {
    display: grid;
    gap: 0.6rem;
    font-size: 0.85rem;
  }
  .site-card-hero {
    display: flex;
    align-items: center;
    gap: 1.1rem;
    padding: 0.35rem 0.6rem 0.35rem 0.9rem;
  }
  .site-card-hero p {
    margin: 0;
  }
  .site-card-hero .site-card-marks {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.5rem;
    margin-bottom: 0.35rem;
  }
  .site-card-economy {
    color: var(--economy-colour);
    font-size: 0.9rem;
  }
  /* The step and the Primary Port mark beside Close, the name under them. */
  .site-card-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.3rem 0.5rem;
  }
  .site-card-step {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.5rem;
    margin: 0;
    color: var(--text-muted);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
  }
  .site-card-title {
    grid-column: 1 / -1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .site-card-title:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .site-card-primary {
    color: var(--accent);
    white-space: nowrap;
  }
  .site-card-fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem 0.6rem;
  }
  /* The body and the status share a line; everything else has its own. */
  .site-card-fields > :global(*) {
    grid-column: 1 / -1;
  }
  .site-card-fields > .half {
    grid-column: auto;
  }
  .site-card-fields p {
    margin: 0;
  }
  .site-card-field {
    display: grid;
    gap: 0.2rem;
    min-width: 0;
  }
  .site-card-label {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 650;
  }
  .site-card-field select {
    width: 100%;
  }
  /* A locked field must not look like one that can be changed. */
  .site-card-field select:disabled {
    border-style: dashed;
    color: var(--text-muted);
    cursor: not-allowed;
  }
  .site-card-name {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem;
    width: 100%;
    text-align: left;
    font-weight: 650;
  }
  .site-card-pencil {
    flex-shrink: 0;
    color: var(--neon-hi);
  }
  .site-card-name-edit {
    display: flex;
    gap: 0.25rem;
    min-width: 0;
  }
  .site-card-name-edit input {
    flex: 1 1 auto;
    min-width: 0;
  }
  .site-card-name-edit button {
    flex: 0 0 auto;
    min-width: 2.25rem;
  }
  .site-card-part {
    display: grid;
    gap: 0.35rem;
    padding-top: 0.5rem;
    border-top: 1px solid var(--line);
  }
  .site-card-part h3 {
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 700;
  }
  .site-card-part h3,
  .site-card-part h4,
  .site-card-part p {
    margin: 0;
  }
  .site-card-part h4 {
    margin-top: 0.4rem;
    font-size: 0.85rem;
  }
  .site-card-points {
    display: grid;
    gap: 0.2rem;
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .site-card-points > div {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.3rem 0;
    border-bottom: 1px solid var(--line);
  }
  .site-card-points dt {
    color: var(--text-muted);
  }
  .site-card-points dd {
    margin: 0;
    font-weight: 600;
    text-align: right;
  }
  /* Red (.negative) only on the tier this step is short of, and how many
     it needs right under that figure. */
  .site-card-short {
    display: block;
    color: var(--danger);
    font-weight: 650;
  }
  .site-card-later {
    color: var(--text-muted);
    font-style: italic;
  }
  .site-card-result {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    margin-top: 0.35rem;
    font-weight: 650;
  }
  .site-card-result[data-result='BLOCKED'] {
    color: var(--accent);
  }
  .site-card-was {
    color: var(--text-muted);
    font-weight: 400;
  }
  .site-card-reasons {
    margin: 0.2rem 0 0;
    padding-left: 1.1rem;
  }
  .site-card-why {
    justify-self: start;
  }
  /* What it adds: a gauge for each stat it changes, on one scale. */
  .site-card-stats {
    --gauge-size: 5.2rem;
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 0.4rem;
  }
  .site-card-unlocks {
    display: grid;
    gap: 0.2rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .site-card-unlock-kind {
    color: var(--text-muted);
  }
  .site-card-requirement:not([data-requirement='met']) {
    color: var(--warn);
  }
  .site-card-requirement[data-requirement='met'] .site-card-mark {
    color: var(--ok);
  }
  .site-card-links {
    width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  .site-card-links th,
  .site-card-links td {
    padding: 0.2rem 0.35rem;
    border-bottom: 1px solid var(--line);
    text-align: right;
  }
  .site-card-links thead th {
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 650;
  }
  .site-card-links th:first-child {
    text-align: left;
  }
  .site-card-links tbody th {
    font-weight: 400;
  }
  .site-card-swatch {
    display: inline-block;
    width: 0.65rem;
    height: 0.65rem;
    margin-right: 0.35rem;
    border-radius: 0.15rem;
  }
  .site-card-sites {
    display: grid;
    gap: 0.25rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .site-card-sites li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.2rem 0.5rem;
  }
  .site-card-sites button {
    padding: 0.2rem 0.5rem;
    text-align: left;
  }
  .site-card-real {
    display: grid;
    gap: 0.1rem;
  }
  .site-card-next {
    display: grid;
    gap: 0.5rem;
  }
  .site-card-next p {
    margin: 0;
  }
  .site-card-keys {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .site-card-foot {
    display: flex;
    justify-content: flex-end;
    padding-top: 0.5rem;
    border-top: 1px solid var(--line);
  }
  .site-card-docked {
    border-color: var(--accent);
    color: var(--accent);
  }
  .site-card-remove {
    color: var(--danger);
  }
</style>
