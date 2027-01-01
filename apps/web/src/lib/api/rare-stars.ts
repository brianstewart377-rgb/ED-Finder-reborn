// The rare stars and earth-like worlds round a place, for the map's Exploring view.
// Offered to the app through ./client, like everything here.
import { getRareStars as getRareStarsCall } from './generated/sdk.gen';

export type { RareStars, RareSystem } from './generated/types.gen';

export const getRareStars = async (
  { x, y, z }: Readonly<{ x: number; y: number; z: number }>,
  signal?: AbortSignal,
) =>
  (
    await getRareStarsCall({
      query: { x, y, z },
      throwOnError: true,
      signal,
    })
  ).data;
