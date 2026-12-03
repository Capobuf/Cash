// Compatibility with distributed releases and the database lifecycle guarantees
// (docs/architettura-persistenza.md, D1-D6).
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  createEmptyDocument,
  type CashDocument,
  type Result,
} from '../../src/domain/model';
import { BackupManager } from '../../src/native/backups';
import { DatabaseManager } from '../../src/native/database-manager';
import {
  anonymize,
  configureDiagnostics,
  describe as describeCause,
  diagnosticReport,
  logEvent,
} from '../../src/native/diagnostics';
import {
  closeAllArchives,
  closeArchive,
  createArchive,
  openArchive,
  restoreArchiveCopy,
  saveArchive,
} from '../../src/native/persistence';
import { rememberArchive } from '../../src/native/preferences';
import {
  listLocalCopies,
  pruneSafetyCopies,
  safetyFolder,
  stampOf,
} from '../../src/native/safety-copies';
import { STORAGE_VERSION } from '../../src/native/sqlite-document';
import type { DatabaseState } from '../../src/shared/database';

const native = vi.hoisted(() => ({ directory: '' }));
vi.mock('electron', () => ({
  app: { getPath: () => native.directory, getVersion: () => '0.0.0-test' },
}));

function unwrap<T>(result: Result<T>): T {
  if (!result.ok)
    throw new Error(`${result.error.message} ${result.error.details}`);
  return result.value;
}
const release = (tag: string, file: string) =>
  join(__dirname, '..', 'fixtures', 'releases', tag, file);
const userVersion = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare('PRAGMA user_version').get()!.user_version;
  } finally {
    db.close();
  }
};
/** What a release document becomes after the distributed migrations. */
const migrated = (before: CashDocument): CashDocument => ({
  ...before,
  schemaVersion: CURRENT_SCHEMA_VERSION,
  bankAccounts: before.bankAccounts ?? [],
  // Expenses are stored as negative amounts since storage v6.
  bankExpenses: before.bankExpenses.map((expense) => ({
    ...expense,
    amount: `-${expense.amount}`,
  })),
  // The fixtures hold a single quote, numbered 1 when numbering arrives.
  quotes: before.quotes.map((quote) => ({
    ...quote,
    number: quote.number ?? 1,
  })),
  nextQuoteNumber: before.nextQuoteNumber ?? 2,
});
const content = (document: CashDocument | undefined) => ({
  ...document!,
  revision: 0,
  updatedAt: '',
});

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cash-lifecycle-'));
  native.directory = root;
  configureDiagnostics({
    directory: join(root, 'logs'),
    appVersion: '0.0.0-test',
  });
});
afterEach(async () => {
  closeAllArchives();
  configureDiagnostics(undefined);
  await rm(root, { recursive: true, force: true });
});

describe('compatibilità con le release distribuite', () => {
  it.each([
    ['v0.1.1', 1],
    ['v0.1.7', 2],
  ] as const)(
    'apre e migra un archivio %s senza perdere dati né la copia precedente',
    async (tag, version) => {
      const path = join(root, 'Cash.sqlite');
      await copyFile(release(tag, 'archive.sqlite'), path);
      // The per-save copy older releases left next to the archive.
      const legacy = join(root, 'Cash.backup.sqlite');
      await copyFile(release(tag, 'archive.backup.sqlite'), legacy);
      const legacyBytes = await readFile(legacy);
      const before = JSON.parse(
        await readFile(release(tag, 'document.json'), 'utf8'),
      ) as CashDocument;
      const opened = unwrap(await openArchive(path));
      expect(opened.storageVersion).toBe(STORAGE_VERSION);
      expect(opened.document).toEqual(migrated(before));
      expect(opened.token).toEqual({
        documentId: before.documentId,
        revision: before.revision,
      });
      const copies = await listLocalCopies(path);
      const preventive = copies.find((copy) => copy.reason === 'migration');
      expect(userVersion(preventive!.path)).toBe(version);
      expect(copies.find((copy) => copy.kind === 'legacy')?.path).toBe(legacy);
      const changed = structuredClone(opened.document!);
      changed.settings.fuelTerritory = 'Umbria';
      expect(
        unwrap(await saveArchive(path, changed, opened.token)).token.revision,
      ).toBe(before.revision + 1);
      expect(await readFile(legacy)).toEqual(legacyBytes);
    },
    15000,
  );

  // A current release is not migrated: when STORAGE_VERSION changes, move it
  // to the migration cases above.
  it('apre un archivio v0.1.8 senza migrarlo e ne riconosce la copia di sessione', async () => {
    const path = join(root, 'Cash.sqlite');
    await copyFile(release('v0.1.8', 'archive.sqlite'), path);
    const sessions = release('v0.1.8', 'Cash-Sicurezza/archive');
    const [session] = await readdir(sessions);
    await mkdir(safetyFolder(path), { recursive: true });
    await copyFile(
      join(sessions, session!),
      join(safetyFolder(path), session!),
    );
    const before = JSON.parse(
      await readFile(release('v0.1.8', 'document.json'), 'utf8'),
    ) as CashDocument;
    const opened = unwrap(await openArchive(path));
    expect(opened.storageVersion).toBe(STORAGE_VERSION);
    expect(opened.document).toEqual(before);
    expect((await listLocalCopies(path)).map((copy) => copy.reason)).toEqual([
      'session',
    ]);
    const changed = structuredClone(opened.document!);
    changed.settings.fuelTerritory = 'Umbria';
    expect(
      unwrap(await saveArchive(path, changed, opened.token)).token.revision,
    ).toBe(before.revision + 1);
  });

  it.each([
    ['v0.1.7', migrated],
    ['v0.1.8', (document: CashDocument) => document],
  ] as const)(
    'ripristina un backup di %s lavorando solo sulla copia temporanea',
    async (tag, expected) => {
      const source = join(root, 'backup.sqlite');
      await copyFile(release(tag, 'backup.sqlite'), source);
      const bytes = await readFile(source);
      const before = JSON.parse(
        await readFile(release(tag, 'document.json'), 'utf8'),
      ) as CashDocument;
      const backups = new BackupManager({
        current: () => null,
        dirty: () => false,
        blocked: () => false,
        defaultDestination: join(root, 'backups'),
        stagingRoot: join(root, 'staging'),
        changed: () => undefined,
      });
      const staged = unwrap(await backups.stageRestore(source));
      expect(staged.inspection.storageVersion).toBe(STORAGE_VERSION);
      const restored = unwrap(
        await restoreArchiveCopy(staged.path, join(root, 'Cash.sqlite')),
      );
      await backups.releaseRestore(staged.path);
      expect(content(restored.document)).toEqual(content(expected(before)));
      expect(restored.token.documentId).toBe(before.documentId);
      expect(await readFile(source)).toEqual(bytes);
    },
  );
});

describe('migrazioni', () => {
  it('conserva originale e copia preventiva, annulla tutto e registra la causa', async () => {
    const path = join(root, 'Cash.sqlite');
    await copyFile(release('v0.1.7', 'archive.sqlite'), path);
    const db = new DatabaseSync(path);
    // Storage v6 refuses amounts that are not two-decimal strings.
    db.exec("UPDATE bank_expenses SET amount='12.5'");
    db.close();
    const opened = await openArchive(path);
    expect(opened).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION_FAILED' },
    });
    expect(userVersion(path)).toBe(2);
    const check = new DatabaseSync(path, { readOnly: true });
    expect(
      check.prepare('SELECT amount FROM bank_expenses').get()!.amount,
    ).toBe('12.5');
    check.close();
    const preventive = (await listLocalCopies(path)).find(
      (copy) => copy.reason === 'migration',
    );
    expect(userVersion(preventive!.path)).toBe(2);
    await logEvent({ operation: 'flush', outcome: 'ok' });
    const events = (await readFile(join(root, 'logs', 'database.log'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(events.find((event) => event.outcome === 'error')).toMatchObject({
      operation: 'migration',
      rollback: 'ok',
      recoverable: true,
      error: {
        code: 'MIGRATION_FAILED',
        details: expect.arrayContaining([
          expect.stringContaining('CHECK constraint failed'),
        ]),
      },
    });
  });
});

describe('copie di sicurezza', () => {
  it('conserva per motivo le 5 più recenti e tutte quelle sotto i 30 giorni', async () => {
    const path = join(root, 'Cash.sqlite');
    const folder = safetyFolder(path);
    await mkdir(folder, { recursive: true });
    const day = 86_400_000;
    const name = (daysAgo: number, reason: string) =>
      `Cash-${stampOf(new Date(Date.now() - daysAgo * day))}-rev1-${crypto.randomUUID()}-${reason}.sqlite`;
    const old = [40, 41, 42, 43, 44, 45, 46].map((days) =>
      name(days, 'session'),
    );
    const recent = [1, 2, 3, 4, 5, 6].map((days) => name(days, 'restore'));
    for (const file of [...old, ...recent])
      await writeFile(join(folder, file), 'copy');
    await pruneSafetyCopies(path, async () => true);
    const kept = await readdir(folder);
    expect(
      kept.filter((file) => file.endsWith('-session.sqlite')).sort(),
    ).toEqual(old.slice(0, 5).sort());
    expect(
      kept.filter((file) => file.endsWith('-restore.sqlite')),
    ).toHaveLength(6);
  });

  it('non elimina mai una copia che non risulta leggibile', async () => {
    const path = join(root, 'Cash.sqlite');
    const folder = safetyFolder(path);
    await mkdir(folder, { recursive: true });
    for (let days = 40; days < 48; days++)
      await writeFile(
        join(
          folder,
          `Cash-${stampOf(new Date(Date.now() - days * 86_400_000))}-rev1-${crypto.randomUUID()}-session.sqlite`,
        ),
        'copy',
      );
    await pruneSafetyCopies(path, async () => false);
    expect(await readdir(folder)).toHaveLength(8);
  });
});

describe('diagnostica', () => {
  it('conserva la catena delle cause con i codici SQLite', () => {
    const db = new DatabaseSync(':memory:');
    let sqlite: unknown;
    try {
      db.exec(
        'CREATE TABLE t(x INTEGER CHECK (x > 0)); INSERT INTO t VALUES (-1)',
      );
    } catch (cause) {
      sqlite = cause;
    } finally {
      db.close();
    }
    const outer = new Error('Salvataggio non riuscito.', {
      cause: new Error('Passo 3 non riuscito.', { cause: sqlite }),
    });
    const lines = describeCause(outer);
    expect(lines).toHaveLength(3);
    expect(lines[2]).toContain('CHECK constraint failed');
    expect(lines[2]).toContain(String((sqlite as { errcode: number }).errcode));
  });

  it('ruota il log e produce un rapporto senza cartella utente né nomi di file', async () => {
    const logs = join(root, 'logs');
    await mkdir(logs, { recursive: true });
    await writeFile(join(logs, 'database.log'), 'x'.repeat(512 * 1024));
    const file = join(homedir(), 'Documenti', 'Studio Rossi.sqlite');
    await logEvent({
      operation: 'open',
      outcome: 'error',
      error: { code: 'DB_CORRUPT', message: `Archivio non valido: ${file}` },
    });
    expect(await readdir(logs)).toEqual(['database.1.log', 'database.log']);
    expect(anonymize(`${homedir()}\\x`)).toBe('~\\x');
    const report = await diagnosticReport({
      'Stato archivio': 'blocking-error',
    });
    expect(report).toContain('Stato archivio: blocking-error');
    expect(report).toContain('DB_CORRUPT');
    expect(report).not.toContain(homedir());
    expect(report).not.toContain('Studio Rossi');
    expect(report).toContain('<file>.sqlite');
  });
});

describe('coordinatore del database', () => {
  const coordinator = (states: DatabaseState[] = []) =>
    new DatabaseManager({
      userData: root,
      defaultBackupDestination: join(root, 'backups'),
      closing: () => false,
      changed: (state) => states.push(state),
      backupChanged: () => undefined,
      reloaded: () => undefined,
    });

  it('ripristina nell’archivio che non si apre, mettendolo in quarantena', async () => {
    const work = join(root, 'Lavoro');
    await mkdir(work);
    const path = join(work, 'Cash.sqlite');
    unwrap(await createArchive(path, createEmptyDocument()));
    closeArchive(path);
    unwrap(await rememberArchive(path));
    await writeFile(path, 'not a database');
    const source = join(root, 'source.sqlite');
    const document = createEmptyDocument();
    document.settings.fuelTerritory = 'Sicilia';
    unwrap(await createArchive(source, document));
    closeArchive(source);
    const states: DatabaseState[] = [];
    const db = coordinator(states);
    const opened = await db.exclusive('open', () => db.openArchive(path));
    expect(opened.ok).toBe(false);
    expect(db.state).toMatchObject({
      phase: 'blocking-error',
      operation: null,
    });
    let preview: { destination: string; replacesCurrent: boolean } | undefined;
    const restored = unwrap(
      await db.restore(
        async () => ({ ok: true, value: source }),
        async (next) => {
          preview = next;
          // Nothing else may start while the restore is waiting.
          expect(
            await db.exclusive('open', () => db.openArchive(path)),
          ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
          return true;
        },
      ),
    );
    expect(preview).toMatchObject({
      destination: path,
      replacesCurrent: false,
    });
    expect(restored.path).toBe(path);
    expect(restored.document!.settings.fuelTerritory).toBe('Sicilia');
    expect(db.state.phase).toBe('ready');
    expect(states.map((state) => state.phase)).toContain('restoring');
    const [kept] = (await listLocalCopies(path)).filter(
      (copy) => copy.reason === 'quarantine',
    );
    expect(await readFile(kept!.path, 'utf8')).toBe('not a database');
  });

  it('usa l’archivio predefinito solo su una installazione pulita', async () => {
    expect(unwrap(await coordinator().restoreDestination())).toBe(
      join(root, 'Cash.sqlite'),
    );
  });

  it('rifiuta l’aggiornamento con modifiche non salvate e non salva durante un ripristino', async () => {
    const path = join(root, 'Cash.sqlite');
    const db = coordinator();
    db.replace(unwrap(await createArchive(path, createEmptyDocument())));
    db.dirty = true;
    expect(db.conflict('update')).toMatchObject({ code: 'CONFLICT' });
    db.dirty = false;
    expect(db.conflict('update')).toBeNull();
    const current = db.current!;
    await db.restore(
      async () => ({ ok: false, error: { code: 'CANCELLED', message: '' } }),
      async () => true,
    );
    db.operation = 'restore';
    expect(await db.save(path, current.document!, current.token)).toMatchObject(
      { ok: false, error: { code: 'CONFLICT' } },
    );
    db.operation = null;
    expect((await db.save(path, current.document!, current.token)).ok).toBe(
      true,
    );
  });
});
