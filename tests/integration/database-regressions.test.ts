// Reproductions of the persistence problems found in the audit (issues 4.3-4.5).
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyDocument, type Result } from '../../src/domain/model';
import { BackupManager } from '../../src/native/backups';
import {
  archiveWarnings,
  closeAllArchives,
  closeArchive,
  createArchive,
  openArchive,
  restoreArchiveCopy,
  saveArchive,
} from '../../src/native/persistence';
import type { ArchiveSession } from '../../src/shared/archive';
import { listLocalCopies } from '../../src/native/safety-copies';

const native = vi.hoisted(() => ({ directory: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => native.directory, getVersion: () => '0.0.0-test' },
}));

function unwrap<T>(result: Result<T>): T {
  if (!result.ok)
    throw new Error(`${result.error.message} ${result.error.details}`);
  return result.value;
}
let root: string;
let current: ArchiveSession | null;
const manager = () =>
  new BackupManager({
    current: () => current,
    dirty: () => false,
    blocked: () => false,
    defaultDestination: join(root, 'backups'),
    stagingRoot: join(root, 'staging'),
    changed: () => undefined,
  });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cash-regressions-'));
  native.directory = root;
  current = null;
});
afterEach(async () => {
  closeAllArchives();
  await rm(root, { recursive: true, force: true });
});

it('4.3 saves even when the local recovery copy cannot be written', async () => {
  const path = join(root, 'Cash.sqlite');
  const created = unwrap(await createArchive(path, createEmptyDocument()));
  // A file where the safety folder belongs makes every local copy fail.
  await writeFile(join(root, 'Cash-Sicurezza'), '');
  const changed = structuredClone(created.document!);
  changed.settings.fuelTerritory = 'Lazio';
  expect((await saveArchive(path, changed, created.token)).ok).toBe(true);
  // The missing protection is reported, not hidden.
  expect(archiveWarnings(path)).toMatchObject([{ code: 'BACKUP_FAILED' }]);
});

it.each(['corrupt', 'missing-wal-copy'] as const)(
  '4.4 restores over a current archive that cannot be opened (%s)',
  async (kind) => {
    const path = join(root, 'Cash.sqlite');
    unwrap(await createArchive(path, createEmptyDocument()));
    closeArchive(path);
    if (kind === 'corrupt') await writeFile(path, 'not a database');
    else {
      const db = new DatabaseSync(path);
      db.exec('PRAGMA application_id=1');
      db.close();
    }
    const damaged = await readFile(path);
    const source = join(root, 'source.sqlite');
    const document = createEmptyDocument();
    document.settings.fuelTerritory = 'Sicilia';
    unwrap(await createArchive(source, document));
    closeArchive(source);
    const restored = await restoreArchiveCopy(source, path, true);
    expect(restored.ok).toBe(true);
    expect(
      unwrap(await openArchive(path)).document!.settings.fuelTerritory,
    ).toBe('Sicilia');
    // The archive that did not open is kept, byte for byte, in quarantine.
    const [kept] = (await listLocalCopies(path)).filter(
      (copy) => copy.reason === 'quarantine',
    );
    expect(await readFile(kept!.path)).toEqual(damaged);
  },
);

it('4.5 does not consider a different state with a reused revision protected', async () => {
  const path = join(root, 'Cash.sqlite');
  current = unwrap(await createArchive(path, createEmptyDocument()));
  const backups = manager();
  unwrap(await backups.run());
  const first = backups.snapshot.latest!;
  const changed = structuredClone(current.document!);
  changed.settings.fuelTerritory = 'Lazio';
  current = unwrap(await saveArchive(path, changed, current.token));
  unwrap(await backups.run());
  expect(backups.snapshot.latest!.revision).toBe(2);
  // Restore the first copy: identity and revision come back as 1.
  const staged = unwrap(await backups.stageRestore(first.path));
  current = unwrap(await restoreArchiveCopy(staged.path, path, true));
  await backups.releaseRestore(staged.path);
  const other = structuredClone(current.document!);
  other.settings.fuelTerritory = 'Umbria';
  current = unwrap(await saveArchive(path, other, current.token));
  unwrap(await backups.refresh());
  // Revision 2 is now different content from the copy named rev2.
  expect(current.token.revision).not.toBe(2);
});
