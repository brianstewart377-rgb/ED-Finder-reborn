<script lang="ts" module>
  // The one side panel that is open, on the whole site: opening another shuts
  // it.
  interface OpenPanel {
    element: HTMLElement;
    /** The button that opened it, which gets the focus back. */
    opener: HTMLElement | null;
    shut: () => void;
  }
  let current: OpenPanel | null = null;
</script>

<script lang="ts">
  // The site's side panel: something a member uses while they look at the
  // page. It slides in from the right with no dark cover, so the page beside
  // it stays usable; on a phone it fills the screen.
  //
  // - The title and the word Close stay at its top while the rest scrolls.
  // - A closed panel is only hidden, so what was typed or worked out in it is
  //   there when it is opened again.
  // - One is open at a time.
  // - Escape shuts it, unless a pop-out is open on top of it or the member is
  //   typing in a box.
  // - On a phone, where it covers the page, going back shuts it
  //   (back-closes.ts).
  // - The focus goes to Close, and afterwards back to the button that opened
  //   it, unless the member has moved it somewhere else by then.
  import { untrack, type Snippet } from 'svelte';
  import { backCloses } from './back-closes';
  import { isTopmostPopout, registerPopout } from './popout-stack';
  import { takeSecondPress } from './second-press';

  let {
    id,
    heading,
    subtitle,
    label,
    open,
    width = 'narrow',
    early = false,
    trigger = null,
    quiet = false,
    reading = false,
    actions,
    onclose,
    children,
  }: {
    /** Also what tests find it by; its Close button is `<id>-close`, and its
     * heading, which can take the focus, `<id>-title`. */
    id: string;
    heading: string;
    /** A line under the heading. */
    subtitle?: string;
    /** What a screen reader calls it, when the heading is not enough. */
    label?: string;
    open: boolean;
    width?: 'narrow' | 'wide';
    /** Make what is in it before it is first opened, for a panel that has
     * something to tell the page while it is shut. */
    early?: boolean;
    /** Where the focus goes back to when nothing had it as the panel opened
     * (it opened by itself, or in a browser that does not focus a button
     * that is clicked). A function is asked as the panel closes, and comes
     * before what had the focus: for a page that always knows the button,
     * which may have gone into a menu since. */
    trigger?: HTMLElement | null | (() => HTMLElement | null | undefined);
    /** Leave the focus where it is as it opens: the member did not press for
     * it just now (the page's address had it open). */
    quiet?: boolean;
    /** There is only text in it, nothing to press: the part that scrolls takes
     * the keyboard's focus itself, so that the arrow keys can scroll it. */
    reading?: boolean;
    /** Buttons beside Close, at the panel's top while the rest scrolls. */
    actions?: Snippet;
    onclose: () => void;
    children: Snippet;
  } = $props();

  let element = $state<HTMLElement>();
  let closeButton = $state<HTMLButtonElement>();
  let layer = $state(30);
  let made = $state(untrack(() => early));

  $effect.pre(() => {
    if (open) made = true;
  });

  $effect(() => {
    const panel = element;
    if (!open || !panel) return;
    const focused = document.activeElement;
    const me: OpenPanel = {
      element: panel,
      opener:
        focused instanceof HTMLElement && focused !== document.body
          ? // Opened from inside the panel it replaces: that button is about
            // to be hidden, so go back to where the first panel would have.
            current?.element.contains(focused)
            ? current.opener
            : focused
          : null,
      shut: () => onclose(),
    };
    const before = current;
    current = me;
    before?.shut();
    const unregister = registerPopout(panel, (value) => (layer = value));
    const uncover = backCloses(panel, () => onclose());
    if (!untrack(() => quiet)) closeButton?.focus({ preventScroll: true });
    return () => {
      uncover();
      unregister();
      if (current === me) current = null;
      const now = document.activeElement;
      const left = now === null || now === document.body || panel.contains(now);
      if (!left) return;
      const asked = typeof trigger === 'function' ? trigger() : null;
      const opener =
        me.opener?.isConnected && !me.opener.closest('[hidden]')
          ? me.opener
          : null;
      const back =
        asked ?? opener ?? (typeof trigger === 'function' ? null : trigger);
      back?.focus({ preventScroll: true });
    };
  });

  /** Escape in a box that is typed in, or in a drop-down, belongs to it. */
  function typedIn(target: EventTarget | null): boolean {
    return (
      target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement &&
        !['checkbox', 'radio', 'button', 'submit'].includes(target.type))
    );
  }

  function keydown(event: KeyboardEvent): void {
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
    if (!isTopmostPopout(element) || typedIn(event.target)) return;
    event.preventDefault();
    onclose();
  }
</script>

<svelte:window onkeydown={keydown} />

<div
  {id}
  class="side-panel"
  class:wide={width === 'wide'}
  role="dialog"
  aria-label={label ?? heading}
  hidden={!open}
  style:z-index={layer}
  data-testid={id}
  bind:this={element}
>
  <header>
    <div>
      <h2 id={`${id}-title`} tabindex="-1">{heading}</h2>
      {#if subtitle}<p>{subtitle}</p>{/if}
    </div>
    <div class="side-panel-actions">
      {#if actions}{@render actions()}{/if}
      <button
        type="button"
        class="secondary-button"
        bind:this={closeButton}
        onclick={(event) => {
          takeSecondPress(event);
          onclose();
        }}
        data-testid={`${id}-close`}>Close</button
      >
    </div>
  </header>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (see `reading`) -->
  <div
    class="side-panel-body"
    role={reading ? 'region' : undefined}
    aria-labelledby={reading ? `${id}-title` : undefined}
    tabindex={reading ? 0 : undefined}
  >
    {#if made}{@render children()}{/if}
  </div>
</div>

<style>
  .side-panel {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    /* On an iPhone: clear of its bar, and of its camera on its side. */
    padding-right: env(safe-area-inset-right, 0px);
    padding-bottom: env(safe-area-inset-bottom, 0px);
    /* A page whose own columns stand beside the panel sets the width. */
    width: min(var(--side-panel-width, 34rem), 100%);
    background: var(--side-face);
    box-shadow: var(--shadow-side);
  }
  .side-panel.wide {
    width: min(52rem, 100%);
  }
  .side-panel[hidden] {
    display: none;
  }
  @media (prefers-reduced-motion: no-preference) {
    .side-panel:not([hidden]) {
      animation: side-panel-in 200ms ease-out;
    }
  }
  /* It is uncovered from the right, and does not slide: its keys are in their
     place from the first moment, and a quick press on Close is not lost. */
  @keyframes side-panel-in {
    from {
      clip-path: inset(0 0 0 60%);
    }
    /* As far as its shadow goes. */
    to {
      clip-path: inset(0 0 0 -6rem);
    }
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.85rem 1.25rem 0.85rem;
    --heading: var(--heading-on-plate);
    background: var(--plate-face);
    box-shadow: var(--shadow-plate);
  }
  header > div:first-child {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  h2 {
    margin: 0;
    font-size: 1.3rem;
  }
  header p {
    margin: 0.15rem 0 0;
    color: var(--text-on-plate);
  }
  h2:focus-visible {
    outline: 3px solid var(--focus);
    outline-offset: 2px;
  }
  .side-panel-actions {
    display: flex;
    flex-shrink: 0;
    gap: 0.35rem;
  }
  /* The same Close in every panel, Plan's too, whose keys are its own. */
  .side-panel-actions > :global(button) {
    min-height: 2.25rem;
    padding: 0 0.9rem;
    font-size: 0.82rem;
    font-weight: 600;
  }
  .side-panel-body:focus-visible {
    outline: 3px solid var(--focus);
    outline-offset: -2px;
  }
  .side-panel-body {
    flex: 1;
    overflow-y: auto;
    /* The page behind keeps its place when the panel's end is reached. */
    overscroll-behavior: contain;
    margin: 0.75rem;
    padding: 1rem 1rem 2rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--panel);
    box-shadow: var(--shadow-well);
  }
  /* On a phone the words get the width that the metal round them takes. */
  @media (max-width: 40rem) {
    header {
      padding-inline: 0.85rem;
    }
    /* For a thumb. */
    .side-panel-actions > :global(button) {
      min-height: 2.65rem;
      padding-inline: 1.1rem;
    }
    .side-panel-body {
      margin: 0;
      padding: 0.85rem 0.75rem 2rem;
      border: 0;
      border-radius: 0;
      box-shadow: none;
    }
  }
</style>
