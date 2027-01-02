<script lang="ts">
  import { tick } from 'svelte';
  import { Lock, Pencil } from '@lucide/svelte';
  import PlanIcon from './PlanIcon.svelte';
  import { ALL } from './kept-free';
  import Term from '$lib/features/explore/Term.svelte';
  import {
    isTopmostPopout,
    registerPopout,
  } from '$lib/components/popout-stack';

  type Props = {
    label: string;
    kind: 'orbital' | 'surface';
    used: number;
    value: number | null;
    source?: 'predicted' | 'entered by you';
    prediction?: number | null;
    disabled?: boolean;
    hidden?: boolean;
    /** Says in words where a surface count comes from. Off in the body list,
     * where a small mark does (a pencil, or "about" for our guess): "What the marks
     * mean" says once what each is. */
    sourceWords?: boolean;
    onchange: (value: number | null) => void;
    /** How many of its free slots the member leaves empty (ALL: every one),
     * and what takes another number. */
    keep?: number;
    onkeep?: (count: number) => void;
  };
  let {
    label,
    kind,
    used,
    value,
    source = 'entered by you',
    prediction = null,
    disabled = false,
    hidden = false,
    sourceWords = false,
    onchange,
    keep = 0,
    onkeep,
  }: Props = $props();

  const SOURCE_WORDS = {
    predicted: 'our guess',
    'entered by you': 'entered by you',
  } as const;
  const id = $props.id();
  let open = $state(false);
  let draft = $state<number | null>(null);
  let editorLeft = $state(0);
  let editorTop = $state(0);
  let trigger: HTMLButtonElement;
  let editor = $state<HTMLDivElement>();
  let layer = $state(30);
  let container: HTMLDivElement;
  const overCapacity = $derived(value !== null && used > value);
  const slotLabel = $derived(kind === 'orbital' ? 'Orbital' : 'Surface');
  const showSource = $derived(
    kind === 'surface' && value !== null && !disabled,
  );
  const guessed = $derived(showSource && source === 'predicted');
  const free = $derived(value === null ? null : Math.max(0, value - used));
  // The most that can be told apart; the next step up is all of them.
  const most = $derived(Math.max(1, free ?? 1));
  const kept = $derived(keep >= most ? most : keep);
  const keepWords = $derived(
    kept === 0 ? 'none' : kept === most ? 'all' : `${kept}`,
  );
  /** As the box shows them: a guess is said in words, not by a sign for one. */
  const figures = $derived(
    guessed ? `${used} of about ${value}` : `${used}/${value ?? '?'}`,
  );
  /** The tooltip: the figures in words. */
  const said = $derived(
    disabled
      ? `${slotLabel} slots on ${label}: not available`
      : `${slotLabel} slots on ${label}: ${used} used, ${value ?? 'unknown'} total${overCapacity ? ', over capacity' : ''}${kept ? `, ${keepWords} left empty` : ''}`,
  );
  /** Its spoken name begins with the figures as the box shows them (WCAG
   * 2.5.3); where a guess comes from, or what is not known, comes after it. */
  const spoken = $derived(
    disabled
      ? `0 ${kind} slots on ${label}`
      : `${value === null ? used : figures} ${kind} slots used on ${label}${overCapacity ? ', over capacity' : ''}${kept ? `, ${keepWords} left empty` : ''}`,
  );
  const more = $derived(
    disabled
      ? 'not available'
      : free === null
        ? 'total unknown'
        : `${free} free`,
  );

  async function toggle() {
    if (disabled) return;
    if (open) {
      close();
      return;
    }
    draft = value;
    open = true;
    await tick();
    if (!editor) return;
    const anchor = trigger.getBoundingClientRect();
    const bounds = editor.getBoundingClientRect();
    editorLeft = Math.max(
      8,
      Math.min(
        anchor.right - bounds.width,
        window.innerWidth - bounds.width - 8,
      ),
    );
    editorTop = Math.max(
      8,
      Math.min(anchor.bottom + 6, window.innerHeight - bounds.height - 8),
    );
    editor?.focus();
  }

  function close() {
    open = false;
    trigger?.focus({ preventScroll: true });
  }

  function change(next: number | null) {
    draft = next === null ? prediction : Math.min(64, Math.max(0, next));
    onchange(next === null ? null : draft);
  }

  function keydown(event: KeyboardEvent) {
    if (hidden || !open || !editor || !isTopmostPopout(editor)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const controls = Array.from(
      editor.querySelectorAll<HTMLButtonElement>('button:not([disabled])'),
    );
    const first = controls[0];
    const last = controls.at(-1);
    const active = document.activeElement;
    if (active === editor || !editor.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  function pointerdown(event: PointerEvent) {
    if (
      open &&
      !hidden &&
      event.target instanceof Node &&
      !container.contains(event.target) &&
      // Switching task tabs retains the editor and its draft. The hidden
      // panel suspends these global handlers until System layout is shown.
      !(
        event.target instanceof Element &&
        event.target.closest('[role="tablist"][aria-label="Plan tasks"]')
      )
    ) {
      // Pointer users retain focus on the control they clicked outside.
      open = false;
    }
  }

  $effect(() => {
    if (!open || hidden || !editor) return;
    return registerPopout(editor, (value) => (layer = value));
  });
</script>

<svelte:window onkeydown={keydown} onpointerdown={pointerdown} />

<div class="slot-container" bind:this={container} {hidden} inert={hidden}>
  <!-- svelte-ignore a11y_role_supports_aria_props_implicit (aria-description is for every role: Svelte's list is older) -->
  <button
    bind:this={trigger}
    type="button"
    class="slot-box"
    data-slot-kind={kind}
    class:over-capacity={overCapacity && !disabled}
    {disabled}
    aria-label={spoken}
    aria-haspopup="dialog"
    aria-expanded={open}
    aria-controls={open ? `${id}-editor` : undefined}
    aria-describedby={showSource ? `${id}-source` : undefined}
    aria-description={showSource ? undefined : more}
    title={showSource ? `${said} (${SOURCE_WORDS[source]})` : said}
    data-slot-source={showSource ? source : undefined}
    onclick={toggle}
  >
    <PlanIcon {kind} />
    <strong>{disabled ? '0' : figures}</strong
    >{#if showSource && !guessed}<Pencil
        size={8}
        aria-hidden="true"
        class="slot-pencil"
      />{/if}
    {#if kept && !disabled}<Lock
        size={9}
        aria-hidden="true"
        class="slot-lock"
      />{/if}
    {#if overCapacity && !disabled}<span class="warning" aria-hidden="true"
        >!</span
      ><span class="slot-sr-only">Over capacity</span>{/if}
  </button>
  {#if showSource}<span
      class="slot-source"
      id={`${id}-source`}
      hidden={!sourceWords}>{SOURCE_WORDS[source]}</span
    >{/if}
  {#if open}
    <div
      bind:this={editor}
      class="slot-editor"
      style:z-index={layer}
      style:left={`${editorLeft}px`}
      style:top={`${editorTop}px`}
      id={`${id}-editor`}
      role="dialog"
      tabindex="-1"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-help`}
    >
      <p class="title" id={`${id}-title`}>{slotLabel} slots on {label}</p>
      <p id={`${id}-help`}>
        {#if guessed}Our guess. Check it in Architect Mode.
        {:else if value !== null && kind === 'surface'}Entered by you. Architect
          Mode shows the number.
        {:else}Set the number Architect Mode shows.{/if}
      </p>
      <div class="stepper">
        <button
          type="button"
          aria-label={`Decrease ${kind} slots`}
          disabled={draft === 0}
          onclick={() => change((draft ?? 1) - 1)}>−</button
        >
        <output aria-live="polite" aria-label={`${slotLabel} slot total`}
          >{draft ?? 'Unknown'}</output
        >
        <button
          type="button"
          aria-label={`Increase ${kind} slots`}
          disabled={draft === 64}
          onclick={() => change((draft ?? 0) + 1)}>+</button
        >
      </div>
      {#if onkeep && free !== 0}
        <div class="stepper keep" data-slot-keep>
          <span
            ><Term
              label="Leave empty"
              help="Plan's own suggestions will not build in these slots. You still can."
            /></span
          >
          <button
            type="button"
            aria-label={`Leave fewer ${kind} slots empty`}
            disabled={kept === 0}
            onclick={() => onkeep(kept - 1)}>−</button
          >
          <output
            aria-live="polite"
            aria-label={`${slotLabel} slots to leave empty`}
            >{keepWords[0].toUpperCase()}{keepWords.slice(1)}</output
          >
          <button
            type="button"
            aria-label={`Leave more ${kind} slots empty`}
            disabled={kept === most}
            onclick={() => onkeep(kept + 1 >= most ? ALL : kept + 1)}>+</button
          >
        </div>
      {/if}
      <div class="editor-actions">
        <button type="button" onclick={() => change(null)}
          >{prediction !== null ? 'Use our guess' : 'Unknown'}</button
        >
        <button type="button" onclick={close}>Done</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .slot-container {
    position: relative;
    flex: 0 0 auto;
  }
  .slot-source {
    display: block;
    color: var(--text-muted);
    font-size: 0.75rem;
    line-height: 1.2;
    text-align: center;
    white-space: nowrap;
  }
  /* Figures on the body's own line, not another key beside the "+": they light
     under the pointer. */
  :global(.plan-workspace) .slot-box {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.2rem;
    min-width: 2.2rem;
    min-height: 1.75rem;
    padding: 0 0.25rem;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    box-shadow: none;
    text-align: center;
    white-space: nowrap;
    font-size: 0.75rem;
  }
  :global(.plan-workspace)
    .slot-box:not(:disabled):is(
      :hover,
      :focus-visible,
      [aria-expanded='true']
    ) {
    border-color: var(--key-line-lit);
    background: var(--key-face);
  }
  :global(.plan-workspace) .slot-box:disabled {
    min-width: 0;
    opacity: 0.55;
  }
  .slot-box strong {
    font-size: inherit;
    font-variant-numeric: tabular-nums;
  }
  .slot-box :global(.slot-lock) {
    flex: none;
    color: var(--accent);
  }
  .slot-box :global(.slot-pencil) {
    flex: none;
    color: var(--text-muted);
  }
  :global(.plan-workspace) .slot-box.over-capacity {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
    background: color-mix(in srgb, var(--accent) 12%, var(--panel));
  }
  .warning {
    font-size: 0.75rem;
    font-weight: 650;
  }
  .slot-sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .slot-editor {
    position: fixed;
    z-index: 20;
    width: min(17rem, calc(100vw - 3rem));
    max-height: calc(100dvh - 1rem);
    overflow-y: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    padding: 0.9rem;
    background: var(--panel);
    background-image: var(--panel-gloss);
    box-shadow: var(--shadow-panel), var(--line-glow);
  }
  p {
    font-size: 0.8rem;
    line-height: 1.5;
    color: var(--text-muted);
  }
  .title {
    margin: 0;
    color: var(--text);
    font-size: 0.9rem;
    font-weight: 650;
  }
  .stepper,
  .editor-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .stepper button {
    min-width: 2.75rem;
    min-height: 2.75rem;
    font-size: 1.15rem;
  }
  .keep {
    margin-top: 0.6rem;
    padding-top: 0.6rem;
    border-top: 1px solid var(--line);
    font-size: 0.8rem;
  }
  .keep span {
    margin-right: auto;
  }
  .keep output {
    min-width: 2.2rem;
    text-align: center;
  }
  .stepper output {
    font-variant-numeric: tabular-nums;
  }
  .editor-actions {
    margin-top: 0.75rem;
  }
  .editor-actions button {
    min-height: 2.75rem;
    padding: 0.4rem 0.65rem;
    font-size: 0.85rem;
  }
</style>
