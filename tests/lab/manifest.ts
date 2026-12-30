import assert from 'node:assert/strict';
import { refreshManifest } from '../../src/lab/saves/manifestCache';
import { planLocations } from '../../src/lab/saves/paths';

// Explicit online schema check. Never run from the app, CI or offline tests.
async function run() {
  const { cache } = await refreshManifest(fetch);
  assert(cache.games.size > 100);
  const games = [...cache.games.values()];
  const applicable = (platform: 'windows' | 'linux' | 'proton') =>
    games.filter(
      (game) =>
        planLocations(game, { name: 'Test', platform, account: 1000, osUser: 'Player', installDir: 'Game' })
          .locations.length,
    ).length;
  console.log({
    size: cache.size,
    sha256: cache.digest,
    steamIds: games.length,
    withSaveRules: games.filter((g) => g.rules.length).length,
    ambiguous: games.filter((g) => g.ambiguous).length,
    explicitNoCloud: games.filter((g) => g.cloud === 'no').length,
    unknownCloud: games.filter((g) => g.cloud === 'unknown').length,
    plausiblePaths: {
      windows: applicable('windows'),
      linux: applicable('linux'),
      proton: applicable('proton'),
    },
  });
}
run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
