import * as esbuild from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');
const mediaSource = path.join(root, 'media');
const mediaTarget = path.join(dist, 'media');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const shared = {
  bundle: true,
  sourcemap: true,
  logLevel: 'info',
  absWorkingDir: root,
};

/** @type {import('esbuild').BuildOptions[]} */
const builds = [
  {
    ...shared,
    entryPoints: [path.join(root, 'src', 'extension.ts')],
    outfile: path.join(dist, 'extension.js'),
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['vscode'],
  },
  {
    ...shared,
    entryPoints: [path.join(root, 'src', 'ui', 'webview', 'palette.ts')],
    outfile: path.join(dist, 'webview', 'palette.js'),
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
  },
  {
    ...shared,
    entryPoints: [path.join(root, 'src', 'ui', 'webview', 'perspective.ts')],
    outfile: path.join(dist, 'webview', 'perspective.js'),
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
  },
  {
    ...shared,
    entryPoints: [path.join(root, 'src', 'ui', 'webview', 'find-runs.ts')],
    outfile: path.join(dist, 'webview', 'find-runs.js'),
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
  },
];

async function copyMedia() {
  await mkdir(mediaTarget, { recursive: true });
  await cp(mediaSource, mediaTarget, { recursive: true, force: true });
}

if (watch) {
  await mkdir(dist, { recursive: true });
  await copyMedia();
  const contexts = await Promise.all(builds.map((options) => esbuild.context(options)));
  await Promise.all(contexts.map((context) => context.watch()));
  console.log('[esbuild] watching extension and webview bundles');
} else {
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await copyMedia();
  await Promise.all(builds.map((options) => esbuild.build(options)));
  console.log('[esbuild] build complete');
}
