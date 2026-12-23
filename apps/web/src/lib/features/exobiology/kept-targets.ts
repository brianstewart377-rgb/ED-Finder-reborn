/**
 * The Exobiology page's targets, handed to the Map page when the member presses
 * Show on map (`$lib/galaxy-map/handed-over.ts`), as Haul hands over where to
 * buy (`../haul/kept-stations.ts`).
 */
import type { TargetsOnMap } from '$lib/galaxy-map/exo-targets';
import {
  all,
  fields,
  handedOver,
  named,
  placed,
  text,
} from '$lib/galaxy-map/handed-over';

export type KeptTargets = Readonly<{
  /** The account that asked. */
  account: string;
  shown: TargetsOnMap;
}>;

/** In the map's address, where Haul has the number of a search. */
export const TARGETS_ON_MAP = 'targets';

function isKept(value: unknown): value is KeptTargets {
  if (!fields(value) || !text(value.account)) return false;
  const { shown } = value;
  return (
    fields(shown) &&
    text(shown.lookingFor) &&
    typeof shown.ordered === 'boolean' &&
    named(shown.start) &&
    placed(shown.places) &&
    all(shown.targets, (one) => named(one) && text(one.way) && text(one.what))
  );
}

export const {
  keep: keepTargets,
  kept: keptTargets,
  take: takeTargets,
  forget: forgetTargets,
  reload: reloadTargets,
} = handedOver('ed-finder:targets-for-map:v1', isKept);
