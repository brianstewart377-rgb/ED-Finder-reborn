/**
 * A small box over the page, or a menu, shuts when something elsewhere is pressed or
 * gets the focus, and at Escape, which gives the focus back to its key and shuts
 * nothing else. The one way for all of them:
 *
 *   $effect(() => {
 *     if (open) return shutsElsewhere({ inside: () => all, by: () => key, onclose });
 *   });
 *
 * A press on the words of the box gives the focus to the nearest thing around it that
 * can have it, the whole page as a rule. That is not elsewhere: the box stays.
 */
export function shutsElsewhere({
  inside,
  by,
  onclose,
}: {
  /** The key and the box: what is pressed in here leaves it open. */
  inside: () => HTMLElement | undefined;
  /** The key it belongs to. */
  by: () => HTMLElement | undefined;
  onclose: () => void;
}): () => void {
  const isIn = ({ target }: Event): boolean =>
    target instanceof Node && inside()?.contains(target) === true;
  const pressed = (event: Event): void => {
    if (!isIn(event)) onclose();
  };
  const focused = (event: Event): void => {
    const all = inside();
    const isAround =
      event.target instanceof Node && !!all && event.target.contains(all);
    if (!isIn(event) && !isAround) onclose();
  };
  const escape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    // Only this goes, not the panel it may be in.
    event.stopPropagation();
    onclose();
    by()?.focus();
  };
  window.addEventListener('pointerdown', pressed, true);
  window.addEventListener('focusin', focused, true);
  window.addEventListener('keydown', escape, true);
  return () => {
    window.removeEventListener('pointerdown', pressed, true);
    window.removeEventListener('focusin', focused, true);
    window.removeEventListener('keydown', escape, true);
  };
}
