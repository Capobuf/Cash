// Reproductions of the persistence problems found in the audit (issues 4.1-4.5).
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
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
import { isRestorable } from '../../src/shared/backup';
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
const release = (tag: string, file: string) =>
  join(__dirname, '..', 'fixtures', 'releases', tag, file);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cash-regressions-'));
  native.directory = root;
  current = null;
});
afterEach(async () => {
  closeAllArchives();
  await rm(root, { recursive: true, force: true });
});

it('4.1 lists a backup made by v0.1.7 as restorable, not as invalid', async () => {
  const path = join(root, 'Cash.sqlite');
  await copyFile(release('v0.1.7', 'archive.sqlite'), path);
  current = unwrap(await openArchive(path));
  const backups = manager();
  unwrap(await backups.refresh());
  const { installationId } = backups.snapshot.config!;
  const folder = join(
    root,
    'backups',
    'Cash-Backups',
    installationId,
    current.token.documentId,
  );
  await mkdir(folder, { recursive: true });
  const name = `Cash-20261101T100000000Z-rev2-${crypto.randomUUID()}.sqlite`;
  await copyFile(release('v0.1.7', 'backup.sqlite'), join(folder, name));
  const entry = unwrap(await backups.refresh()).entries.find(
    (item) => item.id === name,
  )!;
  expect(entry.status).toBe('needs-migration');
  expect(isRestorable(entry)).toBe(true);
});

it('4.2 keeps the SQLite cause of a failed migration', async () => {
  const path = join(root, 'Cash.sqlite');
  await copyFile(release('v0.1.7', 'archive.sqlite'), path);
  const db = new DatabaseSync(path);
  // Storage v6 refuses amounts that are not positive two-decimal strings.
  db.exec("UPDATE bank_expenses SET amount='12.5'");
  db.close();
  const opened = await openArchive(path);
  expect(opened.ok).toBe(false);
  if (opened.ok) return;
  expect(opened.error.details?.join('\n')).toContain('CHECK constraint failed');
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
