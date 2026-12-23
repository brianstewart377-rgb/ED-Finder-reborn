import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

import { galaxyMapWorkerFilesPlugin } from './vite.galaxy-map-files.ts';

const apiTarget = process.env.VITE_DEV_API_TARGET ?? 'http://127.0.0.1:8002';
const backendProxy = {
  '^/api(?:$|[/?])': apiTarget,
  '^/openapi\\.json(?:\\?.*)?$': apiTarget,
  '^/s/\\d+(?:\\?.*)?$': apiTarget,
};

export default defineConfig({
  plugins: [galaxyMapWorkerFilesPlugin(), tailwindcss(), sveltekit()],
  resolve: {
    conditions: ['browser'],
    alias: [
      {
        // Only the icons the site uses, not the package's 1,900: src/lib/icons.ts.
        find: /^@lucide\/svelte$/,
        replacement: new URL('./src/lib/icons.ts', import.meta.url).pathname,
      },
    ],
  },
  server: { proxy: backendProxy },
  preview: { proxy: backendProxy },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    setupFiles: ['./vitest-setup.ts'],
  },
});
