const esbuild = require('esbuild');

const watch = process.argv.includes('--watch');
const external = ['vscode', 'node:test', 'node:assert', 'node:assert/strict'];

const builds = [
  {
    entryPoints: ['src/extension.ts'],
    outfile: 'dist/extension.js',
    format: 'cjs',
    platform: 'node',
    target: 'node18',
    bundle: true,
    external,
    sourcemap: true,
  },
  {
    entryPoints: ['src/preview/server.ts'],
    outfile: 'dist/preview.js',
    format: 'cjs',
    platform: 'node',
    target: 'node18',
    bundle: true,
    external,
    sourcemap: true,
  },
  {
    entryPoints: ['test/**/*.test.ts'],
    outdir: 'dist/test',
    format: 'cjs',
    platform: 'node',
    target: 'node18',
    bundle: true,
    external,
    sourcemap: true,
    outbase: 'test',
  },
];

async function main() {
  if (watch) {
    const ctxs = await Promise.all(builds.map((b) => esbuild.context(b)));
    await Promise.all(ctxs.map((c) => c.watch()));
    return;
  }
  await Promise.all(builds.map((b) => esbuild.build(b)));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
