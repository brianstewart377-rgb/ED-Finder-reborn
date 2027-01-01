<script lang="ts">
  // Only for the eye: the planet with the ring to mine.
  let { type, number }: { type: string | null; number?: number } = $props();
  const kind = $derived((type ?? 'rocky').toLowerCase().replace(' ', '-'));
  const id = $props.id();
</script>

<svg class={['ringed', kind]} viewBox="0 0 200 130" aria-hidden="true">
  <defs>
    <radialGradient id={`${id}-b`} cx="34%" cy="30%" r="80%">
      <stop offset="0" class="lit" /><stop offset="0.55" class="mid" /><stop
        offset="1"
        class="dark"
      />
    </radialGradient>
    <clipPath id={`${id}-f`}
      ><rect x="-40" y="0" width="280" height="80" /></clipPath
    >
  </defs>
  <g transform="rotate(-14 100 65)">
    <g class="ring"
      ><ellipse cx="100" cy="65" rx="88" ry="20" /><ellipse
        class="in"
        cx="100"
        cy="65"
        rx="70"
        ry="15"
      /></g
    >
    <circle cx="100" cy="65" r="42" fill={`url(#${id}-b)`} />
    <g class="ring" clip-path={`url(#${id}-f)`} transform="rotate(180 100 65)">
      <path d="M12 65a88 20 0 0 1 176 0" /><path
        class="in"
        d="M30 65a70 15 0 0 1 140 0"
      />
    </g>
  </g>
  {#if number}<text x="100" y="78">{number}</text>{/if}
</svg>

<style>
  .ringed {
    --rock: var(--accent);
    display: block;
    width: 100%;
    overflow: visible;
  }
  .metal-rich {
    --rock: var(--warn);
  }
  .rocky {
    --rock: var(--text-muted);
  }
  .icy {
    --rock: var(--cool);
  }
  .lit {
    stop-color: color-mix(in srgb, var(--rock) 40%, var(--text));
  }
  .mid {
    stop-color: color-mix(in srgb, var(--rock) 62%, var(--bg-void));
  }
  .dark {
    stop-color: var(--bg-void);
  }
  .ring ellipse,
  .ring path {
    fill: none;
    stroke: color-mix(in srgb, var(--rock) 45%, var(--text-muted));
    stroke-width: 9;
  }
  .ring .in {
    stroke: color-mix(in srgb, var(--rock) 30%, var(--line-strong));
    stroke-width: 6;
  }
  text {
    fill: var(--text);
    stroke: var(--bg-void);
    stroke-width: 5;
    paint-order: stroke;
    font-family: var(--font-hud);
    font-size: 38px;
    font-weight: 700;
    text-anchor: middle;
  }
</style>
