<script lang="ts">
  // The drawing of a group of the codex. Only for the eye: its name stands
  // beside it. Its size is the page's, --glyph.
  import { glyphOf } from './glyphs';

  let { group, kind }: { group: string; kind: string } = $props();
</script>

<svg viewBox="0 0 32 32" aria-hidden="true"
  ><path d={glyphOf(group, kind)} /></svg
>

<style>
  svg {
    flex: none;
    width: var(--glyph, 2rem);
    height: var(--glyph, 2rem);
    fill: color-mix(in srgb, currentColor 16%, transparent);
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
