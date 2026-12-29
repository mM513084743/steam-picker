// Compile only named, local experiments. Nothing here is bundled in Electron.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';

const [experiment = 'library', ...args] = process.argv.slice(2);
if (experiment === 'mcp') {
  await import('./lab-mcp/probe.mjs');
} else {
  if (
    ![
      'library',
      'rarity',
      'report',
      'almanac',
      'manifest',
      'proton',
      'saves',
      'vault',
      'restart',
      'relay',
      'explore',
      'workbench',
    ].includes(experiment)
  )
    throw Error('Unknown experiment');
  const output = await build({
    entryPoints: ['tests/lab/' + experiment + '.ts'],
    platform: 'node',
    packages: 'external',
    bundle: true,
    format: 'cjs',
    write: false,
  });
  const child = spawnSync(process.execPath, ['--expose-gc', '--input-type=commonjs', '-', ...args], {
    input: output.outputFiles[0].contents,
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
}
