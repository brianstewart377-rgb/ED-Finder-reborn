<script lang="ts">
  // One of the map's signs as a small picture, for the panel beside the map.
  import { filledFrom, SIGNS, type SignId } from './signs';
  let {
    of,
    size = 20,
    number,
    share = 0,
  }: {
    of: SignId;
    size?: number;
    number?: number;
    /** How far it is done, 0 to 1, for a sign that fills from its foot. */
    share?: number;
  } = $props();
  const id = $props.id();
  const sign = $derived(SIGNS[of]);
</script>

<svg
  viewBox="0 0 24 24"
  width={size}
  height={size}
  aria-hidden="true"
  data-sign={of}
  style:--tone={`var(${sign.tone})`}
>
  {#if sign.body}<path class="body" d={sign.body} />{/if}
  {#if sign.fill}<path class="fill" d={sign.fill} />{/if}
  {#if sign.fills && share > 0}<clipPath id={`${id}-done`}
      ><rect x="0" y={filledFrom(share)} width="24" height="24" /></clipPath
    ><path
      class="fill"
      d={sign.fills}
      clip-path={`url(#${id}-done)`}
      data-share={share}
    />{/if}
  {#if sign.line}<path class="line" d={sign.line} />{/if}
  {#if sign.cut}<path class="cut" d={sign.cut} />{/if}
  {#if number !== undefined}<text
      class:hollow={!sign.fill}
      x="12"
      y="16.6"
      text-anchor="middle">{number}</text
    >{/if}
</svg>

<style>
  svg {
    flex: none;
    overflow: visible;
  }
  .body {
    fill: var(--mark-halo);
  }
  .fill {
    fill: var(--tone);
  }
  .line {
    fill: none;
    stroke: var(--tone);
    stroke-width: 2.1;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .cut {
    fill: none;
    stroke: var(--mark-halo);
    stroke-width: 1.9;
    stroke-linecap: round;
  }
  text {
    fill: var(--mark-halo);
    font: 700 13px var(--font-hud);
  }
  text.hollow {
    fill: var(--tone);
  }
</style>
