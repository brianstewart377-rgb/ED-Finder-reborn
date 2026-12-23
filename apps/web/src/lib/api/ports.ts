// What the ports of a system really are, as players last saw them. Offered to
// the app through ./client, like everything in this folder.
import { parseId64, type Id64 } from '@ed-finder/api-client/id64';
import type { SystemPorts } from './generated/types.gen';
import { getSystemPorts as getPorts } from './generated/sdk.gen';

export type {
  SeenEconomy,
  SeenGood,
  SeenPort,
  SystemPorts,
} from './generated/types.gen';

/** The ports of any system, with nothing of a member's own. */
export const getSystemPorts = async (
  id64: Id64,
  signal?: AbortSignal,
): Promise<SystemPorts> => {
  const { data } = await getPorts({
    path: { system_id64: parseId64(id64) as unknown as number },
    throwOnError: true,
    signal,
  });
  return data;
};
