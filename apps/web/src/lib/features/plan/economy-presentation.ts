import { figure } from '$lib/words/figures';
import type {
  EconomyItemV1,
  EconomyNoteV1,
  EconomyV1,
  PlanFacilityV1,
  PortEconomyV1,
} from '$lib/api';
import { ratingEconomyLabel } from '$lib/components/system-detail-format';

export interface EconomyWhySelection {
  siteId: string;
  economyName: string;
  ruleIds: string[];
}

/**
 * One fixed colour for each economy, used for the squares, the bars and the
 * economy names on every page. Each is the hue members know from Raven
 * Colonial's planner (Agriculture lime, Extraction red, High Tech cyan,
 * Industrial yellow, Military magenta, Refinery orange, Tourism purple,
 * Terraforming dark green, Colony grey, Service blue), so a member who uses
 * both reads them the same way. The values are ED-Finder's own, chosen for
 * the dark theme: each stays readable as text (4.5 to 1) on every surface.
 */
export const ECONOMY_COLOURS: Readonly<Record<string, string>> = {
  Agriculture: '#9be03c',
  Extraction: '#ff5a5f',
  'High Tech': '#2fd4ec',
  HighTech: '#2fd4ec',
  Industrial: '#f5cf2f',
  Military: '#f553c6',
  Refinery: '#ff9a33',
  Tourism: '#b07dff',
  Terraforming: '#2fa865',
  Colony: '#9a9a9a',
  Service: '#4f8bff',
  Contraband: '#4f8bff',
};

export function economyColour(name: string): string {
  return ECONOMY_COLOURS[name] ?? 'var(--text-muted, var(--muted, #a6acb4))';
}

/** The economy's name in words (`HighTech` → `High Tech`). */
export const economyWords = ratingEconomyLabel;

export const ECONOMY_CHANGE_THRESHOLD = 5;

export const CONTRIBUTION_LABELS: Record<EconomyItemV1['kind'], string> = {
  own: 'Own',
  strong_link: 'Strong link',
  passed_on_link: 'Passed on',
  planetary_port_link: 'Planetary port',
  weak_links: 'Weak link',
};

/** As many decimals as a strength in per cent is ever shown with. */
const DECIMALS = 6;

/** The rulebook's strength 1.0 is 100%; never normalise a port to 100%. */
export function economyPercent(strength: number): string {
  return `${figure(strength * 100, DECIMALS)}%`;
}

/** The most the game shows for one economy of a port, and so the most the
 * site sends: 999%. */
export const GAME_SHOWS_AT_MOST = 9.99;

/** What the game would show of a strength that comes to so much. */
export const asTheGameShows = (strength: number): number =>
  Math.min(strength, GAME_SHOWS_AT_MOST);

/** Beside a figure that stops there, and its parts that go on. */
export const stopsWords = (parts: number): string =>
  `The game shows no more than ${economyPercent(GAME_SHOWS_AT_MOST)}. The parts add up to ${economyPercent(parts)}.`;

/**
 * The strengths in a sentence of the engine's, which writes them as the
 * rulebook does, in per cent: "a 0.8 link becomes 1.2" is "an 80% link becomes
 * 120%". Only for a sentence whose decimals are all strengths.
 */
export const strengthsInPerCent = (sentence: string): string =>
  sentence
    .replace(/(?<![\w.])\d\.\d{1,2}(?!\.?\d|%)/gu, (strength) =>
      economyPercent(Number(strength)),
    )
    .replace(/\ba (?=8\d*%)/gu, 'an ');

/** The rules whose decimals are strengths. In the others a decimal is a
 * version, a share or a number of people. */
export const RULES_IN_STRENGTHS: ReadonlySet<string> = new Set([
  'RB-0009',
  'RB-0012',
  'RB-0013',
  'RB-0015',
  'RB-0016',
  'RB-0019',
  'RB-0028',
]);

/** A rule as a page says it. The guide's own words, its quote, stay as they
 * are in the guide. */
export function ruleSaid(rule: {
  id: string;
  title: string;
  statement: string;
}): { title: string; statement: string } {
  const said = RULES_IN_STRENGTHS.has(rule.id)
    ? strengthsInPerCent
    : (sentence: string) => sentence;
  return { title: said(rule.title), statement: said(rule.statement) };
}

/**
 * Where an economy's parts add up to more than the game shows, what they add
 * up to; null for every other. The figure stops at 999% as the game's does,
 * and the parts beside it would seem not to fit.
 */
export function pastWhatTheGameShows(
  economy: Pick<EconomyV1, 'strength' | 'items'>,
): number | null {
  if (economy.strength < GAME_SHOWS_AT_MOST - 1e-9) return null;
  const parts = economy.items.reduce((sum, item) => sum + item.value, 0);
  return parts > GAME_SHOWS_AT_MOST + 1e-9 ? parts : null;
}

export function economyTotal(economies: EconomyV1[]): number {
  return economies.reduce((total, economy) => total + economy.strength, 0);
}

/**
 * How an economy changes with the plan, in a few words: "Up 30 with
 * the whole plan built" beside its Built so far figure, "Up 30 from what is
 * built so far" beside its Whole plan built figure (the figures are per cent, so 40% to 70% is up 30). Nothing for a
 * change of 5 or less.
 */
export function economyChange(
  name: string,
  now: EconomyV1[],
  after: EconomyV1[],
  view: 'now' | 'after_plan' = 'now',
): string | null {
  const before = now.find((economy) => economy.name === name);
  const next = after.find((economy) => economy.name === name);
  if (!before && next) return 'Appears with the whole plan built';
  if (before && !next) return 'Disappears with the whole plan built';
  if (!before || !next) return null;
  const change = (next.strength - before.strength) * 100;
  // Ignore only floating point noise at the documented strict threshold.
  if (Math.abs(change) <= ECONOMY_CHANGE_THRESHOLD + 1e-9) return null;
  return `${change > 0 ? 'Up' : 'Down'} ${figure(Math.abs(change), DECIMALS)} ${view === 'now' ? 'with the whole plan built' : 'from what is built so far'}`;
}

/** Why a port's economies seldom add up to 100%. */
export const OWN_STRENGTH =
  'Each economy has its own strength. It is not a share of the port, so they can add up to more or less than 100%.';

export function economyRuleIds(
  name: string,
  now: EconomyV1[],
  after: EconomyV1[],
): string[] {
  return [
    ...new Set(
      [...now, ...after]
        .filter((economy) => economy.name === name)
        .flatMap((economy) => economy.items.flatMap((item) => item.rule_ids)),
    ),
  ];
}

/** What the thin bar under a port in System layout shows. */
export type PlanChartChoice = 'main' | 'all' | 'links' | 'none';

export const PLAN_CHART_CHOICES: readonly {
  value: PlanChartChoice;
  label: string;
}[] = [
  { value: 'main', label: 'Main ports' },
  { value: 'all', label: 'All ports' },
  { value: 'links', label: 'Market links' },
  { value: 'none', label: 'None' },
];

export function isPlanChartChoice(value: unknown): value is PlanChartChoice {
  return PLAN_CHART_CHOICES.some((choice) => choice.value === value);
}

/**
 * The economy a port is strongest in, then any other level with it, in the
 * engine's order. Nothing when the port has no economy.
 */
export function strongestEconomies(economies: readonly EconomyV1[]): string[] {
  const top = Math.max(0, ...economies.map((economy) => economy.strength));
  if (top <= 0) return [];
  return economies
    .filter((economy) => Math.abs(economy.strength - top) <= 1e-9)
    .map((economy) => economy.name);
}

/**
 * The economy a build is drawn in, with its words: a port's strongest, or the
 * one a facility gives out. None when there is none. `economies` are the
 * port's in the view the page shows.
 */
export function buildEconomy(
  facility: PlanFacilityV1 | undefined,
  economies: readonly EconomyV1[],
): { name: string; label: string } | null {
  if (facility?.is_port) {
    const [first, ...level] = strongestEconomies(economies);
    if (!first) return null;
    return {
      name: first,
      label: `${economyWords(first)} economy${level.length ? `, level with ${level.map(economyWords).join(' and ')}` : ''}`,
    };
  }
  return facility?.economy
    ? {
        name: facility.economy,
        label: `${economyWords(facility.economy)} economy`,
      }
    : null;
}

/** One block of a port's thin bar: its economy, its width and its words. */
export interface ChartSegment {
  name: string;
  /** Its part of the bar's width, from 0 to 1. */
  share: number;
  title: string;
}

/** A port's economies side by side, each as wide as its share of them all. */
export function economyShareSegments(
  economies: readonly EconomyV1[],
): ChartSegment[] {
  const shown = economies.filter((economy) => economy.strength > 0);
  const total = economyTotal(shown);
  return shown.map((economy) => ({
    name: economy.name,
    share: economy.strength / total,
    title: `${economyWords(economy.name)} ${economyPercent(economy.strength)}`,
  }));
}

/** Raven Colonial's idea: one strong link is drawn as wide as eight weak ones. */
export const STRONG_LINK_WIDTH = 8;

const STRONG_LINK_KINDS: ReadonlySet<EconomyItemV1['kind']> = new Set([
  'strong_link',
  'passed_on_link',
  'planetary_port_link',
]);

export interface MarketLinkCount {
  name: string;
  strong: number;
  weak: number;
}

/**
 * How many links each economy brings a port. Every strong, passed-on and
 * planetary-port item is one strong link; a weak-links item says how many
 * weak links it stands for.
 */
export function marketLinkCounts(
  economies: readonly EconomyV1[],
): MarketLinkCount[] {
  return economies
    .map((economy) => ({
      name: economy.name,
      strong: economy.items.filter((item) => STRONG_LINK_KINDS.has(item.kind))
        .length,
      weak: economy.items
        .filter((item) => item.kind === 'weak_links')
        .reduce(
          (total, item) => total + (item.count ?? item.source_site_ids.length),
          0,
        ),
    }))
    .filter((count) => count.strong + count.weak > 0);
}

/** A port's market links, widest first: strong ones count eight times. */
export function marketLinkSegments(
  economies: readonly EconomyV1[],
): ChartSegment[] {
  const counts = marketLinkCounts(economies);
  const width = (count: MarketLinkCount) =>
    count.strong * STRONG_LINK_WIDTH + count.weak;
  const total = counts.reduce((sum, count) => sum + width(count), 0);
  return counts
    .map((count) => ({
      name: count.name,
      share: width(count) / total,
      title: `${economyWords(count.name)}: strong ${count.strong}, weak ${count.weak}`,
    }))
    .sort((a, b) => b.share - a.share);
}

/** What the thin bar under one port shows for the chart chosen. */
export function portChart(
  port: PortEconomyV1 | undefined,
  choice: PlanChartChoice,
): ChartSegment[] {
  if (!port || choice === 'none') return [];
  if (choice === 'links') return marketLinkSegments(port.economies);
  if (choice === 'main' && port.role !== 'main') return [];
  return economyShareSegments(port.economies);
}

export interface UnknownFactLine {
  message: string;
  /** How many notes said it: one per body that lacks the fact. */
  count: number;
}

export interface GroupedEconomyNotes {
  /** Notes worth reading one by one, in the order the engine gave them. */
  listed: EconomyNoteV1[];
  /** The "this fact is not known" notes, each message once with a count. */
  unknown: UnknownFactLine[];
  /** How many "not known" notes there were before they were grouped. */
  unknownTotal: number;
}

/**
 * The engine says "volcanism is unknown" once for every body that lacks it,
 * so a system with eighteen such bodies gave dozens of near-identical lines.
 * The "unknown_" notes are grouped by message; every other note stays as it is.
 */
export function groupEconomyNotes(
  notes: readonly EconomyNoteV1[],
): GroupedEconomyNotes {
  const listed: EconomyNoteV1[] = [];
  const counts = new Map<string, number>();
  for (const engines of notes) {
    const note = { ...engines, message: strengthsInPerCent(engines.message) };
    if (note.code.startsWith('unknown_')) {
      counts.set(note.message, (counts.get(note.message) ?? 0) + 1);
    } else {
      listed.push(note);
    }
  }
  const unknown = [...counts].map(([message, count]) => ({ message, count }));
  return {
    listed,
    unknown,
    unknownTotal: unknown.reduce((total, line) => total + line.count, 0),
  };
}
