// A port as players last saw it in the game: the words for it, which port a
// finished step of a plan became, and how that stands beside the plan's own
// figures. Nothing here changes a plan.
import { figure, LANGUAGE } from '$lib/words/figures';
import { thisMinute } from '$lib/words/this-minute';
import type { HaulSite, SeenPort } from '$lib/api/client';
import { economyWords } from '$lib/features/plan/economy-presentation';
import { plainName } from '$lib/features/plan/haul-sites';
import type { PlannerSite } from '$lib/features/plan/model';

export const DOCK_THERE = 'Dock there once with EDMC running.';

/** "20 December", with the year where it is not this one. */
export function dayWords(
  time: string | null | undefined,
  now: Date = thisMinute(),
): string {
  const date = new Date(time ?? '');
  if (Number.isNaN(date.valueOf())) return '';
  return date.toLocaleDateString(LANGUAGE, {
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** "today", "yesterday", or the day. */
export function seenWords(
  time: string | null | undefined,
  now: Date = thisMinute(),
): string {
  const date = new Date(time ?? '');
  if (Number.isNaN(date.valueOf())) return '';
  const midnight = (one: Date) =>
    new Date(one.getFullYear(), one.getMonth(), one.getDate()).valueOf();
  const days = Math.round((midnight(now) - midnight(date)) / 86_400_000);
  if (days === 0) return 'today';
  return days === 1 ? 'yesterday' : dayWords(time, now);
}

/** When the figures were last known to stand: at the last docking, where they
 * are from one, as a port that changes gets a new day of its own. */
export function figuresSeen(
  port: Pick<SeenPort, 'economies_from' | 'economies_at' | 'docked_at'>,
): string | null {
  const last = port.economies_from === 'docking' ? port.docked_at : null;
  const said = port.economies_at ?? null;
  return last && (!said || Date.parse(last) > Date.parse(said)) ? last : said;
}

/** "155%". The game counts in whole per cents. */
export function shareWords(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** "Refinery 155%, Industrial 40%". Without figures only the main economy is
 * known for most ports: "Mainly Refinery. Also Industrial, Tourism". */
export function economiesWords(port: Pick<SeenPort, 'economies'>): string {
  if (port.economies.every((one) => typeof one.share === 'number'))
    return port.economies
      .map((one) => `${economyWords(one.name)} ${shareWords(one.share!)}`)
      .join(', ');
  const words = (ranked: boolean) =>
    port.economies
      .filter((one) => (typeof one.rank === 'number') === ranked)
      .map((one) => economyWords(one.name));
  const [main, second] = words(true);
  const front = main ? `Mainly ${main}${second ? `, then ${second}` : ''}` : '';
  const rest = words(false).join(', ');
  return [front, rest && `${front ? 'Also ' : ''}${rest}`]
    .filter(Boolean)
    .join('. ');
}

/** What "Seen 20 December" stands for, for the press on it. */
export function seenHelp(
  port: Pick<
    SeenPort,
    'economies_from' | 'economies_at' | 'last_seen_at' | 'docked_at'
  >,
): string {
  const last = dayWords(port.last_seen_at);
  const since = dayWords(port.economies_at);
  if (since && dayWords(figuresSeen(port)) !== since)
    return `The day a player last docked there. The figures have been these since ${since}.`;
  return [
    port.economies_from === 'docking'
      ? "The day a player's docking first showed these figures."
      : 'From the nightly galaxy file, which gives us no percentages.',
    last && last !== dayWords(port.economies_at)
      ? `The port was last reported on ${last}.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

const SERVICE_WORDS: Readonly<
  Record<NonNullable<SeenPort['services']>[number], string>
> = {
  shipyard: 'Shipyard',
  outfitting: 'Outfitting',
  vista_genomics: 'Vista Genomics',
  universal_cartographics: 'Universal Cartographics',
  system_colonisation: 'System Colonisation',
};

/** The services that matter to a builder; null where they are not known. */
export function serviceWords(port: Pick<SeenPort, 'services'>): string | null {
  if (!port.services) return null;
  return port.services.length
    ? port.services.map((one) => SERVICE_WORDS[one]).join(', ')
    : 'None of the five that matter to a builder';
}

/** "Pads: 5 large, 11 medium, 8 small", "Largest pad: medium", or null. */
export function padWords(
  port: Pick<SeenPort, 'pads' | 'largest_pad'>,
): string | null {
  if (port.pads) {
    const { large, medium, small } = port.pads;
    return `Pads: ${large} large, ${medium} medium, ${small} small`;
  }
  const size = { L: 'large', M: 'medium', S: 'small' } as const;
  return port.largest_pad ? `Largest pad: ${size[port.largest_pad]}` : null;
}

/** "1,234" under ten thousand, then "1.2 million". */
export function peopleWords(people: number): string {
  if (people < 10_000) return figure(people);
  return new Intl.NumberFormat(LANGUAGE, {
    notation: 'compact',
    compactDisplay: 'long',
    maximumSignificantDigits: people < 1_000_000 ? 3 : 2,
  }).format(people);
}

/**
 * The port a step of the plan became, or null. By the market number of the
 * member's own site where the port kept it: one on the surface does. One in
 * orbit gets a new number when it is finished, and is found by its name, which
 * both keep; so is a step the member never linked. Two ports of one name are
 * nobody's: a wrong port would be worse than none.
 */
export function portOfStep(
  step: Pick<PlannerSite, 'name'>,
  real: Pick<HaulSite, 'market_id' | 'site_name'> | null,
  ports: readonly SeenPort[],
): SeenPort | null {
  const finished = ports.filter((port) => !port.building);
  const same =
    real && finished.find((port) => port.market_id === String(real.market_id));
  if (same) return same;
  for (const name of [real?.site_name, step.name]) {
    const plain = plainName(name);
    if (!plain) continue;
    const named = finished.filter((port) => plainName(port.name) === plain);
    if (named.length === 1) return named[0];
    if (named.length > 1) return null;
  }
  return null;
}

export interface EconomyBeside {
  name: string;
  /** As in the game: 1.55 is 155%. Null: the port does not have it. */
  game: number | null;
  /** What the plan says for what is built so far. Null: it says none. */
  plan: number | null;
  /** The whole per cents the game has more (or less); 0 where they agree. */
  more: number;
}

/** Each economy in the game beside the plan's figure, the game's strongest
 * first and then what only the plan has. Null while the game's have no
 * figures. */
export function beside(
  port: Pick<SeenPort, 'economies'>,
  plan: readonly { name: string; strength: number }[],
): EconomyBeside[] | null {
  if (
    port.economies.length === 0 ||
    port.economies.some((one) => typeof one.share !== 'number')
  )
    return null;
  const whole = (value: number | null) => Math.round((value ?? 0) * 100);
  const planned = new Map(
    plan
      .filter((one) => whole(one.strength) > 0)
      .map((one) => [one.name, one.strength]),
  );
  const row = (name: string, game: number | null): EconomyBeside => {
    const said = planned.get(name) ?? null;
    return { name, game, plan: said, more: whole(game) - whole(said) };
  };
  const seen = port.economies.map((one) => row(one.name, one.share ?? null));
  const only = [...planned.keys()]
    .filter((name) => !port.economies.some((one) => one.name === name))
    .map((name) => row(name, null));
  return [...seen, ...only];
}

/** Whether the port's main economy is the plan's strongest, which is all that
 * can be said without figures. Null where either is not known. */
export function sameMain(
  port: Pick<SeenPort, 'economies'>,
  plan: readonly { name: string; strength: number }[],
): boolean | null {
  const main = port.economies.find((one) => one.rank === 1);
  const most = Math.max(0, ...plan.map((one) => one.strength));
  if (!main || most <= 0) return null;
  // Of two level economies either may be the one the game puts first.
  return plan.some((one) => one.name === main.name && one.strength === most);
}
