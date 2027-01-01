<script lang="ts">
  // A word with what it means beside it. It shows while the pointer is on the
  // word or on the explanation, and while the word has the keyboard's focus. A
  // tap or a click shows it, and a second one hides it; so does a tap anywhere
  // else, or Escape. It is drawn over everything else on the page, inside the
  // window's edges, so no box it sits in can cut it off.
  //
  // `of` names a word of the glossary (lib/words/glossary.ts), which has the
  // meaning of every word that means the same on every page. `help` is for what
  // only this place knows, such as a date or a hold; with both, it comes after.
  //
  // Never inside a <label> without `for`: the word is a button, and the label
  // would be that button's and no longer the box's. Put it beside the label.
  import { GLOSSARY, type WordId } from '$lib/words/glossary';
  import { floatBy } from './term-place';

  let {
    of,
    label,
    help,
  }:
    | { of: WordId; label?: string; help?: string }
    | { of?: undefined; label: string; help: string } = $props();

  const meaning = $derived(
    [of && GLOSSARY[of].says, help].filter(Boolean).join(' '),
  );

  const id = $props.id();
  let wrapper = $state<HTMLElement>();
  let word = $state<HTMLButtonElement>();
  let hovered = $state(false);
  let focused = $state(false);
  let pressed = $state(false);
  const open = $derived(hovered || focused || pressed);

  function shut(): void {
    hovered = focused = pressed = false;
  }
  // Just before a click the browser also says that the word got the focus and,
  // for a finger, that a pointer moved onto it. The click settles all three, or
  // the second tap could never hide the explanation.
  function click(): void {
    const again = pressed;
    shut();
    pressed = !again;
  }
  function leave(event: MouseEvent): void {
    // From the word onto its explanation, or back: still on it.
    if (
      event.relatedTarget instanceof Node &&
      wrapper?.contains(event.relatedTarget)
    )
      return;
    hovered = false;
  }

  $effect(() => {
    if (!open) return;
    const elsewhere = (event: Event): void => {
      if (!(event.target instanceof Node) || !wrapper?.contains(event.target))
        shut();
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // Only the explanation goes, not the panel the word may be in.
      event.stopPropagation();
      shut();
    };
    window.addEventListener('pointerdown', elsewhere, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', elsewhere, true);
      window.removeEventListener('keydown', escape, true);
    };
  });

  const float = floatBy(() => word);
</script>

<span class="term" bind:this={wrapper}>
  <button
    type="button"
    class="term-word"
    bind:this={word}
    aria-describedby={open ? `${id}-help` : undefined}
    aria-expanded={open}
    onclick={click}
    onmouseenter={() => (hovered = true)}
    onmouseleave={leave}
    onfocus={() => (focused = true)}
    onblur={() => (focused = pressed = false)}
    >{label ?? (of && GLOSSARY[of].word)}</button
  >{#if open}<!-- Its own padding reaches the word, so the pointer never leaves
         both on its way from one to the other. --><span
      class="term-help"
      id={`${id}-help`}
      role="tooltip"
      onmouseleave={leave}
      {@attach float}><span class="term-box cut-main">{meaning}</span></span
    >{/if}
</span>

<style>
  .term {
    display: inline;
  }
  .term-word {
    position: relative;
    display: inline;
    min-height: 0;
    margin: 0;
    padding: 0;
    border: 0;
    border-bottom: 1px dotted currentColor;
    border-radius: 0;
    background: none;
    color: inherit;
    font: inherit;
    letter-spacing: inherit;
    /* A button centres its words. These stand in a line of text, and wrap as it does. */
    text-align: inherit;
    text-transform: inherit;
    cursor: help;
  }
  .term-word:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  /* A phone has no pointer to find a dotted line with: a small "?" says the
     word can be tapped, and the tap may land a little beside it. The empty
     text after the slash keeps the "?" out of what a screen reader says. */
  @media (hover: none), (max-width: 40rem) {
    .term-word::after {
      content: '?';
      content: '?' / '';
      display: inline-block;
      width: 1.25em;
      margin-left: 0.3em;
      border: 1px solid currentColor;
      border-radius: 50%;
      /* Never a heading's own font: its lighter weight would be fetched for
         this one sign. */
      font-family: var(--font-sans);
      font-size: 0.7em;
      font-weight: 600;
      line-height: 1.15em;
      text-align: center;
      vertical-align: 0.15em;
    }
    .term-word::before {
      content: '';
      position: absolute;
      inset: -0.5rem -0.35rem;
    }
  }
  .term-help {
    position: fixed;
    inset: auto;
    z-index: 200;
    width: max-content;
    max-width: min(18rem, calc(100vw - 1rem));
    margin: 0;
    padding: 0.35rem 0;
    border: 0;
    overflow: visible;
    background: none;
  }
  .term-box {
    display: block;
    padding: 0.5rem 0.65rem;
    border: 1.5px solid var(--float-line);
    border-radius: var(--radius-main);
    background: var(--float-face);
    box-shadow: var(--shadow-panel);
    color: var(--text);
    font-size: 0.8rem;
    font-weight: 400;
    letter-spacing: normal;
    line-height: 1.45;
    text-align: left;
    text-transform: none;
    white-space: normal;
  }
</style>
