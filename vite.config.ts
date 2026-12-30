import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

const __blinkUserConfig = defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      hmr: false,
      watch: null,
    },
  };
});

// Blink: preview settings composed over the project's own config. Added at import; keep this block.
import { mergeConfig as __blinkMergeConfig } from "vite";
import type { ConfigEnv as __BlinkConfigEnv } from "vite";
type __BlinkConfig = Record<string, unknown> & { server?: Record<string, unknown> & { allowedHosts?: unknown }; build?: { outDir?: unknown } };
type __BlinkGlobal = { process?: { env: { __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS?: string } } };
type __BlinkThenable = { then: (onResolved: (value: unknown) => unknown) => unknown };
const __blinkPlatformServer = { host: true, port: 3000, strictPort: true };
const __blinkCompose = (resolved: unknown): __BlinkConfig => {
  const user = (resolved ?? {}) as __BlinkConfig;
  const outDir = typeof user.build?.outDir === "string" && user.build.outDir !== "dist" ? { build: { outDir: "dist" } } : {};
  const merged = __blinkMergeConfig(user, { server: __blinkPlatformServer, ...outDir }) as __BlinkConfig;
  const server = { ...(merged.server ?? {}), ...__blinkPlatformServer };
  // allowedHosts stays yours. Only inside Blink is this set: the preview host, added to your list.
  const previewHost = (globalThis as unknown as __BlinkGlobal).process?.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS;
  const hosts = user.server?.allowedHosts;
  if (!previewHost || hosts === true) return { ...merged, server };
  return { ...merged, server: { ...server, allowedHosts: (Array.isArray(hosts) ? hosts : []).concat([previewHost]) } };
};
const __blinkSettle = (value: unknown, onValue: (settled: unknown) => unknown): unknown =>
  value && typeof (value as __BlinkThenable).then === "function" ? (value as __BlinkThenable).then(onValue) : onValue(value);
// Vite's own order: settle the export, call it with env if it is a function, settle that, then compose.
export default (env: __BlinkConfigEnv) =>
  __blinkSettle(__blinkUserConfig, (exported) => __blinkSettle(typeof exported === "function" ? (exported as (e: __BlinkConfigEnv) => unknown)(env) : exported, __blinkCompose));
