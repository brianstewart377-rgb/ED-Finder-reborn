export const INSPECT_TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'bodies', label: 'Bodies' },
  { value: 'stations', label: 'Stations' },
  { value: 'factions', label: 'Factions' },
] as const;

export type InspectTab = (typeof INSPECT_TABS)[number]['value'];

/** Only the names of the tabs belong in Inspect's URL state. */
export function parseInspectTab(value: string | null): InspectTab {
  return INSPECT_TABS.find((tab) => tab.value === value)?.value ?? 'overview';
}
