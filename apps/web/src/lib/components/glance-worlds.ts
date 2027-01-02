// The row of worlds at the top of a system's page: what each planet is, with its
// moons, and how much can be built there. Pure words and sums; SystemGlance.svelte
// draws them.
import type { BuildBody, SystemDetailBody } from '$lib/api/client';
import { lookOf } from '$lib/system-map/draw';
import type { MapNode } from '$lib/system-map/tree';
import { inARow } from '$lib/words/in-a-row';

export interface World {
  readonly node: MapNode;
  readonly landable: boolean;
  readonly life: boolean;
  /** Builds that fit on its ground; null where that is not known. */
  readonly builds: number | null;
  /** Its moons, and theirs, in the game's order. */
  readonly moons: readonly World[];
}

/** The bodies that stand by themselves, each once: a pair's two, not the pair. */
export function standing(nodes: readonly MapNode[]): MapNode[] {
  const all = nodes.flatMap((node) =>
    node.type === 'barycentre'
      ? standing([...node.members, ...node.children])
      : [node],
  );
  return all.filter(
    (node, at) => all.findIndex(({ id }) => id === node.id) === at,
  );
}

/** As the game numbers them: 1, 2, 3, ... 10, and a, b, c for moons. */
export const inGameOrder = (nodes: readonly MapNode[]): MapNode[] =>
  nodes.toSorted((one, other) =>
    one.short.localeCompare(other.short, 'en', { numeric: true }),
  );

const isLife = ({ signals }: Pick<SystemDetailBody, 'signals'>): boolean =>
  signals.some(
    ({ signalType, count }) => count > 0 && /biological/iu.test(signalType),
  );

export function worldOf(
  node: MapNode,
  bodies: readonly SystemDetailBody[],
  /** Where the API worked out how much fits on each body. */
  rooms: readonly BuildBody[] | null,
): World {
  const body = bodies.find((one) => one.bodyKey === node.id);
  const room = rooms?.find((one) => one.id === node.id);
  const landable = body?.isLandable === true;
  return {
    node,
    landable,
    life: (body ? isLife(body) : false) || room?.has_life === true,
    builds: room ? room.ground_slots : landable ? null : 0,
    moons: inGameOrder(standing(node.children)).flatMap((moon) => {
      const { moons, ...own } = worldOf(moon, bodies, rooms);
      return [{ ...own, moons: [] }, ...moons];
    }),
  };
}

/** What kind of world it is, in a word or two that fit under a small ball. */
export function kindOf(node: MapNode): string {
  const words = lookOf(node).words;
  if (node.type === 'star') return 'Star';
  if (/gas giant/iu.test(words)) return 'Gas giant';
  const short: readonly [RegExp, string][] = [
    [/^high metal/iu, 'High metal'],
    [/^metal.rich/iu, 'Metal rich'],
    [/^rocky ice/iu, 'Rocky ice'],
    [/^rocky/iu, 'Rocky'],
    [/^icy/iu, 'Icy'],
    [/^earth/iu, 'Earth-like'],
    [/^water world/iu, 'Water world'],
    [/^water giant/iu, 'Water giant'],
    [/^ammonia world/iu, 'Ammonia'],
  ];
  return short.find(([is]) => is.test(words))?.[1] ?? words;
}

/** A planet and its moons, all the builds their ground holds. Null where how much
 * fits is not known of one that can be landed on. */
export function buildsOf(world: World): number | null {
  const all = [world, ...world.moons].map((one) => one.builds);
  return all.includes(null)
    ? null
    : (all as number[]).reduce((sum, one) => sum + one, 0);
}

const places = (count: number): string =>
  `${count} ground ${count === 1 ? 'build' : 'builds'}`;

/** Under its name: "11 builds", "orbit only", "can land". */
export function roomWords(world: World): string {
  const builds = buildsOf(world);
  if (builds === null) return 'can land';
  return builds
    ? `${builds} ${builds === 1 ? 'build' : 'builds'}`
    : 'orbit only';
}

/** The whole of it, for who rests on it or hears it. */
export function worldWords(world: World): string {
  const { node, moons } = world;
  const all = [world, ...moons];
  const name = (one: World) => one.node.short;
  const room = all.filter((one) => one.builds);
  const life = all.filter((one) => one.life);
  const able = moons.filter((one) => one.landable).length;
  return [
    `${lookOf(node).words}${node.ringWords ? ` with ${/^rings?:?\\b|^\\d/u.test(node.ringWords) ? '' : 'an '}${node.ringWords}` : ''}`,
    ...(moons.length
      ? [
          `${moons.length} ${node.type === 'star' ? (moons.length === 1 ? 'body round it' : 'bodies round it') : moons.length === 1 ? 'moon' : 'moons'}, ${able === moons.length ? (able === 1 ? 'to land on' : 'all to land on') : able ? `${able} to land on` : 'none to land on'}`,
        ]
      : []),
    ...(room.length
      ? [
          `Room for ${inARow(room.map((one) => `${places(one.builds!)} on ${name(one)}`))}`,
        ]
      : world.builds === 0 && !able
        ? ['No ground to build on: orbit only']
        : []),
    ...(life.length ? [`Life on ${inARow(life.map(name))}`] : []),
  ].join('. ');
}
