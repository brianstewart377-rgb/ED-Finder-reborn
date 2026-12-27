// The rows of a list that a member puts in another order by hand: with the
// handle of a row (Grip.svelte) they drag it, or move it with the arrow keys,
// Home and End, or press it for Move up and Move down. While a row is dragged
// it stands where it would go; nothing is changed until it is dropped, and
// Escape puts it back.
//
//   const rows = createRowsByHand(() => ({ list, ids, onmove }));
//   <ol bind:this={list}>
//     {#each rows.order as id (id)}
//       <li data-row={id} class:dragging={rows.dragged === id}>
//         <Grip label={`Move ${name}`} {...rows.grip(id)} />
import { flushSync, onDestroy, tick } from 'svelte';

export type HandMoved = 'handle' | 'up' | 'down';

export type RowsByHand = Readonly<{
  list: HTMLElement | undefined;
  /** As they are kept; each row has its own on it as data-row. */
  ids: readonly string[];
  /** The places a row can go to, from the first to the last: all of them where
   *  this is left out. */
  places?: readonly number[];
  /** The order with one of them in another place, where the others do not just
   *  close up. */
  ordered?: (id: string, to: number) => readonly string[];
  /** Move it there, and say so. False: it stayed where it was. */
  onmove: (id: string, to: number) => boolean | void;
  /** An arrow key at the first or the last place. */
  onend?: (id: string, end: 'first' | 'last') => void;
}>;

/** So near the top or the bottom of what scrolls, it scrolls on. */
const EDGE = 48;

const without = (ids: readonly string[], id: string, to: number): string[] => {
  const rest = ids.filter((one) => one !== id);
  return [...rest.slice(0, to), id, ...rest.slice(to)];
};

/** What the list scrolls in: the nearest that does, or the page. */
function scroller(list: HTMLElement): HTMLElement {
  for (let one = list.parentElement; one; one = one.parentElement)
    if (
      one.scrollHeight > one.clientHeight &&
      /auto|scroll/u.test(getComputedStyle(one).overflowY)
    )
      return one;
  return document.documentElement;
}

export function createRowsByHand(of: () => RowsByHand) {
  let drag = $state<{ id: string; pointer: number; to: number } | null>(null);
  /** The row whose Move up and Move down show. */
  let open = $state<string | null>(null);
  /** The press that ends a drag is not one of the handle too. */
  let hasMoved = false;
  let [startY, lastY, frame] = [0, 0, 0];
  let scrolls: HTMLElement | null = null;

  const places = () => of().places ?? of().ids.map((_, at) => at);
  const order = $derived.by((): readonly string[] => {
    const { ids, ordered } = of();
    if (!drag || ids[drag.to] === drag.id) return ids;
    return (ordered ?? ((id, to) => without(ids, id, to)))(drag.id, drag.to);
  });
  const rowOf = (id: string): HTMLElement | null =>
    of().list?.querySelector(`:scope > [data-row="${CSS.escape(id)}"]`) ?? null;

  /** Where the middle of a row is on the screen, or will be once it is there:
   *  a row on its way to its new place counts as if it had arrived. */
  function middle(row: HTMLElement): number {
    const list = of().list!;
    const top =
      row.offsetParent === list
        ? row.offsetTop + list.clientTop
        : row.offsetTop - list.offsetTop;
    return (
      list.getBoundingClientRect().top +
      top -
      list.scrollTop +
      row.offsetHeight / 2
    );
  }

  /** It goes to the next place as the pointer passes the middle of the row
   *  there. One that stays where it is, is passed over. */
  function follow(y: number): void {
    for (let guard = 0; drag && guard <= order.length; guard += 1) {
      const free = places();
      const at = order.indexOf(drag.id);
      const beside = (to: number | undefined): HTMLElement | null =>
        to === undefined ? null : rowOf(order[to]);
      const [below, above] = [
        free.find((one) => one > at),
        free.findLast((one) => one < at),
      ];
      const [under, over] = [beside(below), beside(above)];
      const next =
        under && y > middle(under)
          ? below
          : over && y < middle(over)
            ? above
            : undefined;
      if (next === undefined) return;
      drag = { ...drag, to: next };
      flushSync();
    }
  }

  function scrollOn(): void {
    frame = 0;
    if (!drag || !scrolls) return;
    const page = scrolls === document.documentElement;
    const box = scrolls.getBoundingClientRect();
    const top = (page ? 0 : box.top) + EDGE;
    const bottom = (page ? window.innerHeight : box.bottom) - EDGE;
    const step =
      lastY < top
        ? -Math.ceil((top - lastY) / 4)
        : lastY > bottom
          ? Math.ceil((lastY - bottom) / 4)
          : 0;
    if (step) {
      scrolls.scrollTop += step;
      follow(lastY);
    }
    frame = requestAnimationFrame(scrollOn);
  }

  // The pointer is followed from the window and not from the handle: the row
  // goes to another place in the page as it is dragged, and a browser then
  // takes the pointer away from anything in it. Escape is heard before a panel
  // around it hears it, which would shut.
  const heard = {
    pointermove(event: PointerEvent): void {
      if (event.pointerId !== drag?.pointer) return;
      lastY = event.clientY;
      if (Math.abs(lastY - startY) > 4) hasMoved = true;
      if (hasMoved) follow(lastY);
    },
    pointerup(event: PointerEvent): void {
      if (event.pointerId !== drag?.pointer) return;
      const { id, to } = drag;
      stop();
      if (of().ids[to] !== id) move(id, to);
    },
    pointercancel(event: PointerEvent): void {
      if (event.pointerId === drag?.pointer) stop();
    },
    keydown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    },
  };
  const NAMES = Object.keys(heard) as (keyof typeof heard)[];

  function stop(): void {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    drag = scrolls = null;
    for (const name of NAMES)
      window.removeEventListener(name, heard[name] as EventListener, true);
    // The click comes straight after the end of a drag, if at all.
    if (hasMoved) setTimeout(() => (hasMoved = false), 0);
  }
  onDestroy(() => {
    if (drag) stop();
  });

  function start(event: PointerEvent, id: string): void {
    const { list } = of();
    if (
      drag ||
      !list ||
      !event.isPrimary ||
      (event.pointerType === 'mouse' && event.button !== 0)
    )
      return;
    drag = { id, pointer: event.pointerId, to: of().ids.indexOf(id) };
    hasMoved = false;
    startY = lastY = event.clientY;
    scrolls = scroller(list);
    for (const name of NAMES)
      window.addEventListener(name, heard[name] as EventListener, true);
    frame = requestAnimationFrame(scrollOn);
  }

  /** And the keyboard stays on what moved it, as long as that can go on. */
  function move(id: string, to: number, by: HandMoved = 'handle'): void {
    if (of().onmove(id, to) === false) return;
    void tick().then(() => {
      const row = rowOf(id);
      const pressed = row?.querySelector<HTMLElement>(`[data-moves="${by}"]`);
      const key = pressed?.matches(':disabled')
        ? row?.querySelector<HTMLElement>('[data-moves="handle"]')
        : pressed;
      if (key && document.activeElement !== key)
        key.focus({ preventScroll: true });
    });
  }

  function placeOf(id: string): { at: number; free: readonly number[] } {
    const free = places();
    return { at: free.indexOf(of().ids.indexOf(id)), free };
  }
  function by(id: string, step: -1 | 1): void {
    const { at, free } = placeOf(id);
    const to = at < 0 ? undefined : free[at + step];
    if (to !== undefined) move(id, to, step < 0 ? 'up' : 'down');
  }
  function key(event: KeyboardEvent, id: string): void {
    const { at, free } = placeOf(id);
    const last = free.length - 1;
    const steps: Record<string, number> = {
      ArrowUp: at - 1,
      ArrowDown: at + 1,
      Home: 0,
      End: last,
    };
    const to = steps[event.key];
    if (drag || to === undefined || at < 0) return;
    event.preventDefault();
    if (to === at || to < 0 || to > last)
      of().onend?.(
        id,
        event.key === 'ArrowUp' || event.key === 'Home' ? 'first' : 'last',
      );
    else move(id, free[to]);
  }

  return {
    /** The rows as they stand now, with the dragged one where it would go. */
    get order() {
      return order;
    },
    get dragged() {
      return drag?.id ?? null;
    },
    /** For the handle of a row. */
    grip: (id: string) => ({
      open: open === id,
      onpointerdown: (event: PointerEvent) => start(event, id),
      onkeydown: (event: KeyboardEvent) => key(event, id),
      onclick(): void {
        if (hasMoved) hasMoved = false;
        else open = open === id ? null : id;
      },
    }),
    /** Whether its Move up and Move down show, and what each needs. */
    isOpen: (id: string): boolean => open === id,
    up: (id: string) => ({
      'data-moves': 'up',
      disabled: placeOf(id).at < 1,
      onclick: () => by(id, -1),
    }),
    down(id: string) {
      const { at, free } = placeOf(id);
      return {
        'data-moves': 'down',
        disabled: at < 0 || at === free.length - 1,
        onclick: () => by(id, 1),
      };
    },
  };
}
