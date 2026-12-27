/**
 * Whether a body can be landed on, in words. Until 29 November 2022 a scan could
 * say that nobody can land on a planet with air, which is not so today where the
 * air is thin. The API says where it goes by today's rules and not by such a scan
 * (shared_contracts/landable.py); a page says so wherever it gives the fact.
 */
export interface Landing {
  readonly landable: boolean | null | undefined;
  readonly byTodaysRules?: boolean;
  /** When the body was last scanned. */
  readonly scannedAt?: string | null;
}

/** "2021", by the game's own clock; null where it is not on record. */
const yearOf = (when: string | null | undefined): string | null => {
  const at = when ? new Date(when) : null;
  return at && !Number.isNaN(at.getTime())
    ? String(at.getUTCFullYear())
    : null;
};

/** After the word "Landable". */
export function landingWords({
  landable,
  byTodaysRules,
  scannedAt,
}: Landing): string {
  if (landable == null) return 'Not known';
  if (!landable) return 'No';
  if (!byTodaysRules) return 'Yes';
  const year = yearOf(scannedAt);
  return `Yes, by today’s rules.${year ? ` Last scanned in ${year}.` : ''}`;
}

/** What to look out for before building there; null where the scan itself says
 * that it can be landed on. */
export function oldScanWords({
  byTodaysRules,
  scannedAt,
}: Landing): string | null {
  if (!byTodaysRules) return null;
  const year = yearOf(scannedAt);
  return `Landable by today’s rules. Its last scan${year ? `, from ${year},` : ''} is too old to say so: look before you build.`;
}
