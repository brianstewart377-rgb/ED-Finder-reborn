import { mergeConfig } from 'vitest/config';

import site from './vite.config';
import { SharedByTime } from './vitest-share';

// GitHub runs the tests on more than one machine: `--shard=1/2 --config
// vitest.ci.config.ts`. All else is as everywhere (vite.config.ts).
export default mergeConfig(site, {
  test: { sequence: { sequencer: SharedByTime } },
});
