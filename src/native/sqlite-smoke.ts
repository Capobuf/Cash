import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import {
  createEmptyDocument,
  meta,
  type CashDocument,
  type Result,
} from '../domain/model';
import { addQuote } from '../domain/quotes';
import { BackupManager } from './backups';
import type { ArchiveSession } from '../shared/archive';
import { listLocalCopies } from './safety-copies';
import { STORAGE_VERSION } from './sqlite-document';
import {
  createArchive,
  openArchive,
  closeArchive,
  closeAllArchives,
  saveArchive,
  saveRecoveryCopy,
  importJsonArchive,
  restoreArchiveCopy,
  verifyArchiveCopy,
} from './persistence';

function unwrap<T>(result: Result<T>): T {
  if (!result.ok)
    throw new Error(
      `${result.error.message}: ${result.error.details?.join('; ') ?? ''}`,
    );
  return result.value;
}
/** The saved content, without the revision a restore raises. */
const content = (document: CashDocument | undefined) => ({
  ...document!,
  revision: 0,
  updatedAt: '',
});

export async function runSqliteSmoke(directory: string): Promise<void> {
  try {
    const path = join(directory, 'Cash.sqlite');
    const document = createEmptyDocument();
    assert.equal(addQuote(document).number, 1);
    assert.equal(addQuote(document).number, 2);
    document.bankExpenses.push({
      ...meta(),
      date: '2026-10-01',
      description: 'SQLite smoke',
      amount: '-12345678901234567890.01',
      categoryIds: [document.bankExpenseCategories[0]!.id],
      excludedFromCalculations: false,
    });
    const created = unwrap(await createArchive(path, document));
    closeArchive(path);
    const reopened = unwrap(await openArchive(path));
    assert.deepEqual(reopened.document, created.document);
    const changed = structuredClone(reopened.document!);
    changed.settings.fuelTerritory = 'Lazio';
    changed.quotes.pop();
    assert.equal(addQuote(changed).number, 3);
    const saved = unwrap(await saveArchive(path, changed, reopened.token));
    assert.equal(saved.token.revision, 2);
    closeArchive(path);
    const numbered = unwrap(await openArchive(path));
    assert.deepEqual(
      numbered.document!.quotes.map((quote) => quote.number),
      [1, 3],
    );
    assert.equal(numbered.document!.nextQuoteNumber, 4);
    let backupSession: ArchiveSession | null = numbered;
    const manager = new BackupManager({
      current: () => backupSession,
      dirty: () => false,
      blocked: () => false,
      defaultDestination: join(directory, 'backups'),
      stagingRoot: join(directory, 'staging'),
      changed: () => {},
    });
    await manager.check();
    const automatic = manager.snapshot.latest;
    assert.ok(automatic, 'First automatic backup must be available');
    assert.deepEqual(
      unwrap(await verifyArchiveCopy(automatic.path)).header.documentId,
      saved.token.documentId,
    );
    await manager.check();
    const remote = () =>
      manager.snapshot.entries.filter(
        (entry) => entry.kind === 'automatic' || entry.kind === 'manual',
      );
    assert.equal(remote().length, 1);
    unwrap(
      await manager.configure({
        enabled: false,
        intervalHours: 24,
        retention: 5,
      }),
    );
    for (let index = 0; index < 5; index++) unwrap(await manager.run());
    // Manual copies are never rotated away.
    assert.equal(remote().length, 6);
    const source = manager.snapshot.latest!;
    backupSession = null;
    const staged = unwrap(await manager.stageRestore(source.path));
    const cleanRestore = unwrap(
      await restoreArchiveCopy(
        staged.path,
        join(directory, 'clean-restored.sqlite'),
      ),
    );
    assert.deepEqual(content(cleanRestore.document), content(saved.document));
    assert.equal(cleanRestore.token.documentId, saved.token.documentId);
    assert.equal(cleanRestore.token.revision, saved.token.revision + 1);
    assert.equal(
      (await restoreArchiveCopy(staged.path, cleanRestore.path)).ok,
      false,
    );
    const changedRestore = structuredClone(cleanRestore.document!);
    changedRestore.settings.fuelTerritory = 'Sicilia';
    unwrap(
      await saveArchive(cleanRestore.path, changedRestore, cleanRestore.token),
    );
    const replaced = unwrap(
      await restoreArchiveCopy(staged.path, cleanRestore.path, true),
    );
    assert.deepEqual(content(replaced.document), content(saved.document));
    assert.equal(replaced.token.documentId, saved.token.documentId);
    assert.ok(replaced.token.revision > cleanRestore.token.revision + 1);
    assert.ok(
      (await listLocalCopies(cleanRestore.path)).some(
        (copy) => copy.reason === 'restore',
      ),
      'Replacing an archive must keep a safety copy of it',
    );
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal(
        db.prepare('PRAGMA journal_mode').get()!.journal_mode,
        'wal',
      );
      assert.equal(
        db.prepare('SELECT amount FROM bank_expenses').get()!.amount,
        '-12345678901234567890.01',
      );
      assert.equal(
        db.prepare('PRAGMA integrity_check').get()!.integrity_check,
        'ok',
      );
    } finally {
      db.close();
    }
    const session = (await listLocalCopies(path)).find(
      (copy) => copy.reason === 'session',
    );
    assert.ok(session, 'The first save must leave a session recovery point');
    const previous = unwrap(await openArchive(session.path));
    assert.deepEqual(previous.document, created.document);
    closeArchive(previous.path);
    const recovery = unwrap(
      await saveRecoveryCopy(join(directory, 'recovery.sqlite'), changed),
    );
    assert.equal(recovery.document!.settings.fuelTerritory, 'Lazio');
    const legacy = join(directory, 'legacy.json');
    await writeFile(legacy, JSON.stringify(changed));
    const imported = unwrap(
      await importJsonArchive(legacy, join(directory, 'imported.sqlite')),
    );
    assert.deepEqual(imported.document, changed);
    const release = unwrap(
      await openArchive(join(directory, 'release-v0.1.7.sqlite')),
    );
    assert.equal(release.storageVersion, STORAGE_VERSION);
    assert.equal(
      release.document!.bankExpenses[0]!.amount,
      '-12345678901234567890.01',
    );
    assert.ok(
      (await listLocalCopies(release.path)).some(
        (copy) => copy.reason === 'migration',
      ),
      'Migration must keep a verified preventive copy',
    );
    closeAllArchives();
    await writeFile(
      join(directory, 'result.json'),
      JSON.stringify(
        {
          result: 'PASS',
          electron: process.versions.electron,
          node: process.versions.node,
          platform: process.platform,
          arch: process.arch,
          checks: [
            'create',
            'write',
            'read',
            'close',
            'reopen',
            'transaction',
            'WAL backup',
            'session recovery point',
            'dirty recovery',
            'JSON import',
            'v0.1.7 archive migration with preventive copy',
            'decimal precision',
            'integrity',
            'quote numbering and non-reuse',
            'automatic current revision backup',
            'manual backups kept out of rotation',
            'clean installation restore preserving identity with a newer revision',
            'restore refuses overwrite',
            'restore into existing archive keeps identity, raises revision and keeps a safety copy',
          ],
        },
        null,
        2,
      ),
    );
  } finally {
    closeAllArchives();
  }
}
