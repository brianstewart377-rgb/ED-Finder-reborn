<script lang="ts">
  // A body as a lit ball in the colour of its type (body-colours.ts), with its
  // light from the left, where its star is. A star glows; a black hole is dark
  // with a bright edge; a belt is a ring of dots; a body of a kind not known
  // is an empty circle. The type is said in words as well.
  import type { BodyLook } from './body-colours';

  let {
    look,
    size,
    ringed = false,
    named = true,
    class: extra = '',
  }: {
    look: BodyLook;
    /** How wide it is drawn, in pixels. */
    size: number;
    ringed?: boolean;
    /** Says its type to a screen reader and in its title. Off where what is
     * around it says it already. */
    named?: boolean;
    class?: string;
  } = $props();
</script>

<span
  class={[
    'planet',
    extra,
    {
      star: look.star,
      dark: look.dark,
      belt: look.belt,
      unknown: !look.belt && !look.colour,
      banded: size >= 40 && !look.star,
    },
  ]}
  style:--disc-size={`${size}px`}
  style:--body-colour={look.colour}
  role={named ? 'img' : undefined}
  aria-label={named ? look.words : undefined}
  title={named ? look.words : undefined}
  aria-hidden={named ? undefined : 'true'}
  data-body-kind={look.kind ?? (look.belt ? 'belt' : 'unknown')}
  data-body-class={look.bodyClass}
  >{#if ringed && !look.belt && !look.star && size >= 16}<i class="planet-ring"
    ></i>{/if}</span
>

<style>
  .planet {
    --tone: var(--body-colour, var(--text-muted));
    --light: color-mix(in srgb, var(--tone) 30%, var(--text));
    --shade: var(--bg-void);
    position: relative;
    display: inline-block;
    flex: none;
    box-sizing: border-box;
    width: var(--disc-size);
    height: var(--disc-size);
    border-radius: 50%;
    background:
      radial-gradient(
        circle at 22% 34%,
        color-mix(in srgb, var(--light) 80%, transparent),
        transparent 32%
      ),
      linear-gradient(
        100deg,
        transparent 42%,
        color-mix(in srgb, var(--shade) 50%, transparent) 72%,
        color-mix(in srgb, var(--shade) 82%, transparent) 96%
      ),
      radial-gradient(
        circle at 40% 42%,
        color-mix(in srgb, var(--tone) 84%, var(--text)),
        var(--tone) 46%,
        color-mix(in srgb, var(--tone) 58%, var(--shade))
      );
    /* A thin edge in its own colour, so that its dark side is not lost on a
       dark panel. */
    box-shadow:
      inset 0 0 0 1px color-mix(in srgb, var(--tone) 60%, transparent),
      calc(var(--disc-size) * -0.05) 0 calc(var(--disc-size) * 0.32)
        color-mix(in srgb, var(--tone) 50%, transparent);
  }
  /* The bands of a large body: no more than a hint of weather. */
  .banded::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: linear-gradient(
      172deg,
      transparent 17%,
      color-mix(in srgb, var(--light) 26%, transparent) 21% 26%,
      transparent 31% 38%,
      color-mix(in srgb, var(--shade) 26%, transparent) 42% 47%,
      transparent 52% 58%,
      color-mix(in srgb, var(--light) 20%, transparent) 61% 68%,
      transparent 72% 78%,
      color-mix(in srgb, var(--shade) 22%, transparent) 82% 86%,
      transparent 90%
    );
  }
  .star {
    background: radial-gradient(
      circle,
      var(--text) 0 16%,
      color-mix(in srgb, var(--tone) 45%, var(--text)) 40%,
      var(--tone) 72%,
      color-mix(in srgb, var(--tone) 75%, var(--accent))
    );
    box-shadow:
      0 0 calc(var(--disc-size) * 0.14) var(--tone),
      0 0 calc(var(--disc-size) * 0.5)
        color-mix(in srgb, var(--tone) 60%, transparent);
  }
  .dark {
    background: radial-gradient(
      circle,
      var(--bg-void) 55%,
      color-mix(in srgb, var(--tone) 70%, var(--bg-void))
    );
    box-shadow:
      0 0 0 1px var(--tone),
      0 0 calc(var(--disc-size) * 0.4)
        color-mix(in srgb, var(--tone) 60%, transparent);
  }
  .unknown {
    border: 1px dashed var(--text-muted);
    background: none;
    box-shadow: none;
  }
  .belt {
    border: 3px dotted var(--text-muted);
    background: none;
    box-shadow: none;
    transform: rotate(-20deg) scaleY(0.42);
  }
  .planet-ring {
    position: absolute;
    z-index: 1;
    inset: 38% -30%;
    border: calc(var(--disc-size) * 0.05) solid var(--light);
    border-radius: 50%;
    opacity: 0.8;
    transform: rotate(-16deg);
    clip-path: polygon(0 48%, 100% 48%, 100% 100%, 0 100%);
  }
</style>
