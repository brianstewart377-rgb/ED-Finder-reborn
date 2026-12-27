// System layout's key "View" as a member uses it: what it holds is there only
// while it is open.
import { fireEvent, screen, waitFor, within } from '@testing-library/svelte';

export const viewKey = () => screen.getByRole('button', { name: /^View\b/u });

/** Rows or columns, the names, the charts, and the way to the filter. */
export async function openView(): Promise<HTMLElement> {
  if (viewKey().getAttribute('aria-expanded') !== 'true')
    await fireEvent.click(viewKey());
  return screen.getByRole('group', { name: 'View' });
}

/** The filter's boxes: View, then "Filter bodies". */
export async function openFilter(): Promise<HTMLElement> {
  const open = screen.queryByRole('group', { name: 'Filter bodies' });
  if (open) return open;
  await fireEvent.click(
    within(await openView()).getByRole('button', { name: /^Filter bodies/u }),
  );
  return waitFor(() => screen.getByRole('group', { name: 'Filter bodies' }));
}
