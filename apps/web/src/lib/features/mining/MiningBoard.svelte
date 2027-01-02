<script lang="ts">
  // The Mining page: where a full hold pays the most merits. One answer first, then
  // the next best by what is different, and the power's own systems weighed against a
  // free one. What it pays is worked out in sum.ts, which goes first in order.ts.
  //
  // It starts from where the commander was last seen who plays. The site knows
  // neither the power, nor the hold, nor the pad: they are asked once for each
  // commander and kept in this browser. A change in the boxes looks again at once;
  // flying on does not, or the list would change under them: a line says so then.
  import { createQuery } from '@tanstack/svelte-query';
  import { onDestroy, tick, untrack } from 'svelte';
  import {
    getMiningPlaces,
    getMyMiningRates,
    type AutocompleteSystem,
    type MiningPad,
    type MiningPlaces,
    type MiningWay,
  } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { isTyping, whileOpen } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import SignInKey from '$lib/components/SignInKey.svelte';
  import SiteAway from '$lib/components/SiteAway.svelte';
  import Field from '$lib/components/kit/Field.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import Select from '$lib/components/kit/Select.svelte';
  import Switch from '$lib/components/kit/Switch.svelte';
  import { parseId64 } from '$lib/domain/id64';
  import FoundList from '$lib/features/explore/FoundList.svelte';
  import SearchStage from '$lib/features/explore/SearchStage.svelte';
  import ReferenceSystemCombobox from '$lib/features/home/ReferenceSystemCombobox.svelte';
  import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import PlaceNotKnown from '$lib/features/last-seen/PlaceNotKnown.svelte';
  import WhosePlace from '$lib/features/last-seen/WhosePlace.svelte';
  import { createMiningChoices } from '$lib/persistence/stores';
  import type { MiningGoal, MiningShip } from '$lib/persistence/storage';
  import { counted, figure } from '$lib/words/figures';
  import { thisMinute } from '$lib/words/this-minute';
  import BestMine from './BestMine.svelte';
  import HomeOrFree from './HomeOrFree.svelte';
  import { lastLook, rememberLook, type Asked } from './last-look';
  import NextMine from './NextMine.svelte';
  import { helpOrder, weakeningPays } from './help';
  import {
    firstLabel,
    GOALS,
    helpLines,
    helpRanOut,
    helpTile,
    kindWords,
    lower,
    LOOKING,
    NO_FIGURE,
    NOTHING,
  } from './help-words';
  import { ownRates } from './my-rates';
  import {
    difference,
    everyTrip,
    jumpsTo,
    listed,
    theFew,
    type Trip,
  } from './order';
  import { LASER_TONS_AN_HOUR, POWERS } from './rates';
  import { weekBegan } from './sum';
  import TwoOfYou from './TwoOfYou.svelte';
  import {
    leftOut,
    meritWords,
    ranOut,
    WAYS,
    whyNoPlaces,
    whyNothing,
  } from './words';

  /** So many of the next best before "Show them". */
  const FIRST_FEW = 3;
  const HOLD_MAX = 2_000;
  const RANGE_MAX = 500;
  const RATE_MAX = 1_000;
  const NEW_SHIP: MiningShip = {
    power: '',
    hold: '',
    pad: 'L',
    range: '',
    rate: '',
  };

  const where = createLastSeen();
  const account = $derived($auth.user?.account_id);
  // The sign-in is asked first: whose choices these are is known by then.
  const choices = createMiningChoices(() => untrack(() => account));
  $effect(() => {
    if (account) choices.hydrate();
  });

  /** Whose ship it is. */
  const fid = $derived(where.whose ?? '');
  const ship = $derived({
    ...NEW_SHIP,
    // Kept before there was more than one of them, when none was named.
    ...($choices.value.ships[fid] ?? $choices.value.ships['']),
  });
  const whose = $derived(where.named(where.whose));
  const here = $derived(where.chosen);
  const isHere = $derived(here?.system.id64 ?? null);
  const twoOfThem = $derived(where.each.length + where.without.length > 1);

  const keep = (change: Partial<MiningShip>): void => {
    const now = $choices.value;
    choices.set({
      ...now,
      ships: { ...now.ships, [fid]: { ...ship, ...change } },
    });
  };

  /** A number that was typed, or null where it is none that can be. */
  const typed = (text: string, most: number): number | null => {
    const number = Number(text.trim().replace(',', '.'));
    return text.trim() && number > 0 && number <= most ? number : null;
  };
  const wholeTons = (text: string): number | null => {
    const tons = typed(text, HOLD_MAX);
    return tons !== null && Number.isInteger(tons) ? tons : null;
  };
  const longest = $derived(here?.longest_jump?.ly ?? null);

  // The boxes as they are filled in.
  let start = $state.raw<AutocompleteSystem | null>(null);
  /** The system that the page has put there itself. */
  let filled = $state<string | null>(null);
  const typedStart = $derived((start?.id64 ?? null) !== filled);
  let hold = $state('');
  let range = $state('');
  let rate = $state('');
  let problems = $state<{ start?: string; hold?: string; range?: string }>({});
  /** They want to say another power than the one that is kept. */
  let choosing = $state(false);
  let folded = $state(true);

  let asked = $state.raw<Asked | null>(null);
  let picked = $state<string | null>(null);
  let not = $state.raw<ReadonlySet<string>>(new Set());
  let showOut = $state(false);
  let showAll = $state(false);
  /** Ready once it is known what was asked before, and where they are. */
  let ready = $state(false);

  $effect(() => {
    if ($auth.loading || $auth.authenticated) return;
    asked = null;
    ready = false;
    rememberLook(null);
  });
  /** The commander whose ship is in the boxes; undefined before there is one. */
  let boxesOf: string | undefined;
  // The boxes are of the commander the page goes by. A newer place of theirs comes
  // into them only while nothing has been looked for, and what is being typed stays.
  $effect(() => {
    if (!where.settled || !account) return;
    const [one, seen] = [fid, here];
    untrack(() => {
      const before = ready ? null : lastLook(account);
      ready = true;
      if (before && (before.asked.fid ?? '') === one) {
        ({ asked, start, filled, picked, not } = before);
        boxesOf = one;
        fill();
        return;
      }
      const another = boxesOf !== one;
      if (another) {
        boxesOf = one;
        asked = null;
        picked = null;
        fill();
      }
      if (asked) return;
      if (seen && !typedStart) startFrom(seen.system);
      if (!range && longest) range = String(longest);
      // Half a number is none yet: it is looked for once they have gone on.
      if (!isTyping()) look(false);
    });
  });
  onDestroy(() =>
    rememberLook(
      account && asked ? { account, asked, start, filled, picked, not } : null,
    ),
  );

  function fill(): void {
    hold = ship.hold;
    rate = ship.rate;
    range = ship.range || (longest ? String(longest) : '');
    problems = {};
  }
  function startFrom(system: { id64: string; name: string }): void {
    start = { id64: parseId64(system.id64), name: system.name };
    filled = system.id64;
  }

  /** What the site is asked for: another power's systems, or the power's own and the
   * free ones. */
  const wanted = $derived(
    $choices.value.goal === 'weaken' ? ('weaken' as const) : ('ours' as const),
  );
  /** What is asked is what they have chosen. Where the two part (a box is empty, or
   * they chose another in another tab) no answer is shown: another power's system would
   * be called ours, and a list of cores would stand under "Laser". */
  const fits = $derived(
    asked !== null &&
      asked.goal === wanted &&
      asked.power === ship.power &&
      asked.how === $choices.value.how &&
      asked.reach === $choices.value.within,
  );
  $effect(() => {
    if (!asked || fits) return;
    untrack(() => {
      picked = null;
      // What they were told is wrong in the boxes still is.
      const told = problems;
      if (look(false)) return;
      asked = null;
      problems = told;
    });
  });

  /** Asks by what is in the boxes now. `say`: what is missing is said, once they
   * have pressed or typed something. */
  function look(say = true): boolean {
    const tons = wholeTons(hold);
    const ly = typed(range, RANGE_MAX);
    const wrong = {
      ...(start ? {} : { start: 'Choose a system from the list.' }),
      ...(tons === null
        ? { hold: `Type whole tons, from 1 to ${figure(HOLD_MAX)}.` }
        : {}),
      ...(ly === null ? { range: `Type a number up to ${RANGE_MAX}.` } : {}),
    };
    problems = say ? wrong : {};
    if (!start || tons === null || ly === null) {
      if (ship.power) folded = false;
      return false;
    }
    if (!ship.power) return false;
    asked = {
      power: ship.power,
      near: start.id64,
      from: start.name,
      reach: $choices.value.within,
      pad: ship.pad,
      hold: tons,
      how: $choices.value.how,
      goal: wanted,
      fid: fid || null,
      rangeLy: ly,
      rate: typed(rate, RATE_MAX),
    };
    return true;
  }
  /** Something in the boxes is another: kept, and looked for. */
  function changed(): void {
    keep({
      hold: hold.trim(),
      rate: rate.trim(),
      // What the journals say goes along with them: it is not kept as typed.
      range: range.trim() === String(longest) ? '' : range.trim(),
    });
    picked = null;
    showAll = false;
    look();
  }
  const within = (ly: 50 | 100): void => {
    choices.set({ ...$choices.value, within: ly });
    changed();
  };
  const mineBy = (how: MiningWay): void => {
    choices.set({ ...$choices.value, how });
    changed();
  };
  const workFor = (goal: MiningGoal): void => {
    choices.set({ ...$choices.value, goal });
    changed();
  };
  function pledgeTo(power: string): void {
    const tons = wholeTons(hold);
    if (tons === null) {
      problems = {
        hold: `Type whole tons first, from 1 to ${figure(HOLD_MAX)}.`,
      };
      document.getElementById('mining-first-hold')?.focus();
      return;
    }
    keep({ power, hold: hold.trim() });
    choosing = false;
    picked = null;
    look(false);
  }

  const NOTHING_ASKED = {
    power: '',
    near: '',
    reach: 50,
    pad: 'L',
    hold: 0,
    how: 'laser',
    goal: 'ours',
  } as const;
  const places = createQuery(() => ({
    queryKey: queryKeys.mining(account ?? '', asked ?? NOTHING_ASKED),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getMiningPlaces(questionOf(asked!), signal),
    enabled: asked !== null && $auth.authenticated,
    // Prices are asked for again by a press, and not under their eyes.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: 0,
  }));
  const questionOf = ({ power, near, reach, pad, hold, how, goal }: Asked) => ({
    power,
    near,
    reach,
    pad,
    hold,
    how,
    goal,
  });
  /** What their own sales gave: the page waits for it, as it can change what goes first.
   * Where the site cannot say, it goes by its own figures. */
  const myRates = createQuery(() => ({
    queryKey: queryKeys.myMiningRates(account ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) => getMyMiningRates(signal),
    enabled: $auth.authenticated && account !== undefined,
    ...whileOpen({ mined: 0 }),
    retry: 0,
  }));
  const answer = $derived(fits && !myRates.isPending ? places.data : undefined);
  /** What goes first stays as it was when the answer came; how long ago a thing was
   * seen goes on, as the page is left open beside the game. */
  const now = $derived(places.dataUpdatedAt || Date.now());
  const clock = $derived(Math.max(now, thisMinute().valueOf()));
  /** The powers' week has turned since: what was known of them is from the last one,
   * and everything that hangs on it is worked out again, once. */
  const asOf = $derived(Math.max(now, weekBegan(clock)));
  const goal = $derived($choices.value.goal);
  /** What they do for their power; null where it is merits for themselves. */
  const helps = $derived(goal === 'me' ? null : goal);
  const tripsIn = (found: MiningPlaces, by: Asked, at: number): Trip[] => {
    const own = ownRates(myRates.data, by.power, by.fid);
    const each = everyTrip(found, by.hold, by.how, at, own);
    return helps ? helpOrder(each, helps, at) : each;
  };
  const trips = $derived(answer && asked ? tripsIn(answer, asked, asOf) : []);
  const shown = $derived(listed(trips, { picked, not, all: showOut }));
  const few = $derived(
    showAll || !shown.first
      ? shown.next
      : theFew(shown.next, shown.first, FIRST_FEW),
  );
  const empty = $derived(
    answer?.ready === true && answer.filled_at !== null && !shown.first,
  );

  // Nothing near: the nearest further out that does pay is looked up by itself.
  const wider = $derived(
    empty && asked?.reach === 50 && not.size === 0
      ? { ...asked, reach: 100 as const }
      : null,
  );
  const further = createQuery(() => ({
    queryKey: queryKeys.mining(account ?? '', wider ?? NOTHING_ASKED),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getMiningPlaces(questionOf(wider!), signal),
    enabled: wider !== null,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: 0,
  }));
  const nearestThatPays = $derived.by((): Trip | null => {
    if (!wider || !further.data) return null;
    return (
      tripsIn(further.data, wider, further.dataUpdatedAt)
        .filter(({ out }) => out === null)
        .toSorted((one, other) => one.mine.distance_ly - other.mine.distance_ly)
        .at(0) ?? null
    );
  });
  const trouble = $derived(places.error ? whyNoPlaces(places.error) : null);

  const label = $derived.by((): string => {
    const { first } = shown;
    if (!first) return '';
    if (picked === first.id) return 'The one you chose';
    if (helps) return firstLabel(first, helps, asOf);
    return first.free
      ? `Best for you now: mine here, sell in ${first.free.system.name}`
      : 'Best for you now';
  });
  /** What makes one of the next ones another choice. */
  function labelOf(trip: Trip, first: Trip): string {
    const other = difference(trip, first, shown.next, isNow);
    if (!helps) return other;
    const kind = kindWords(trip, helps, asOf);
    return other.startsWith('Nearest')
      ? `${other.split(':')[0]}: ${lower(kind)}`
      : kind;
  }
  const isNow = $derived(asked ? isHere : null);
  const moved = $derived(
    asked && here && !typedStart && isHere !== asked.near ? here : null,
  );

  /** What was pressed goes from the page by it: the keyboard goes on from there. */
  async function goOnAt(what: string): Promise<void> {
    await tick();
    document.querySelector<HTMLElement>(what)?.focus({ preventScroll: true });
  }
  async function first(trip: Trip): Promise<void> {
    picked = trip.id;
    const card = '[data-testid="best-mine"]';
    await goOnAt(card);
    // It is above what was pressed.
    document.querySelector(card)?.scrollIntoView?.({ block: 'start' });
  }
  const notThis = (trip: Trip): void => {
    not = new Set([...not, trip.id]);
    if (picked === trip.id) picked = null;
  };
</script>

{#snippet lookAgain()}
  <Key type="submit" disabled={places.isFetching}
    >{places.isFetching ? 'Looking…' : 'Look again'}</Key
  >
{/snippet}
{#snippet otherWay()}
  {#if asked?.how !== 'core'}<Key onclick={() => mineBy('core')}
      >Core instead</Key
    >{:else}<Key onclick={() => mineBy('laser')}>Lasers instead</Key>{/if}
{/snippet}

{#if $auth.loading}
  <p role="status">Loading your account…</p>
{:else if !$auth.authenticated && $auth.error}
  <SiteAway />
{:else if !$auth.authenticated}
  <Nothing
    title="Sign in to find a place to mine"
    data-testid="mining-signed-out"
  >
    Mining for merits is for members.
    {#snippet keys()}<SignInKey />{/snippet}
  </Nothing>
{:else if !ready}
  <p role="status">Looking for where you were last seen…</p>
{:else if !ship.power || choosing}
  <Panel
    title={whose
      ? `Which power is ${whose} pledged to?`
      : 'Which power are you pledged to?'}
    data-testid="mining-first"
  >
    <p class="ask">
      Merits come only from your own power's work. This is asked once: it is
      kept in this browser, and you can change it.
    </p>
    <div class="first-hold">
      <Field label="Your mining ship's hold, t">
        <input
          id="mining-first-hold"
          inputmode="numeric"
          autocomplete="off"
          bind:value={hold}
          aria-invalid={problems.hold !== undefined || undefined}
          aria-describedby="mining-first-hold-note"
        />
      </Field>
      <p id="mining-first-hold-note" class="note" class:wrong={problems.hold}>
        {problems.hold ??
          'The site knows the hold of your hauling ship only. Type it first, then press your power.'}
      </p>
    </div>
    <div class="powers" role="group" aria-label="Powers">
      {#each POWERS as one (one)}<Key
          onclick={() => pledgeTo(one)}
          aria-pressed={one === ship.power}>{one}</Key
        >{/each}
    </div>
    <p class="ask small">
      Not pledged? Then mining pays credits and no merits.
    </p>
    {#if choosing}<Key onclick={() => (choosing = false)}>Leave it as it is</Key
      >{/if}
  </Panel>
{:else}
  {#snippet search()}
    <Panel title="You and your ship">
      <form
        class="form"
        novalidate
        onsubmit={(event) => {
          event.preventDefault();
          const before = asked;
          changed();
          // Nothing in the boxes is another: then it is the prices they want anew.
          if (asked && JSON.stringify(asked) === JSON.stringify(before))
            void places.refetch();
        }}
      >
        <div>
          <ReferenceSystemCombobox
            bind:selected={
              () => start,
              (to) => {
                start = to;
                if (to && to.id64 !== asked?.near) changed();
              }
            }
            inputId="mining-start"
            label="Where you are"
            invalid={problems.start !== undefined}
            describedBy="mining-start-note"
          />
          <p id="mining-start-note" class="note wrong">
            {problems.start ?? ''}
          </p>
          <PlaceNotKnown {where} />
          <WhosePlace
            {where}
            here={start?.id64 ?? null}
            onpick={() => {
              // Their place is what the page starts from again, whatever was typed.
              if (!where.chosen) filled = start?.id64 ?? null;
              else startFrom(where.chosen.system);
              if (where.chosen?.fid === asked?.fid) changed();
            }}
          />
        </div>
        <div class="pair">
          <Field label="Hold, t" hint={problems.hold}>
            <input
              inputmode="numeric"
              autocomplete="off"
              bind:value={hold}
              onchange={changed}
              aria-invalid={problems.hold !== undefined || undefined}
            />
          </Field>
          <Select
            label="Within"
            bind:value={
              () => String($choices.value.within),
              (ly) => within(ly === '100' ? 100 : 50)
            }
            options={[
              { value: '50', text: '50 ly' },
              { value: '100', text: '100 ly' },
            ]}
          />
        </div>
        <div class="pair">
          <Field label="Jump range, ly" hint={problems.range}>
            <input
              inputmode="decimal"
              autocomplete="off"
              bind:value={range}
              onchange={changed}
              aria-invalid={problems.range !== undefined || undefined}
            />
          </Field>
          <Select
            label="Smallest pad"
            bind:value={
              () => ship.pad,
              (pad) => {
                keep({ pad: pad as MiningPad });
                changed();
              }
            }
            options={[
              { value: 'S', text: 'Small' },
              { value: 'M', text: 'Medium' },
              { value: 'L', text: 'Large' },
            ]}
          />
        </div>
        <div class="how">
          <span aria-hidden="true">How you mine</span>
          <Switch
            label="How you mine"
            value={$choices.value.how}
            options={(['laser', 'core', 'all'] as const).map((value) => ({
              value,
              text: WAYS[value],
            }))}
            onchange={mineBy}
          />
        </div>
        <Field label="Tons you fill in an hour">
          <input
            inputmode="decimal"
            autocomplete="off"
            placeholder={`${LASER_TONS_AN_HOUR} with lasers, a guess`}
            bind:value={rate}
            onchange={changed}
          />
        </Field>
        <p class="power">
          Pledged to <b>{ship.power}</b>
          <button
            type="button"
            class="text-link"
            aria-label="Change the power"
            onclick={() => (choosing = true)}>Change</button
          >
        </p>
        {@render lookAgain()}
      </form>
    </Panel>
    {#if twoOfThem}<div class="wide-only">
        <TwoOfYou trip={shown.first} />
      </div>{/if}
  {/snippet}
  <SearchStage
    {search}
    asked={asked
      ? `${WAYS[asked.how]}, ${figure(asked.hold)} t, within ${asked.reach} ly of ${asked.from}`
      : null}
    bind:folded
  >
    <div class="goal">
      <Switch
        label="What for"
        value={helps ? 'power' : 'me'}
        options={[
          { value: 'me', text: 'Merits for me' },
          { value: 'power', text: 'Help my power' },
        ]}
        onchange={(who) => workFor(who === 'me' ? 'me' : 'hold')}
      />
      {#if helps}<div class="sub">
          <Switch
            label="How to help"
            value={helps}
            options={(['hold', 'take', 'weaken'] as const).map((value) => ({
              value,
              text: GOALS[value],
            }))}
            onchange={workFor}
          />
        </div>{/if}
    </div>
    {#if moved}
      <p class="moved" data-testid="mining-moved">
        <span role="status"
          >{moved.commander ? `${moved.commander} is` : 'You are'} in
          <strong>{moved.system.name}</strong> by now.</span
        >
        <Key
          onclick={() => {
            startFrom(moved.system);
            changed();
          }}>Look from there</Key
        >
      </p>
    {/if}
    {#if !asked}
      <Nothing title="Where next?" data-testid="mining-before">
        Say where you are, your hold and your jump range, and ED-Finder says
        where to mine and where to sell it.
      </Nothing>
    {:else if trouble}
      <Nothing
        trouble={trouble.wrong}
        title={trouble.title}
        data-testid="mining-problem"
      >
        {trouble.say}
        {#snippet keys()}<Key onclick={() => void places.refetch()}
            >Look again</Key
          >{/snippet}
      </Nothing>
    {:else if !answer}
      <Panel
        ><p role="status" data-testid="mining-loading">
          Looking at {helps
            ? LOOKING[helps](asked.power)
            : `what ${asked.power} holds`} within {asked.reach} ly…
        </p></Panel
      >
    {:else if !answer.ready || answer.filled_at === null}
      <Nothing
        title="The prices for mined goods are still to come"
        data-testid="mining-no-prices"
      >
        {answer.ready
          ? 'The site gathers every night what each station pays for them, and the first night is still to come. Look again tomorrow morning.'
          : 'The site has no place for them yet. Nothing is wrong, and there is nothing for you to do.'}
      </Nothing>
    {:else if shown.first}
      {#if asOf > now}<p
          class="turned"
          role="status"
          data-testid="mining-turned"
        >
          The powers' week has turned since you looked: what was known of them
          is from last week now.
        </p>{/if}
      <BestMine
        trip={shown.first}
        {label}
        here={isNow}
        rangeLy={asked.rangeLy}
        hold={asked.hold}
        rate={asked.rate}
        power={asked.power}
        commander={asked.fid}
        rankNotKnown={ownRates(myRates.data, asked.power, asked.fid).high ===
          null}
        now={clock}
        help={helps
          ? {
              lines: helpLines(shown.first, helps, asOf),
              noFigure:
                helps === 'weaken' && !weakeningPays(shown.first)
                  ? NO_FIGURE
                  : null,
            }
          : undefined}
        onback={picked === shown.first.id ? () => (picked = null) : undefined}
        onnot={() => notThis(shown.first!)}
      />
      {#if shown.ours && shown.free && (shown.first === shown.ours || shown.first === shown.free)}
        <HomeOrFree
          ours={shown.ours}
          free={shown.free}
          first={shown.first}
          power={asked.power}
          onshow={first}
        />
      {/if}
      {#if few.length}
        <h2 class="then">
          {helps
            ? 'Where else your hold helps'
            : 'Other places, and what is different about each'}
        </h2>
        <FoundList aria-label="Other places">
          {#each few as trip, at (trip.id)}<NextMine
              {trip}
              number={at + 2}
              label={labelOf(trip, shown.first)}
              first={shown.first}
              here={isNow}
              rangeLy={asked.rangeLy}
              now={clock}
              help={helps ? helpTile(trip, helps, asOf) : undefined}
              onfirst={() => first(trip)}
              onnot={() => {
                notThis(trip);
                void goOnAt('[data-put-back]');
              }}
            />{/each}
        </FoundList>
      {/if}
      {@render foot()}
    {:else}
      <Nothing
        title={whyNothing(
          shown,
          asked.how,
          asked.reach,
          helps ? NOTHING[helps] : undefined,
        )}
        data-testid="mining-nothing"
      >
        {#if shown.hidden.length && !shown.out.length}
          {helps
            ? 'There is nothing else here.'
            : 'Nothing else here pays merits.'}
        {:else}{#each helps ? helpRanOut(answer, trips, helps, asked.hold, asked.how) : ranOut(answer, trips, asked.hold, asked.how) as [count, of] (of)}<span
              class="count"><b>{figure(count)}</b> <span>{of}</span></span
            >{/each}{#if shown.out.length}<span class="left"
              >{leftOut(shown.out)}</span
            >{/if}{/if}
        {#snippet keys()}
          {#if asked?.reach === 50}<Key kind="main" onclick={() => within(100)}
              >Look within 100 ly</Key
            >{/if}
          {#if shown.out.length}<Key onclick={() => (showOut = true)}
              >{shown.out.length === 1
                ? 'Show that one all the same'
                : `Show those ${figure(shown.out.length)} all the same`}</Key
            >{/if}
          {@render otherWay()}
        {/snippet}
        {#snippet also()}
          {#if nearestThatPays}{helps
              ? 'The nearest further out:'
              : 'The nearest that pays:'}
            <b>{nearestThatPays.mine.system.name}</b>, {figure(
              nearestThatPays.mine.distance_ly,
              1,
            )} ly, {counted(
              jumpsTo(nearestThatPays.mine.distance_ly, asked!.rangeLy),
              'jump',
            )}.{#if helps !== 'weaken' || weakeningPays(nearestThatPays)}
              {nearestThatPays.load.holds ? 'About' : 'Up to'}
              {meritWords(nearestThatPays.merits)} merits for a full hold.{/if}{/if}
        {/snippet}
      </Nothing>
      {@render foot()}
    {/if}
    {#if twoOfThem}<div class="narrow-only">
        <TwoOfYou trip={shown.first} />
      </div>{/if}
  </SearchStage>
{/if}

{#snippet foot()}
  <p class="foot" data-testid="mining-foot">
    {#if shown.next.length > FIRST_FEW && !showAll}
      {counted(shown.next.length - FIRST_FEW, 'place')} more.
      <button
        type="button"
        class="text-link"
        onclick={() => {
          showAll = true;
          void goOnAt(
            `[data-testid="next-mine"]:nth-child(${FIRST_FEW + 1}) .acts button`,
          );
        }}>Show them</button
      >
    {/if}
    {#if shown.out.length && shown.first}
      {leftOut(shown.out)}
      <button
        type="button"
        class="text-link"
        onclick={() => {
          showOut = true;
          void goOnAt('[data-leave-out]');
        }}>Show those too</button
      >
    {:else if showOut && trips.some(({ out }) => out !== null)}
      <button
        type="button"
        class="text-link"
        data-leave-out
        onclick={() => (showOut = false)}
        >Leave out again what wants too little or is too far</button
      >
    {/if}
    {#if shown.hidden.length}
      You said no to {counted(shown.hidden.length, 'place')}.
      <button
        type="button"
        class="text-link"
        data-put-back
        onclick={() => (not = new Set())}
        >Put {shown.hidden.length === 1 ? 'it' : 'them'} back</button
      >
    {/if}
    {#if answer?.more}There is more here than the site looks through: the best
      prices of it are shown.{/if}
  </p>
{/snippet}

<style>
  .form,
  .how {
    display: grid;
    gap: 0.7rem;
  }
  .how {
    gap: 0.3rem;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .how :global(.kit-switch-row) {
    display: flex;
  }
  .how :global(button) {
    flex: 1;
    font-size: 0.85rem;
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
    align-items: start;
  }
  .form :global(.kit-field small) {
    color: var(--danger);
    font-size: 0.8rem;
  }
  p {
    margin: 0;
  }
  .note {
    color: var(--text-muted);
    font-size: 0.82rem;
    line-height: 1.45;
  }
  .note:empty {
    display: none;
  }
  .wrong {
    color: var(--danger);
  }
  .power {
    font-size: 0.85rem;
  }
  .text-link {
    min-height: 1.5rem;
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .text-link:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .goal {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem 1rem;
    align-items: center;
    font-size: 1.05rem;
  }
  .sub {
    font-size: 0.9rem;
  }
  .turned {
    padding-inline: 0.35rem;
    color: var(--warn);
    font-size: 0.92rem;
  }
  .moved {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 0.9rem;
    align-items: center;
    padding-inline: 0.35rem;
    font-size: 0.92rem;
  }
  .then {
    margin: 0.3rem 0 0;
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1.2rem;
    font-weight: 700;
  }
  .foot {
    color: var(--text-muted);
    font-size: 0.85rem;
    line-height: 1.7;
  }
  .foot:not(:has(button)) {
    display: none;
  }
  .count {
    display: grid;
    grid-template-columns: 3rem minmax(0, 1fr);
    align-items: baseline;
  }
  .count b {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.15rem;
  }
  .left {
    display: block;
    margin-top: 0.4rem;
  }
  .ask {
    max-width: 44rem;
    font-size: 0.95rem;
    line-height: 1.5;
  }
  .small {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .first-hold {
    display: grid;
    grid-template-columns: 11rem minmax(0, 1fr);
    gap: 0.4rem 0.9rem;
    align-items: end;
    max-width: 44rem;
    margin-top: 0.9rem;
  }
  .powers {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(10.5rem, 1fr));
    gap: 0.6rem;
    margin: 0.9rem 0;
  }
  .powers > :global(.kit-key) {
    min-height: 2.9rem;
    padding: 0 0.4rem;
    font-size: 0.9rem;
  }
  .narrow-only {
    display: none;
  }
  @media (max-width: 56.25rem) {
    .wide-only {
      display: none;
    }
    .narrow-only {
      display: block;
    }
    .goal,
    .goal :global(.kit-switch-row) {
      width: 100%;
    }
    .goal :global(.kit-switch-row) {
      display: flex;
    }
    .goal :global(button) {
      flex: 1 1 auto;
      padding-inline: 0.4em;
    }
    .sub {
      width: 100%;
    }
  }
  @media (max-width: 26rem) {
    .powers {
      grid-template-columns: 1fr 1fr;
    }
    .first-hold {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (max-width: 22rem) {
    .powers {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
