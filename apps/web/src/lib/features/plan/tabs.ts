/** What the Plan page's address says beside the system: `?tab=build-order` is
 * the Build order panel open. (It was a tab once: old links still open it.) */
export type PlanTab = 'system-layout' | 'build-order';

/** Unknown or repeated values cannot select a task. The default needs no URL state. */
export function readPlanTab(params: URLSearchParams): PlanTab {
  const values = params.getAll('tab');
  return values.length === 1 && values[0] === 'build-order'
    ? 'build-order'
    : 'system-layout';
}

export function planTabUrl(source: URL, tab: PlanTab): URL {
  const url = new URL(source);
  url.searchParams.delete('tab');
  if (tab === 'build-order') url.searchParams.set('tab', tab);
  return url;
}
