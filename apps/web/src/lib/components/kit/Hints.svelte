<script lang="ts">
  // The words behind a control or a mark, for everything on the site that has a
  // `title`. The browser shows those to a mouse alone, late and in a small grey
  // box: on a phone and with the keyboard they are not there. Here they come
  // in the site's own look,
  //
  // - to a mouse, soon after it comes to rest;
  // - to the keyboard, as its focus gets there;
  // - to a finger that stays on a key, which is then not pressed; and to a tap
  //   on what is no key, as nothing else comes of that.
  //
  // It stands once, in the shell. Nothing has to be done where a title is
  // written: `title="..."` it stays, which also tells a screen reader. (A word
  // that is explained for its own sake is a Term, with a mark that says so.)
  import { untrack } from 'svelte';
  import { floatBy } from '$lib/features/explore/term-place';

  /** So long a mouse rests on it first, unless one was shown just before. */
  const REST_MS = 350;
  const JUST_BEFORE_MS = 400;
  /** So long a finger stays on a key, and no farther than this from where it
   * came down. */
  const HOLD_MS = 450;
  const STILL_PX = 10;

  let shown = $state.raw<{ by: HTMLElement; text: string } | null>(null);
  let lastShown = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** What the mouse is on: its title is empty meanwhile, or the browser would
   * show its own box too. */
  let held: { on: HTMLElement; text: string; watch: MutationObserver } | null =
    null;
  /** It was pressed since the mouse came to it. */
  let pressed = false;

  const titled = (target: EventTarget | null): HTMLElement | null => {
    const on = target instanceof Element ? target.closest('[title]') : null;
    return on instanceof HTMLElement && on.title ? on : null;
  };
  const isKey = (one: HTMLElement): boolean =>
    one.closest('a, button, select, input, textarea, label, summary') !== null;

  function show(by: HTMLElement, text: string): void {
    clearTimeout(timer);
    if (by.isConnected) shown = { by, text };
  }
  function hide(): void {
    clearTimeout(timer);
    if (shown) lastShown = performance.now();
    shown = null;
  }

  // The mouse.
  function hold(on: HTMLElement): void {
    const text = on.title;
    // The page may give it other words while the mouse is on it, or take them
    // away. Those that answer a press, "Copied" say, are shown at once.
    const watch = new MutationObserver(() => {
      if (!held || on.title === '') {
        if (held && !on.hasAttribute('title')) letGo();
        return;
      }
      held.text = on.title;
      on.title = '';
      watch.takeRecords();
      if (pressed || shown?.by === on) show(on, held.text);
    });
    held = { on, text, watch };
    pressed = false;
    on.title = '';
    watch.observe(on, { attributes: true, attributeFilter: ['title'] });
  }
  function letGo(): void {
    if (!held) return;
    const { on, text, watch } = held;
    watch.disconnect();
    if (on.getAttribute('title') === '') on.title = text;
    if (shown?.by === on) hide();
    else clearTimeout(timer);
    held = null;
  }
  function over(event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    const target = event.target instanceof Node ? event.target : null;
    if (held?.on.contains(target)) {
      // Inside it there may be something with words of its own.
      const inner = titled(target);
      if (!inner || inner === held.on || !held.on.contains(inner)) return;
    }
    letGo();
    const on = titled(target);
    if (!on) return;
    hold(on);
    const soon = performance.now() - lastShown < JUST_BEFORE_MS;
    timer = setTimeout(() => held && show(on, held.text), soon ? 0 : REST_MS);
  }

  // The keyboard.
  function focusIn(event: FocusEvent): void {
    const on = event.target instanceof HTMLElement ? event.target : null;
    if (!on?.title || !on.matches(':focus-visible')) return;
    show(on, on.title);
  }
  function focusOut(event: FocusEvent): void {
    if (shown?.by === event.target && held?.on !== shown?.by) hide();
  }

  // A finger.
  let finger: { on: HTMLElement; x: number; y: number } | null = null;
  /** The press that ends a hold is not one. */
  let swallow = false;
  function down(event: PointerEvent): void {
    swallow = false;
    hide();
    pressed = true;
    if (event.pointerType !== 'touch') return;
    const on = titled(event.target);
    finger = on && { on, x: event.clientX, y: event.clientY };
    if (on && isKey(on))
      timer = setTimeout(() => {
        if (!finger) return;
        swallow = true;
        show(on, on.title);
      }, HOLD_MS);
  }
  function move(event: PointerEvent): void {
    if (
      !finger ||
      Math.hypot(event.clientX - finger.x, event.clientY - finger.y) <= STILL_PX
    )
      return;
    // It moves the page, or drags what it is on: the words are in its way, and
    // the press that ends it is for what is dragged.
    if (swallow) hide();
    swallow = false;
    lift();
  }
  function lift(): void {
    if (finger && !swallow) clearTimeout(timer);
    finger = null;
  }
  function up(event: PointerEvent): void {
    const on = finger?.on;
    lift();
    if (on && !isKey(on) && event.pointerType === 'touch') show(on, on.title);
  }
  function click(event: MouseEvent): void {
    if (!swallow) return;
    swallow = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  /** What a phone offers for a finger that stays is for its links; this comes
   * in its place. */
  function menu(event: Event): void {
    if (finger || swallow) event.preventDefault();
  }

  /** Escape shuts the panel they are in as well: the words may have come by
   * themselves, with the focus that a panel gave back, and nobody would know
   * why it takes a second press. */
  function key(event: KeyboardEvent): void {
    if (event.key === 'Escape') hide();
  }

  $effect(() => {
    const listen = [
      ['pointerover', over],
      ['pointerdown', down],
      ['pointermove', move],
      ['pointerup', up],
      ['pointercancel', lift],
      ['click', click],
      ['contextmenu', menu],
      ['focusin', focusIn],
      ['focusout', focusOut],
      ['keydown', key],
    ] as [string, (event: Event) => void][];
    const leave = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') letGo();
    };
    // A part of the page can move the focus in an effect of its own, as a side
    // panel does when it opens. What is read here would then be that effect's
    // too, which would run again with each hint, and never end.
    const heard = listen.map(
      ([name, on]) =>
        [name, (event: Event) => untrack(() => on(event))] as const,
    );
    for (const [name, on] of heard) window.addEventListener(name, on, true);
    // Off the window altogether.
    document.documentElement.addEventListener('pointerleave', leave);
    return () => {
      for (const [name, on] of heard)
        window.removeEventListener(name, on, true);
      document.documentElement.removeEventListener('pointerleave', leave);
      letGo();
      clearTimeout(timer);
    };
  });
  // What it belongs to may go while it is shown.
  $effect(() => {
    if (!shown) return;
    const { by } = shown;
    const gone = new MutationObserver(() => {
      if (!by.isConnected) {
        letGo();
        hide();
      }
    });
    gone.observe(document.body, { childList: true, subtree: true });
    return () => gone.disconnect();
  });

  const float = floatBy(() => shown?.by);
</script>

{#if shown}
  {#key shown.by}
    <!-- The words are the title of what it belongs to, which a screen reader
         says by itself. -->
    <span class="kit-hint" aria-hidden="true" {@attach float}
      ><span class="cut-main">{shown.text}</span></span
    >
  {/key}
{/if}

<style>
  .kit-hint {
    position: fixed;
    inset: auto;
    z-index: 200;
    width: max-content;
    max-width: min(20rem, calc(100vw - 1rem));
    margin: 0;
    padding: 0.35rem 0;
    border: 0;
    overflow: visible;
    background: none;
    /* It can lie over the key of the next row, which takes the press. */
    pointer-events: none;
  }
  .kit-hint > span {
    display: block;
    padding: 0.4rem 0.6rem;
    border: 1.5px solid var(--float-line);
    border-radius: var(--radius-main);
    background: var(--float-face);
    box-shadow: var(--shadow-panel);
    color: var(--text);
    font-size: 0.8rem;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
</style>
