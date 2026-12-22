<script lang="ts">
  // "What the marks mean", in a side panel of its own, so that a member can
  // look from the key to the plan and back: every mark a
  // body's line and a build's line can show, in words. Each mark means one
  // thing on this page (✗ is Blocked; Demolished is a struck-out circle).
  import { ECONOMY_COLOURS, economyWords } from './economy-presentation';
  import {
    BODY_COLOURS,
    BODY_KINDS,
    SHADE_COLOURS,
    SHADE_GROUPS,
    shadeWords,
  } from './body-colours';
  import { Pencil } from '@lucide/svelte';
  import PlanIcon from './PlanIcon.svelte';
  import { resultLabel } from './presentation';
  import { STATUS_LABELS } from './site-card';

  /** The kinds of body, as against the classes of star and gas giant. */
  const kinds = new Set<string>(BODY_KINDS);

  /** Each economy colour once, with the economies drawn in it. */
  const colours: { colour: string; names: string[] }[] = [];
  for (const [name, colour] of Object.entries(ECONOMY_COLOURS)) {
    const words = economyWords(name);
    const entry = colours.find((item) => item.colour === colour);
    if (!entry) colours.push({ colour, names: [words] });
    else if (!entry.names.includes(words)) entry.names.push(words);
  }

  // The mark, and how the build's name looks, for each status.
  const STATUS_MARKS = [
    ['planned', 'Empty circle', 'its name in grey italics'],
    ['building', 'Half-filled circle', 'its name in yellow'],
    ['complete', 'Filled circle', null],
    ['demolished', 'Struck-out circle', 'its name struck out'],
  ] as const;
  const RESULT_MARKS = [
    ['OK', 'Tick', "Plan's check finds nothing in its way."],
    [
      'BLOCKED',
      'Cross',
      'It cannot be built at that step; its tile is red with stripes, and Needs attention says why.',
    ],
    [
      'NEEDS_INFO',
      'Question mark',
      'Plan needs to know more about the body or the system to check it.',
    ],
  ] as const;
</script>

<div class="plan-key">
  <h3 class="key-group">On a body</h3>
  <dl>
    <div>
      <dt>+</dt>
      <dd>Add a build on that body</dd>
    </div>
    <div>
      <dt>0/3</dt>
      <dd>
        Orbital slots: used / total. They follow a dotted ring. Choose them to
        enter the total the game's Architect Mode shows; until then the total is
        ?.
      </dd>
    </div>
    <div>
      <dt>0/2</dt>
      <dd>
        Surface slots: used / total. They follow a globe. There are none where
        the body is not landable.
      </dd>
    </div>
    <div>
      <dt>
        <Pencil size={12} aria-hidden="true" /><span class="plan-sr-only"
          >Pencil</span
        >
      </dt>
      <dd>You entered this surface total</dd>
    </div>
    <div>
      <dt>0/~2</dt>
      <dd>
        A ~ before a surface total: our guess from the body. Choose it to enter
        the number Architect Mode shows instead.
      </dd>
    </div>
    <div>
      <dt>
        <PlanIcon kind="landable" /><span class="plan-sr-only"
          >Arrow down to the ground</span
        >
      </dt>
      <dd>Landable</dd>
    </div>
    <div>
      <dt>A</dt>
      <dd>Has an atmosphere</dd>
    </div>
    <div>
      <dt>V</dt>
      <dd>Volcanism</dd>
    </div>
    <div>
      <dt>T</dt>
      <dd>Terraformable</dd>
    </div>
    <div>
      <dt>
        <span aria-hidden="true">◎</span><span class="plan-sr-only"
          >Ring mark</span
        >
      </dt>
      <dd>Rings</dd>
    </div>
    <div>
      <dt>G2, B1</dt>
      <dd>Geological and biological signals, and how many</dd>
    </div>
    <div>
      <dt>
        <span class="key-box" aria-hidden="true"></span><span
          class="plan-sr-only">Box with a dashed line</span
        >
      </dt>
      <dd>
        The builds on the body: orbital builds over the dashed line, surface
        builds under it. In Line, orbital builds stand over the body and surface
        builds hang under it.
      </dd>
    </div>
    <!-- The colours take the key's whole width: there are many of them. -->
    <div class="key-body-colours">
      <dt>
        <span
          class="key-disc"
          style:--body-colour={BODY_COLOURS.icy_body}
          aria-hidden="true"
        ></span><span class="plan-sr-only">Coloured circle</span>
      </dt>
      <dd>
        The body, in the colour of its type; a star or a gas giant in the colour
        of its class. Rest the pointer on it for the type in words; the body's
        card has it too.
        {#each SHADE_GROUPS as group (group.name)}
          <span class="key-colours-name" aria-hidden="true">{group.name}</span>
          <ul class="key-colours" aria-label={group.label}>
            {#each group.shades as shade (shade)}
              <li
                data-body-kind={kinds.has(shade) ? shade : undefined}
                data-body-class={kinds.has(shade) ? undefined : shade}
              >
                <span
                  class="key-disc"
                  class:dark={shade === 'black_hole'}
                  style:--body-colour={SHADE_COLOURS[shade]}
                  aria-hidden="true"
                ></span>
                {shadeWords(shade)}
              </li>
            {/each}
            {#if group.name === 'Other bodies'}
              <li data-body-kind="unknown">
                <span class="key-disc unknown" aria-hidden="true"></span>
                Not known
              </li>
            {/if}
          </ul>
        {/each}
      </dd>
    </div>
  </dl>
  <h3 class="key-group">On a build</h3>
  <dl>
    <div>
      <dt>2</dt>
      <dd>Its step in the build order</dd>
    </div>
    <div>
      <dt>★</dt>
      <dd>The Primary Port: the first step</dd>
    </div>
    <div>
      <dt>
        <PlanIcon kind="orbital" /><span class="plan-sr-only">Dotted ring</span>
      </dt>
      <dd>An orbital build</dd>
    </div>
    <div>
      <dt>
        <PlanIcon kind="surface" /><span class="plan-sr-only">Globe</span>
      </dt>
      <dd>A surface build</dd>
    </div>
    {#each STATUS_MARKS as [status, shape, look] (status)}
      <div>
        <dt>
          <PlanIcon kind={status} /><span class="plan-sr-only">{shape}</span>
        </dt>
        <dd>
          <span class="key-status" data-status={status}
            >{STATUS_LABELS[status]}</span
          >{#if look}: {look}{/if}
        </dd>
      </div>
    {/each}
    {#each RESULT_MARKS as [result, shape, words] (result)}
      <div>
        <dt>
          <PlanIcon kind={result} /><span class="plan-sr-only">{shape}</span>
        </dt>
        <dd>{resultLabel[result]}, on a planned build. {words}</dd>
      </div>
    {/each}
    <div>
      <dt>Tier 2</dt>
      <dd>The facility's tier: 1, 2 or 3</dd>
    </div>
    <div>
      <dt>
        <span class="key-square" aria-hidden="true"></span><span
          class="plan-sr-only">Colour square</span
        >
      </dt>
      <dd>
        A build's economy, in the colour of its tile: for a port, its strongest
        economy (Built so far or Whole plan built, as the Summary shows); for a
        facility, the economy it gives out.
        <ul class="key-colours" aria-label="Economy colours">
          {#each colours as { colour, names } (colour)}
            <li>
              <span
                class="key-square"
                style:--economy-colour={colour}
                aria-hidden="true"
              ></span>
              {names.join(' or ')}
            </li>
          {/each}
        </ul>
      </dd>
    </div>
    <div>
      <dt>
        <span class="key-bar" aria-hidden="true"></span><span
          class="plan-sr-only">Bar under a port</span
        >
      </dt>
      <dd>
        Its economies side by side, each as wide as its share; or, with Charts:
        Market links, its strong and weak links for each economy (one strong
        link as wide as eight weak ones). Rest the pointer on a part for its
        figures; Port economies has them all.
      </dd>
    </div>
  </dl>
  <p>
    Rest the pointer on a letter for the body's details. On a belt, the letters
    are the first letters of its type and its reserves.
  </p>
</div>

<style>
  .key-group {
    margin: 0.6rem 0 0;
    color: var(--text);
    font-size: 0.8rem;
    font-weight: 650;
  }
  dt :global(.plan-icon) {
    vertical-align: -0.15rem;
  }
  .key-square {
    display: inline-block;
    width: 10px;
    height: 10px;
    border: 1px solid var(--bg-void);
    border-radius: 2px;
    background: var(--economy-colour, var(--text-muted));
  }
  /* A status's word, as a build's name looks at that status. */
  .key-status {
    color: var(--text);
  }
  .key-status[data-status='planned'] {
    color: var(--text-muted);
    font-style: italic;
  }
  .key-status[data-status='building'] {
    color: var(--warn);
  }
  .key-status[data-status='demolished'] {
    color: var(--text-muted);
    text-decoration: line-through;
  }
  .key-disc {
    display: inline-block;
    width: 10px;
    height: 10px;
    border: 1px solid var(--body-colour, var(--neon));
    border-radius: 50%;
    background: var(--body-colour, var(--neon));
    vertical-align: -0.05rem;
  }
  .key-disc.dark {
    background: var(--bg-void);
  }
  .key-disc.unknown {
    border: 1px dashed var(--text-muted);
    background: var(--panel-raised);
  }
  .key-box {
    display: inline-block;
    width: 1.6rem;
    height: 0.9rem;
    border: 1px solid var(--line-strong);
    border-radius: 3px;
    background: linear-gradient(
      transparent calc(50% - 0.5px),
      var(--line-strong) calc(50% - 0.5px) calc(50% + 0.5px),
      transparent calc(50% + 0.5px)
    );
    vertical-align: -0.15rem;
  }
  .key-bar {
    display: inline-block;
    width: 2.5rem;
    height: 8px;
    border-radius: 2px;
    background: linear-gradient(
      90deg,
      var(--text) 0 55%,
      var(--text-muted) 55% 85%,
      var(--text-dim) 85%
    );
  }
  .key-colours {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem 0.8rem;
    margin: 0.3rem 0 0;
    padding: 0;
    list-style: none;
  }
  .key-body-colours {
    grid-column: 1 / -1;
  }
  .key-colours-name {
    display: block;
    margin: 0.4rem 0 0;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .key-colours li {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    white-space: nowrap;
  }
</style>
