/** For a list under a box that is typed in, which shuts when the box loses the focus:
 * a press in the list, on its words, its empty room or its scroll bar, leaves the
 * focus in the box. What can be chosen in it is pressed all the same. */
export function leavesFocus(list: HTMLElement): () => void {
  const press = (event: Event) => event.preventDefault();
  list.addEventListener('mousedown', press);
  return () => list.removeEventListener('mousedown', press);
}
