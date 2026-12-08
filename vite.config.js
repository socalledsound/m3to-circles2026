import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Ensures SuperSonic's self-hosted WebAssembly and AudioWorklet/Worker files
 * are synced into public/supersonic/ for both dev and production builds.
 */
function syncSuperSonicAssetsPlugin() {
  const filesToCopy = [
    [
      'node_modules/supersonic-scsynth/dist/workers/osc_in_worker.js',
      'public/supersonic/client-workers/osc_in_worker.js',
    ],
    [
      'node_modules/supersonic-scsynth/dist/workers/osc_out_log_sab_worker.js',
      'public/supersonic/client-workers/osc_out_log_sab_worker.js',
    ],
    [
      'node_modules/supersonic-scsynth-core/wasm/clockwork-scsynth.wasm',
      'public/supersonic/core/wasm/clockwork-scsynth.wasm',
    ],
    [
      'node_modules/supersonic-scsynth-core/workers/clockwork_audio_worklet.js',
      'public/supersonic/core/workers/clockwork_audio_worklet.js',
    ],
  ];

  const syncAssets = () => {
    for (const [srcRel, destRel] of filesToCopy) {
      const src = resolve(__dirname, srcRel);
      const dest = resolve(__dirname, destRel);
      if (!existsSync(src)) {
        throw new Error(`Missing SuperSonic runtime asset: ${src}`);
      }
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(src, dest);
    }
  };

  return {
    name: 'sync-supersonic-assets',
    buildStart() {
      syncAssets();
    },
    configureServer() {
      syncAssets();
    },
  };
}

const crossOriginIsolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  plugins: [syncSuperSonicAssetsPlugin()],
  server: {
    headers: crossOriginIsolationHeaders,
  },
  preview: {
    headers: crossOriginIsolationHeaders,
  },
});
