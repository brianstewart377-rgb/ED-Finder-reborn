// "Filter bodies" in System layout: which rows of the body tree to show, by
// the body features the page knows and by whether a body has builds on it.
// A feature counts here exactly when its body's row shows its mark (the
// letters L, ◎, G, B, V, T and A in SystemPane), so a tick and a letter
// never disagree. Tidal locking has no letter; it comes from the system's
// economy facts. A belt is not a body: it has none of these features.
import type { PlanSystemBodyV1 } from '$lib/api';
import type { PlannerLocation } from './locations';

export type BodyFeature =
  | 'landable'
  | 'rings'
  | 'biological'
  | 'geological'
  | 'volcanism'
  | 'terraformable'
  | 'tidally_locked'
  | 'atmosphere';

/** Whether the ticked features pick the bodies to show, or the ones to hide. */
export type FeatureMatch = 'including' | 'excluding';

/** A body's text field says it has the feature: not empty and not "No …". */
function says(value: string | null | undefined, none: string): boolean {
  return !!value && value.toLowerCase() !== none;
}

export const BODY_FEATURES: readonly {
  key: BodyFeature;
  label: string;
  has: (body: PlanSystemBodyV1) => boolean;
}[] = [
  {
    key: 'landable',
    label: 'Landable',
    has: (body) => body.is_landable === true,
  },
  { key: 'rings', label: 'Rings', has: (body) => body.has_rings },
  {
    key: 'biological',
    label: 'Biological signals',
    has: (body) => body.biological_signals > 0,
  },
  {
    key: 'geological',
    label: 'Geological signals',
    has: (body) => body.geological_signals > 0,
  },
  {
    key: 'volcanism',
    label: 'Volcanism',
    has: (body) => says(body.volcanism, 'no volcanism'),
  },
  {
    key: 'terraformable',
    label: 'Terraformable',
    has: (body) => says(body.terraforming_state, 'not terraformable'),
  },
  {
    key: 'tidally_locked',
    label: 'Tidally locked',
    has: (body) => body.tidally_locked === true,
  },
  {
    key: 'atmosphere',
    label: 'Atmosphere',
    has: (body) => says(body.atmosphere, 'no atmosphere'),
  },
];

export function hasBodyFeature(
  location: PlannerLocation,
  feature: BodyFeature,
): boolean {
  const body = location.body;
  if (!body) return false;
  return BODY_FEATURES.find((item) => item.key === feature)?.has(body) ?? false;
}

export interface BodyFilter {
  features: readonly BodyFeature[];
  match: FeatureMatch;
  hideEmpty: boolean;
}

export const NO_BODY_FILTER: BodyFilter = {
  features: [],
  match: 'including',
  hideEmpty: false,
};

/** The ticked features as this browser keeps them, and as they are read back:
 * in the order of the boxes, and without a feature that is no more. */
export const keepTicks = (
  match: FeatureMatch,
  features: readonly BodyFeature[],
): string => `${match}:${features.join(',')}`;
export function readTicks(kept: string): Omit<BodyFilter, 'hideEmpty'> {
  const [match, features = ''] = kept.split(':');
  const ticked = features.split(',');
  return {
    match: match === 'excluding' ? 'excluding' : 'including',
    features: BODY_FEATURES.map(({ key }) => key).filter((key) =>
      ticked.includes(key),
    ),
  };
}

/** Whether a body passes the ticked features. */
export function matchesFeatures(
  location: PlannerLocation,
  features: readonly BodyFeature[],
  match: FeatureMatch,
): boolean {
  if (!features.length) return true;
  return match === 'including'
    ? features.every((feature) => hasBodyFeature(location, feature))
    : !features.some((feature) => hasBodyFeature(location, feature));
}

/**
 * The rows of the body tree to show. With no feature ticked the tree keeps
 * its shape: hiding empty bodies keeps a body whose moon has a build, so the
 * moon still hangs from it. With a feature ticked the matching bodies are
 * listed flat, as Raven Colonial does: a body that is left out still lets its
 * moons show, and they would otherwise hang from the wrong body.
 */
export function filterBodyTree<T extends PlannerLocation & { depth: number }>(
  tree: readonly T[],
  filter: BodyFilter,
  hasBuilds: (ref: string) => boolean,
): T[] {
  if (filter.features.length)
    return tree
      .filter(
        (location) =>
          matchesFeatures(location, filter.features, filter.match) &&
          (!filter.hideEmpty || hasBuilds(location.body_ref)),
      )
      .map((location) => ({ ...location, depth: 0 }));
  if (!filter.hideEmpty) return [...tree];
  return tree.filter((location, at) => {
    if (hasBuilds(location.body_ref)) return true;
    // In the flattened tree a body's moons follow it, one level deeper.
    for (
      let next = at + 1;
      next < tree.length && tree[next].depth > location.depth;
      next++
    )
      if (hasBuilds(tree[next].body_ref)) return true;
    return false;
  });
}
