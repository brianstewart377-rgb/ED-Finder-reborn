<script lang="ts">
  // "Go to": one box for every system and every page. With nothing typed it
  // offers the member's own systems and then the pages. Enter goes to the one
  // that is marked, a system's own page; Plan, Map and Search near here stand
  // beside it, and Tab reaches them.
  //
  // The keyboard stays in the box, which says which line is marked
  // (aria-activedescendant): up and down move the mark.
  import { tick, untrack } from 'svelte';
  import { createQuery, keepPreviousData } from '@tanstack/svelte-query';
  import { Search } from '@lucide/svelte';
  import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import {
    autocompleteSystems,
    type AutocompleteSystem,
  } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { auth } from '$lib/auth/auth';
  import { backCloses } from '$lib/components/back-closes';
  import CopyText from '$lib/components/CopyText.svelte';
  import { registerPopout } from '$lib/components/popout-stack';
  import {
    findNearHref,
    leftToBrowser,
    mapHref,
  } from '$lib/features/map/map-href';
  import { createMySystems } from '$lib/features/my-systems/my-systems.svelte';
  import { pagesFor, pagesMeant } from './pages';

  let { onclose }: { onclose: () => void } = $props();

  /** So few letters name no system yet. */
  const LETTERS = 2;
  const PAGES_MAX = 4;
  const FOUND_MAX = 8;

  interface Line {
    readonly key: string;
    readonly name: string;
    readonly note: string | null;
    readonly href: string;
    readonly system: AutocompleteSystem | null;
  }
  interface Group {
    readonly title: string;
    readonly lines: readonly Line[];
  }

  let box = $state<HTMLDialogElement>();
  let field = $state<HTMLInputElement>();
  let typed = $state('');
  /** Which line is marked, over all the groups. */
  let at = $state(0);
  /** Enter was pressed for these letters before their systems were there. */
  let hurried = $state<string | null>(null);

  const letters = $derived(typed.trim());
  const low = $derived(letters.toLocaleLowerCase());
  const asks = $derived(letters.length >= LETTERS);
  const found = createQuery(() => ({
    queryKey: queryKeys.autocomplete(low),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      autocompleteSystems(letters, signal),
    enabled: asks,
    staleTime: 60_000,
    // Those of the letters before stay meanwhile, where they still fit, so that
    // the list does not come and go with each letter.
    placeholderData: keepPreviousData,
  }));
  const mine = createMySystems();

  const systemLine = (
    system: AutocompleteSystem,
    note: string | null = null,
  ): Line => ({
    key: `system-${system.id64}`,
    name: system.name,
    note,
    href: `/system?system=${system.id64}`,
    system,
  });
  const groups = $derived.by((): Group[] => {
    // All at once: their own systems would push the pages down as they came.
    if (!letters && mine.waiting) return [];
    const own = mine.groups.map(({ title, systems }) => ({
      title,
      lines: systems
        .filter(({ system }) => system.name.toLocaleLowerCase().includes(low))
        .map(({ system, note }) => systemLine(system, note)),
    }));
    const pages = {
      title: 'Pages',
      lines: pagesMeant(
        pagesFor({
          member: $auth.authenticated,
          owner: $auth.user?.is_owner === true,
        }),
        letters,
      )
        // On Haul itself Where to buy is a key at the top.
        .filter(
          ({ href }) =>
            page.url.pathname !== '/build/haul' || !href.includes('buy='),
        )
        .slice(0, letters ? PAGES_MAX : undefined)
        .map(({ name, href }) => ({
          key: href,
          name,
          note: null,
          href,
          system: null,
        })),
    };
    const known = own.flatMap(({ lines }) => lines.map(({ key }) => key));
    const others = {
      title: own.some(({ lines }) => lines.length)
        ? 'Other systems'
        : 'Systems',
      lines: (asks ? (found.data?.results ?? []) : [])
        .filter(
          ({ name }) =>
            !found.isPlaceholderData || name.toLocaleLowerCase().includes(low),
        )
        .map((system) => systemLine(system))
        .filter(({ key }) => !known.includes(key))
        .slice(0, FOUND_MAX),
    };
    return (letters ? [pages, ...own, others] : [...own, pages]).filter(
      ({ lines }) => lines.length,
    );
  });
  const lines = $derived(groups.flatMap((group) => group.lines));
  const marked = $derived(lines[Math.min(at, lines.length - 1)] ?? null);
  const looking = $derived(
    asks && (found.isPending || found.isPlaceholderData),
  );

  /** One the site has found, and not of the member's own. */
  const isOther = (line: Line): boolean =>
    line.system !== null &&
    !mine.systems.some(({ id64 }) => id64 === line.system?.id64);

  const uid = $props.id();
  const idOf = (line: Line) => `${uid}-${line.key}`;

  $effect(() => {
    const dialog = box;
    if (!dialog) return;
    dialog.showModal();
    field?.focus();
    // On top of a side panel, for whoever asks what Escape is for.
    const unregister = registerPopout(dialog);
    // It covers a phone's screen, where Back shuts it.
    const uncover = backCloses(dialog, () => onclose());
    return () => {
      uncover();
      unregister();
    };
  });
  // At a desk Back is for the page, and the box is not left over another one.
  afterNavigate(({ type }) => {
    if (type === 'popstate') onclose();
  });

  /** A press that opens a new tab leaves the box where it is. For any other the
   * box shuts once the way there has begun, a moment later: shut before that,
   * it would give back its own step in the history (backCloses) just as the
   * page takes a new one, and undo that. */
  let going = false;
  const pressed = (event: MouseEvent): void => {
    if (!leftToBrowser(event)) going = true;
  };
  beforeNavigate(() => {
    if (going) onclose();
  });
  function go(href: string): void {
    onclose();
    void goto(resolve(href as '/'));
  }

  // The letters whose systems were waited for have them now: the one of just
  // that name, or else the first.
  $effect(() => {
    if (hurried === null || hurried !== low || looking) return;
    untrack(() => {
      hurried = null;
      const line =
        lines.find(({ name }) => name.toLocaleLowerCase() === low) ?? lines[0];
      if (line) go(line.href);
    });
  });

  function mark(next: number): void {
    at = next;
    void tick().then(() => {
      if (marked)
        document
          .getElementById(idOf(marked))
          ?.scrollIntoView?.({ block: 'nearest' });
    });
  }

  function keydown(event: KeyboardEvent): void {
    const { length } = lines;
    const now = Math.min(at, length - 1);
    if (event.key === 'ArrowDown' && length) mark((now + 1) % length);
    else if (event.key === 'ArrowUp' && length)
      mark((now + length - 1) % length);
    else if (event.key === 'Enter' && !event.isComposing) {
      // A system of the letters before may not be the one that is meant: the
      // answer for these is waited for.
      if (looking && (!marked || isOther(marked))) hurried = low;
      else if (marked) go(marked.href);
    } else return;
    event.preventDefault();
  }

  const ways = (system: AutocompleteSystem) => [
    { name: 'Plan', href: `/build/plan?system=${system.id64}` },
    { name: 'Map', href: mapHref(system.id64) },
    { name: 'Search near here', href: findNearHref(system.id64, null) },
  ];
</script>

<dialog
  bind:this={box}
  class="go-to-box cut-main"
  closedby="any"
  aria-label="Go to a system or a page"
  data-testid="go-to-box"
  {onclose}
  onkeydown={(event) => {
    if (event.key !== 'Escape') return;
    // This one only, and not the panel under it too.
    event.preventDefault();
    box?.close();
  }}
  onclick={(event) => {
    // Beside it, in a browser that does not know closedby.
    if (event.target === box) box?.close();
  }}
>
  <div class="inside">
    <div class="asked">
      <Search size={20} aria-hidden="true" />
      <input
        bind:this={field}
        type="text"
        bind:value={typed}
        oninput={() => {
          at = 0;
          hurried = null;
        }}
        onkeydown={keydown}
        placeholder="A system or a page"
        aria-label="A system or a page"
        role="combobox"
        aria-haspopup="grid"
        aria-autocomplete="list"
        aria-expanded={lines.length > 0}
        aria-controls={`${uid}-lines`}
        aria-activedescendant={marked ? idOf(marked) : undefined}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        enterkeyhint="go"
      />
      <button type="button" class="shut" onclick={() => box?.close()}
        >Close</button
      >
    </div>
    <div id={`${uid}-lines`} class="lines" role="grid" aria-label="Where to go">
      {#each groups as group (group.title)}
        <div role="rowgroup" aria-label={group.title}>
          <p aria-hidden="true">{group.title}</p>
          {#each group.lines as line (line.key)}
            {@const on = line === marked}
            <div class="line" class:on role="row">
              <div
                id={idOf(line)}
                class="name"
                role="gridcell"
                aria-selected={on}
              >
                <a
                  href={resolve(line.href as '/')}
                  tabindex="-1"
                  onclick={pressed}
                  ><span>{line.name}</span>{#if line.note}<small
                      >{line.note}</small
                    >{/if}</a
                >
              </div>
              {#if line.system}
                <div class="ways" role="gridcell">
                  {#each ways(line.system) as way (way.name)}
                    <a
                      href={resolve(way.href as '/')}
                      tabindex={on ? 0 : -1}
                      aria-label={`${way.name}: ${line.name}`}
                      onclick={pressed}>{way.name}</a
                    >
                  {/each}
                  <CopyText text={line.name} />
                </div>
              {/if}
            </div>
          {/each}
        </div>
      {/each}
    </div>
    <p class="said" role="status">
      {looking || (!letters && mine.waiting)
        ? 'Looking…'
        : asks && found.isError
          ? 'The systems could not be read just now.'
          : letters && !lines.length
            ? asks
              ? 'Nothing by that name.'
              : 'One more letter for a system.'
            : ''}
    </p>
  </div>
</dialog>

<style>
  .go-to-box {
    width: min(40rem, calc(100% - 1rem));
    max-width: none;
    max-height: none;
    margin: min(12dvh, 7rem) auto auto;
    padding: 0;
    border: 1.5px solid var(--float-line);
    border-radius: var(--radius-float);
    background: var(--float-face);
    box-shadow: var(--shadow-panel);
    color: var(--text);
    overflow: hidden;
  }
  .go-to-box::backdrop {
    background: var(--bg-void);
    opacity: 0.55;
  }
  .asked {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    padding: 0.6rem 0.8rem 0.6rem 1rem;
    border-bottom: 1px solid var(--line);
    color: var(--text-muted);
  }
  input {
    flex: 1;
    min-width: 0;
    min-height: 2.6rem;
    padding: 0;
    border: 0;
    outline: none;
    background: none;
    color: var(--text);
    font-size: 1.15rem;
  }
  /* The field is the whole top of the box, which the cursor shows; a frame
     round it would be the box's own. */
  .asked:has(input:focus-visible) {
    box-shadow: inset 0 -2px 0 var(--focus);
  }
  .shut {
    flex: none;
    min-height: 2.25rem;
    padding: 0 0.7rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    font: inherit;
    font-size: 0.85rem;
    cursor: pointer;
  }
  .lines {
    max-height: min(60dvh, 32rem);
    overflow: auto;
    overscroll-behavior: contain;
    padding: 0 0.4rem;
  }
  .lines:has(.line) {
    padding-block: 0.3rem 0.5rem;
  }
  p {
    margin: 0;
    padding: 0.55rem 0.7rem 0.15rem;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .said {
    padding: 0.7rem 1.1rem 0.9rem;
    font-size: 0.88rem;
  }
  .said:empty {
    display: none;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    border-radius: var(--radius-sm);
  }
  .line:hover {
    background: var(--panel-raised);
  }
  .line.on {
    background: var(--neon-soft);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .name {
    flex: 1 1 12rem;
    min-width: 0;
  }
  .name a {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 1rem;
    min-height: 2.6rem;
    padding: 0.3rem 0.7rem;
    color: var(--text);
    text-decoration: none;
    overflow-wrap: anywhere;
  }
  small {
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  /* Of the marked line, of the one under the pointer, and of the one the
     keyboard is on. */
  .ways {
    display: none;
    flex: none;
    align-items: center;
    gap: 0.35rem;
    padding: 0.2rem 0.5rem 0.2rem 0.7rem;
  }
  .line:is(.on, :hover, :focus-within) .ways {
    display: flex;
  }
  .ways a {
    display: grid;
    place-items: center;
    min-height: 2.1rem;
    padding: 0 0.65rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
    background: var(--panel-raised);
    color: var(--text);
    font-size: 0.8rem;
    text-decoration: none;
    white-space: nowrap;
  }
  .ways a:hover,
  .shut:hover {
    border-color: var(--accent);
    color: var(--text);
  }
  a:focus-visible,
  .shut:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -1px;
  }
  /* A finger has nothing to point with: every system has its Plan key, and
     the marked one the rest too. */
  @media (hover: none) {
    .line:hover:not(.on) {
      background: none;
    }
    .line .ways {
      display: flex;
    }
    .line:not(.on) .ways > :global(:not(:first-child)) {
      display: none;
    }
  }
</style>
