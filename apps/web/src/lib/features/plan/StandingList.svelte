<script lang="ts">
  // The builds that stand in the colony, in the panel: first the ones the
  // member has to say something about, on the ground and in orbit, each with its
  // likely answers first, then the ones the game has said everything about.
  // Several builds on one body are ticked, and the body is said once.
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import type { PlanFacilityV1 } from '$lib/api';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import { dayWords } from '$lib/features/ports/ports';
  import { figure } from '$lib/words/figures';
  import { economyWords } from './economy-presentation';
  import { facilityOptionLabel, stepOnBody } from './facility-names';
  import {
    bodyWords as placeInWords,
    placeName,
    type PlannerLocation,
  } from './locations';
  import type { PlannerModel } from './model';
  import {
    bodiesForAll,
    bodyOf,
    firstPorts,
    goesIn,
    isAsked,
    isOpenShip,
    startOf,
    type Answer,
    type Choice,
    type StandingRow,
  } from './what-stands';

  let {
    rows,
    model,
    facilities,
    locations,
    systemName,
    onraven,
    onbecame,
    onput,
  }: {
    rows: readonly StandingRow[];
    model: PlannerModel;
    facilities: readonly PlanFacilityV1[];
    locations: readonly PlannerLocation[];
    systemName: string;
    /** Brings in the system as it is on Raven Colonial. */
    onraven: () => void;
    /** The member said which port a colonisation ship became, or none. */
    onbecame: (ship: number, port: number | null) => void;
    onput: (answers: Record<string, Answer>, first: string | null) => void;
  } = $props();

  const id = $props.id();
  /** What the member has said, by row. */
  const said = new SvelteMap<string, Partial<Answer>>();
  function answerOf(row: StandingRow): Answer {
    const answer = { ...startOf(row), ...said.get(row.id) };
    // Where the others are all its possible steps, it is a new one.
    return answer.step === undefined &&
      !isOpenShip(row) &&
      stepsOf(row).length === 0
      ? { ...answer, step: null }
      : answer;
  }
  function say(row: StandingRow, more: Partial<Answer>): void {
    said.set(row.id, { ...said.get(row.id), ...more });
  }
  /** Another kind of build: the body stays only if it can stand there. */
  function sayFacility(row: StandingRow, facility: string | null): void {
    const { body } = answerOf(row);
    const at = bodyOf(row.build, facilityById.get(facility ?? ''), locations);
    const fits =
      body === null ||
      at.known === body ||
      at.likely.includes(body) ||
      at.others.includes(body);
    say(row, fits ? { facility } : { facility, body: null });
  }
  /** The select's own word for no port; no port has it for a number. */
  const NONE = 'none';
  /** Another port is another build: what was said of the row goes with it. */
  function sayPort(row: StandingRow, value: string): void {
    if (!row.build.site_id || value === '') return;
    said.delete(row.id);
    onbecame(row.build.site_id, value === NONE ? null : Number(value));
  }
  /** The select's own word for "a new step"; no step has it for an id. */
  const NOT_THERE = 'not there';
  function sayStep(row: StandingRow, value: string): void {
    say(row, { step: value === NOT_THERE ? null : value || undefined });
  }
  /** The steps it may be, without those said to be another build. */
  function stepsOf(row: StandingRow): string[] {
    const others = rows
      .filter((one) => one !== row && !said.get(one.id)?.out)
      .map((one) => said.get(one.id)?.step ?? one.step);
    return row.steps.filter((step) => !others.includes(step));
  }
  const asked = $derived(rows.filter(isAsked));
  const known = $derived(rows.filter((row) => !isAsked(row)));
  const groups = $derived(
    (
      [
        ['ground', 'On the ground', 'surface'],
        ['orbit', 'In orbit', 'orbital'],
        ['unsaid', 'In orbit or on the ground', null],
      ] as const
    )
      .map(([key, title, place]) => ({
        key,
        title,
        rows: asked.filter((row) => (row.build.place ?? null) === place),
      }))
      .filter((group) => group.rows.length > 0),
  );
  /** Whether the body is still to be said, as the row stands. */
  const isOpenBody = (row: StandingRow): boolean =>
    row.body.known === null &&
    !answers[row.id].out &&
    answers[row.id].step === null;
  /** So many bodies are a lot to say one by one: Raven may know them. */
  const MANY = 8;
  const nowhere = $derived(
    asked.filter((row) => row.body.known === null && !row.body.guess).length,
  );
  /** The builds the member is putting on one body together. */
  const marked = new SvelteSet<string>();
  const ticked = $derived(
    rows.filter((row) => marked.has(row.id) && isOpenBody(row)),
  );
  const together = $derived(
    bodiesForAll(
      ticked.map((row) =>
        bodyOf(
          row.build,
          facilityById.get(answers[row.id].facility ?? ''),
          locations,
        ),
      ),
    ),
  );
  let placed = $state('');
  function mark(row: StandingRow, on: boolean): void {
    placed = '';
    if (on) marked.add(row.id);
    else marked.delete(row.id);
  }
  function placeAll(body: string): void {
    if (!body) return;
    placed = `${ticked.length === 1 ? 'One is' : `${ticked.length} are`} on ${placeWords(body)} now.`;
    for (const row of ticked) say(row, { body });
    marked.clear();
  }
  const going = $derived(rows.filter((row) => goesIn(answerOf(row))).length);
  const answers = $derived(
    Object.fromEntries(rows.map((row) => [row.id, answerOf(row)])),
  );
  /** On an empty plan the first step is the system's first port. */
  let first = $state<string | null>(null);
  const oldest = $derived(
    model.sites.length === 0 ? firstPorts(rows, answers, facilities) : null,
  );
  const firstId = $derived(
    oldest?.ports.find((row) => row.id === first)?.id ?? oldest?.ports[0]?.id,
  );
  /** The game says which was first, and the member not yet what it is. */
  const waiting = $derived(
    oldest
      ? rows.find((row) => row.build.first && !goesIn(answers[row.id]))
      : undefined,
  );
  const open = $derived(
    asked.filter((row) => {
      const answer = answerOf(row);
      return !answer.out && !goesIn(answer);
    }).length,
  );
  const unplaced = $derived(
    rows.filter((row) => {
      const answer = answerOf(row);
      return goesIn(answer) && answer.step === null && answer.body === null;
    }).length,
  );

  /** The body was chosen beforehand, and the member has left it so. */
  const guessed = $derived(
    rows.filter((row) => {
      const answer = answerOf(row);
      return (
        goesIn(answer) &&
        answer.step === null &&
        row.body.guess !== undefined &&
        answer.body === row.body.guess
      );
    }).length,
  );

  /** What does not go in as it stands, before the member presses. */
  const left = $derived(
    [
      waiting && !answers[waiting.id].out
        ? `Your first port${waiting.build.name ? `, ${waiting.build.name},` : ''} is left out until you say what it is.`
        : '',
      open === 1
        ? 'One you have not said is left out.'
        : open > 1
          ? `${open} you have not said are left out.`
          : '',
      unplaced === 1
        ? 'One goes in without its body.'
        : unplaced > 1
          ? `${unplaced} go in without their body.`
          : '',
      guessed === 1
        ? 'One goes in on its likely body.'
        : guessed > 1
          ? `${guessed} go in on their likely body.`
          : '',
    ].filter(Boolean),
  );

  const facilityById = $derived(
    new Map(facilities.map((one) => [one.id, one])),
  );
  const nameOf = ({ build }: StandingRow): string =>
    build.name ?? (build.first ? 'Your colonisation ship' : 'Not named yet');
  function facilityWords(which: string): string {
    const facility = facilityById.get(which);
    return facility ? facilityOptionLabel(facility, facilities) : which;
  }
  function bodyWords(ref: string): string {
    const at = locations.find((one) => one.body_ref === ref);
    if (!at) return ref;
    const ls = at.body?.distance_from_arrival_ls;
    const short = placeName(at, systemName);
    return typeof ls === 'number' && ls > 0
      ? `${short}, ${figure(ls, 0)} ls`
      : short;
  }
  const placeWords = (ref: string) =>
    placeInWords(ref, locations, systemName) ?? ref;
  const onBody = (name: string, facility_id: string, ref: string | null) =>
    stepOnBody(
      { name, facility_id },
      facilityById.get(facility_id),
      facilities,
      ref && placeWords(ref),
    );
  /** Why the likely bodies are the likely ones. On the ground the member's
   * own journals have a say in it too. */
  const why = ({ build }: StandingRow) =>
    build.place === 'surface' ? 'Likely' : 'About as far from the star';
  function stepWords(stepId: string): string {
    const at = model.sites.findIndex((one) => one.site_id === stepId);
    const step = model.sites[at];
    return `Step ${at + 1}, ${onBody(step.name, step.facility_id, step.body_ref)}`;
  }
  /** "Finished 3 December, in orbit, 1,240 ls from the star. Refinery." */
  function factsOf({ build }: StandingRow): string {
    const day = dayWords(build.finished_at);
    const parts = [
      build.finished ? `Finished${day ? ` ${day}` : ''}` : 'Being built',
      build.place === 'orbital'
        ? 'in orbit'
        : build.place === 'surface'
          ? 'on the ground'
          : null,
      typeof build.distance_ls === 'number' && !build.body
        ? `${figure(build.distance_ls, 0)} ls from the star`
        : null,
    ].filter(Boolean);
    const economies = build.economies.slice(0, 3).map(economyWords).join(', ');
    return `${parts.join(', ')}.${economies ? ` ${economies}.` : ''}`;
  }
</script>

{#snippet options(choice: Choice, words: (one: string) => string, why: string)}
  {#if choice.likely.length > 0}
    <optgroup label={why}>
      {#each choice.likely as one (one)}<option value={one}>{words(one)}</option
        >{/each}
    </optgroup>
    <optgroup label="All the others">
      {#each choice.others as one (one)}<option value={one}>{words(one)}</option
        >{/each}
    </optgroup>
  {:else}
    {#each choice.others as one (one)}<option value={one}>{words(one)}</option
      >{/each}
  {/if}
{/snippet}

<div class="list" data-testid="plan-standing-list">
  {#if nowhere > MANY}
    <div class="row" data-testid="plan-standing-raven">
      <p>
        The game does not say which body {nowhere} of these are on. If this system
        is on Raven Colonial, import that first: it knows them. Then what is missing
        here is added.
      </p>
      <div><Key onclick={onraven}>Import from Raven</Key></div>
    </div>
  {/if}
  {#if asked.length > 0}
    <h3 id={`${id}-asked`}>
      {asked.length === 1
        ? 'One needs a word from you'
        : `${asked.length} need a word from you`}
    </h3>
    {#if nowhere > 1}
      <p class="facts">Several on one body? Tick them, and say it once.</p>
    {/if}
    {#each groups as group (group.key)}
      {#if groups.length > 1}<h4 id={`${id}-${group.key}`}>
          {group.title} ({group.rows.length})
        </h4>{/if}
      <ul
        aria-labelledby={groups.length > 1
          ? `${id}-${group.key}`
          : `${id}-asked`}
      >
        {#each group.rows as row (row.id)}
          {@const answer = answerOf(row)}
          {@const name = row.ship ? 'Your colonisation ship' : nameOf(row)}
          {@const steps = stepsOf(row)}
          {@const body = bodyOf(
            row.build,
            facilityById.get(answer.facility ?? ''),
            locations,
          )}
          <li
            class="row"
            class:out={answer.out}
            data-standing-row={row.id}
            aria-label={name}
          >
            <div class="head">
              {#if isOpenBody(row)}
                <label class="leave">
                  <input
                    type="checkbox"
                    checked={marked.has(row.id)}
                    onchange={(event) => mark(row, event.currentTarget.checked)}
                    data-standing-tick
                  />
                  <span class="name">{name}</span>
                </label>
              {:else}<p class="name">{name}</p>{/if}
              <label class="leave">
                <input
                  type="checkbox"
                  checked={answer.out}
                  onchange={(event) =>
                    say(row, { out: event.currentTarget.checked })}
                />
                Leave it out for now
              </label>
            </div>
            <p class="facts">{factsOf(row)}</p>
            {#if !answer.out}
              <div class="asks">
                {#if row.ship}
                  <label class="whole">
                    <span>Which port did it become?</span>
                    <select
                      value={row.ship.port === null
                        ? NONE
                        : `${row.ship.port ?? ''}`}
                      onchange={(event) =>
                        sayPort(row, event.currentTarget.value)}
                      data-testid="plan-standing-became"
                    >
                      {#if row.ship.port === undefined}<option value=""
                          >Choose</option
                        >{/if}
                      {#each row.ship.ports as port (port.port_id)}<option
                          value={`${port.port_id}`}
                          >{port.name ?? 'Not named yet'}</option
                        >{/each}
                      <option value={NONE}>None of these</option>
                    </select>
                  </label>
                {/if}
                {#if row.step}
                  <p class="told whole">{stepWords(row.step)}</p>
                {:else if steps.length > 0 && !isOpenShip(row)}
                  <label class="whole">
                    <span>Is it in your plan already?</span>
                    <select
                      value={answer.step === null
                        ? NOT_THERE
                        : (answer.step ?? '')}
                      onchange={(event) =>
                        sayStep(row, event.currentTarget.value)}
                    >
                      <option value="">Choose</option>
                      {#each steps as step (step)}<option value={step}
                          >{stepWords(step)}</option
                        >{/each}
                      <option value={NOT_THERE}>Not in it yet</option>
                    </select>
                  </label>
                {/if}
                {#if answer.step === null}
                  {#if row.facility.known}
                    <p class="told">{facilityWords(row.facility.known)}</p>
                  {:else}
                    <label>
                      <span>What is it?</span>
                      <select
                        value={answer.facility ?? ''}
                        onchange={(event) =>
                          sayFacility(row, event.currentTarget.value || null)}
                      >
                        <option value="">Choose</option>
                        {@render options(row.facility, facilityWords, 'Likely')}
                      </select>
                    </label>
                  {/if}
                  {#if row.body.known}
                    <p class="told">On {placeWords(row.body.known)}</p>
                  {:else}
                    <label>
                      <span
                        >{row.build.place === 'surface'
                          ? 'On which body?'
                          : 'Which body does it circle?'}</span
                      >
                      <select
                        value={answer.body ?? ''}
                        onchange={(event) =>
                          say(row, { body: event.currentTarget.value || null })}
                      >
                        <option value="">I don't know yet</option>
                        {@render options(body, bodyWords, why(row))}
                      </select>
                    </label>
                  {/if}
                {/if}
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/each}
  {/if}

  {#if known.length > 0}
    <details open={asked.length === 0}>
      <summary
        >{known.length === 1 ? 'One is' : `${known.length} are`} known</summary
      >
      <ul aria-label="Known from the game">
        {#each known as row (row.id)}
          {@const answer = answerOf(row)}
          <li class="row" class:out={answer.out} data-standing-row={row.id}>
            <label class="leave">
              <input
                type="checkbox"
                checked={!answer.out}
                onchange={(event) =>
                  say(row, { out: !event.currentTarget.checked })}
              />
              <span class="name">{nameOf(row)}</span>
            </label>
            <p class="facts">
              {#if row.step}{stepWords(row.step)}.
              {:else}{onBody('', row.facility.known ?? '', row.body.known)}.
              {/if}
              {factsOf(row)}
            </p>
            {#if !row.step && row.body.guess && !answer.out}
              <label>
                <span
                  >Which body? {#if answer.body === row.body.guess}<Badge
                      >Likely</Badge
                    >{/if}</span
                >
                <select
                  value={answer.body ?? ''}
                  onchange={(event) =>
                    say(row, { body: event.currentTarget.value || null })}
                >
                  <option value="">I don't know yet</option>
                  {@render options(row.body, bodyWords, why(row))}
                </select>
              </label>
            {/if}
          </li>
        {/each}
      </ul>
    </details>
  {/if}

  <div class="put">
    {#if ticked.length > 0}
      <label>
        <span
          >{ticked.length === 1
            ? 'One ticked: it is'
            : `${ticked.length} ticked: they are`}
          on</span
        >
        <select
          value=""
          disabled={together.likely.length + together.others.length === 0}
          onchange={(event) => placeAll(event.currentTarget.value)}
          data-testid="plan-standing-together"
        >
          <option value=""
            >{together.likely.length + together.others.length === 0
              ? 'No body fits all of them'
              : 'Choose the body'}</option
          >
          {@render options(together, bodyWords, 'Likely for all of them')}
        </select>
      </label>
    {/if}
    {#if oldest && !oldest.known && (!waiting || answers[waiting.id].out)}
      <label>
        <span>Which was the first port here?</span>
        <select
          value={firstId}
          onchange={(event) => (first = event.currentTarget.value)}
          data-testid="plan-standing-first"
        >
          {#each oldest.ports as row (row.id)}<option value={row.id}
              >{nameOf(row)}</option
            >{/each}
        </select>
      </label>
    {/if}
    <Key
      kind="main"
      disabled={going === 0}
      onclick={() => onput(answers, firstId ?? null)}
      data-testid="plan-standing-put"
      >Put {going} {going === 1 ? 'build' : 'builds'} in the plan</Key
    >
    <p class="facts" role="status">{[placed, ...left].join(' ')}</p>
  </div>
</div>

<style>
  .list {
    display: grid;
    gap: 0.9rem;
  }
  h3,
  h4,
  p,
  ul {
    margin: 0;
  }
  h3,
  summary {
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-weight: 700;
  }
  h4 {
    margin-top: 0.3rem;
    font-size: 0.95rem;
    font-weight: 700;
  }
  summary {
    cursor: pointer;
  }
  ul {
    display: grid;
    gap: 0.6rem;
    padding: 0;
    list-style: none;
  }
  details ul {
    margin-top: 0.6rem;
  }
  .row {
    display: grid;
    gap: 0.45rem;
    padding: 0.7rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--panel-sunken);
  }
  .out .name,
  .out .facts {
    color: var(--text-muted);
    text-decoration: line-through;
  }
  .name {
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .facts {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .told {
    align-self: end;
    padding-block: 0.35rem;
    font-size: 0.92rem;
  }
  .whole {
    grid-column: 1 / -1;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.2rem 1rem;
  }
  /* What it is and where, side by side where there is room. */
  .asks {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(11rem, 100%), 1fr));
    gap: 0.45rem 0.8rem;
  }
  label:not(.leave) {
    display: grid;
    gap: 0.2rem;
    font-size: 0.85rem;
  }
  select {
    width: 100%;
    min-width: 0;
  }
  .leave {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.88rem;
  }
  /* In view however long the list is, over the panel's own foot (2rem). */
  .put {
    position: sticky;
    bottom: -2rem;
    display: grid;
    gap: 0.35rem;
    margin-bottom: -2rem;
    padding: 0.7rem 0 0.9rem;
    border-top: 1px solid var(--line);
    background: var(--panel);
  }
</style>
