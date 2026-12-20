// Generates tests/fixtures/releases/<tag>/ with the persistence code each
// release actually shipped (not by downgrading the current schema).
// Usage: node scripts/generate-release-fixtures.mjs [tag ...]
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import console from 'node:console';
import process from 'node:process';
import { build } from 'esbuild';

// One release per distributed SQLite storage version.
const tags = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['v0.1.8', 'v0.1.9', 'v0.1.10'];

const entry = `
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as persistence from './src/native/persistence';
import { comprehensiveDocument } from './tests/fixtures/sqlite-document';

const target = process.argv[2];
const unwrap = (result) => {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
};
const path = join(target, 'archive.sqlite');
const created = unwrap(await persistence.createArchive(path, comprehensiveDocument()));
const changed = structuredClone(created.document);
changed.settings.fuelTerritory = 'Lazio';
// A real save: it also leaves the release's per-save copy (archive.backup.sqlite).
const saved = unwrap(await persistence.saveArchive(path, changed, created.token));
if (persistence.snapshotArchive)
  unwrap(await persistence.snapshotArchive(path, join(target, 'backup.sqlite'), saved.token));
persistence.closeAllArchives();
await writeFile(join(target, 'document.json'), JSON.stringify(saved.document, null, 2));
`;

for (const tag of tags) {
  const work = await mkdtemp(join(tmpdir(), `cash-${tag}-`));
  const tree = join(work, 'tree');
  try {
    execFileSync('git', ['worktree', 'add', '--detach', tree, tag], {
      stdio: 'ignore',
    });
    await writeFile(join(tree, 'generate.ts'), entry);
    const bundle = join(work, 'generate.mjs');
    await build({
      entryPoints: [join(tree, 'generate.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: bundle,
      nodePaths: [resolve('node_modules')],
      external: ['electron'],
      logLevel: 'error',
    });
    const target = resolve('tests/fixtures/releases', tag);
    await rm(target, { recursive: true, force: true });
    await mkdir(target, { recursive: true });
    execFileSync(process.execPath, [bundle, target], { stdio: 'inherit' });
    console.log(`${tag}: ${target}`);
  } finally {
    execFileSync('git', ['worktree', 'remove', '--force', tree], {
      stdio: 'ignore',
    });
    await rm(work, { recursive: true, force: true });
  }
}
