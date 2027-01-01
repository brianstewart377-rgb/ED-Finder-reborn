<script lang="ts">
  // One of the map's signs as a small picture, for the panel beside the map.
  import { SIGNS, type SignId } from './signs';
  let {
    of,
    size = 20,
    number,
  }: { of: SignId; size?: number; number?: number } = $props();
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
  {#if sign.line}<path class="line" d={sign.line} />{/if}
  {#if sign.cut}<path class="cut" d={sign.cut} />{/if}
  {#if number !== undefined}<text x="12" y="16.6" text-anchor="middle"
      >{number}</text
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
</style>
