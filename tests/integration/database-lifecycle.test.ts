// Compatibility with distributed releases and the database lifecycle guarantees.
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyDocument,
  type CashDocument,
  type Result,
} from '../../src/domain/model';
import {
  convertLegacyQuoteItem,
  convertLegacyTemplateItem,
  type LegacyQuoteItem,
  type LegacyTemplateItem,
} from '../../src/domain/legacy-templates';
import {
  linkVehicleCategory,
  prepareVehicleCategory,
} from '../../src/domain/bank-expense-editing';
import { d, money } from '../../src/domain/decimal';
import {
  convertLegacySnapshot,
  desiredNetFromLegacy,
  type LegacyProfileSnapshot,
} from '../../src/domain/legacy-economics';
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
  snapshotArchive,
} from '../../src/native/persistence';
import {
  rememberArchive,
  updatePreferences,
} from '../../src/native/preferences';
import {
  listLocalCopies,
  pruneSafetyCopies,
  safetyFolder,
  stampOf,
} from '../../src/native/safety-copies';
import { STORAGE_VERSION } from '../../src/native/sqlite-document';
import { runSchemaMigrations } from '../../src/native/sqlite-migrations';
import type { ArchiveSession } from '../../src/shared/archive';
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
/** What the storage 10 migration adds to a release document: each vehicle's
 * principal category, new and named after it, linked through `id`. */
const withVehicleCategories = (document: CashDocument, id: string) => ({
  ...document,
  schemaVersion: 17,
  vehicles: document.vehicles.map((vehicle) => ({
    ...vehicle,
    categoryId: id,
  })),
  bankExpenseCategories: [
    ...document.bankExpenseCategories,
    ...document.vehicles.map((vehicle) => ({
      id,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      name: vehicle.name,
    })),
  ],
});
/** What the storage 12 migration does to a release document: each profile
 * asks the net its old revenue left, the planned costs go, snapshots split
 * their rate. */
const withEconomicModel = (document: CashDocument): CashDocument => {
  const { businessCosts, ...rest } = document as CashDocument & {
    businessCosts: { monthlyAmount: string }[];
  };
  const annualCosts = money(
    businessCosts
      .reduce((sum, cost) => sum.plus(cost.monthlyAmount), d(0))
      .mul(12),
  );
  return {
    ...rest,
    schemaVersion: 18,
    profiles: (
      rest.profiles as unknown as (CashDocument['profiles'][number] & {
        revenueTarget: string;
        specificAnnualExpenses: string;
      })[]
    ).map(({ revenueTarget, specificAnnualExpenses, ...profile }) => {
      const net = desiredNetFromLegacy(
        revenueTarget,
        specificAnnualExpenses,
        annualCosts,
        profile.fiscal,
      );
      return {
        ...profile,
        desiredMonthlyNet: net,
        confirmed: d(net).gt(0) && profile.confirmed,
      };
    }),
    quotes: rest.quotes.map(({ profileSnapshot, ...quote }) => {
      const converted =
        profileSnapshot &&
        convertLegacySnapshot(
          profileSnapshot as unknown as LegacyProfileSnapshot,
        );
      return converted ? { ...quote, profileSnapshot: converted } : quote;
    }),
  };
};
const linkedVehicleCategory = (document: CashDocument | undefined) =>
  document!.bankExpenseCategories.find(
    (category) => category.id === document!.vehicles[0]!.categoryId,
  );

/**
 * The v0.1.8 document as the storage 8 to 12 migrations rewrite it. Ids created by
 * the conversion differ on every run: the schema checks that they link up.
 */
const migratedRelease = async () => {
  const raw = await readFile(release('v0.1.8', 'document.json'), 'utf8');
  // v0.1.8 still stored the FIC references of JSON archives, no longer read.
  const legacy = JSON.parse(raw, (key, value) =>
    key === 'legacyReferences' ? undefined : value,
  ) as Omit<CashDocument, 'catalog' | 'quotes'> & {
    catalog: Omit<CashDocument['catalog'], 'templates'> & {
      templates: (Omit<
        CashDocument['catalog']['templates'][number],
        'items'
      > & {
        items: LegacyTemplateItem[];
      })[];
    };
    quotes: (Omit<CashDocument['quotes'][number], 'items'> & {
      items: LegacyQuoteItem[];
    })[];
  };
  const withoutNewIds = (value: unknown) =>
    JSON.parse(JSON.stringify(value), (_key, entry: unknown) =>
      typeof entry === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        entry,
      ) &&
      !raw.includes(entry)
        ? 'new'
        : entry,
    ) as CashDocument;
  return {
    withoutNewIds,
    expected: withEconomicModel(
      withVehicleCategories(
        withoutNewIds({
          ...legacy,
          catalog: {
            ...legacy.catalog,
            templates: legacy.catalog.templates.map((template) => ({
              ...template,
              parameters: [],
              references: [],
              items: template.items.map(convertLegacyTemplateItem),
            })),
          },
          quotes: legacy.quotes.map((quote) => ({
            ...quote,
            items: quote.items.map(convertLegacyQuoteItem),
          })),
        }),
        'new',
      ),
    ),
  };
};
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
  // v0.1.8 is storage 7: opened after the storage 8 migration.
  it('apre e migra un archivio v0.1.8 e ne riconosce la copia di sessione', async () => {
    const path = join(root, 'Cash.sqlite');
    await copyFile(release('v0.1.8', 'archive.sqlite'), path);
    const sessions = release('v0.1.8', 'Cash-Sicurezza/archive');
    const [session] = await readdir(sessions);
    await mkdir(safetyFolder(path), { recursive: true });
    await copyFile(
      join(sessions, session!),
      join(safetyFolder(path), session!),
    );
    const { expected: before, withoutNewIds } = await migratedRelease();
    const opened = unwrap(await openArchive(path));
    expect(opened.storageVersion).toBe(STORAGE_VERSION);
    expect(withoutNewIds(opened.document)).toEqual(before);
    expect(
      (await listLocalCopies(path)).map((copy) => copy.reason).sort(),
    ).toEqual(['migration', 'session']);
    const changed = structuredClone(opened.document!);
    changed.settings.fuelTerritory = 'Umbria';
    expect(
      unwrap(await saveArchive(path, changed, opened.token)).token.revision,
    ).toBe(before.revision + 1);
  });

  // v0.1.9 is storage 8: storage 9 adds the balance and work-category columns,
  // storage 10 each vehicle's category.
  it('apre e migra un archivio v0.1.9 creando solo la categoria del veicolo', async () => {
    const path = join(root, 'Cash.sqlite');
    await copyFile(release('v0.1.9', 'archive.sqlite'), path);
    const before = JSON.parse(
      await readFile(release('v0.1.9', 'document.json'), 'utf8'),
    ) as CashDocument;
    expect(userVersion(path)).toBe(8);
    const opened = unwrap(await openArchive(path));
    expect(opened.storageVersion).toBe(STORAGE_VERSION);
    expect(opened.document).toEqual(
      withEconomicModel(withVehicleCategories(before, expect.any(String))),
    );
    expect(linkedVehicleCategory(opened.document)).toMatchObject({
      name: 'Auto',
    });
    const changed = structuredClone(opened.document!);
    changed.bankExpenseCategories[0]!.business = true;
    await saveArchive(path, changed, opened.token);
    closeArchive(path);
    expect(
      unwrap(await openArchive(path)).document!.bankExpenseCategories[0],
    ).toMatchObject({ business: true });
  });

  // v0.1.10 is storage 9: storage 10 gives each vehicle its principal category.
  it('apre e migra un archivio v0.1.10 riprendendo la categoria principale col nome del veicolo', async () => {
    const path = join(root, 'Cash.sqlite');
    await copyFile(release('v0.1.10', 'archive.sqlite'), path);
    const before = JSON.parse(
      await readFile(release('v0.1.10', 'document.json'), 'utf8'),
    ) as CashDocument;
    expect(userVersion(path)).toBe(9);
    const db = new DatabaseSync(path);
    try {
      db.exec(
        "UPDATE bank_expense_categories SET name='auto' WHERE name='Servizi'",
      );
    } finally {
      db.close();
    }
    const services = before.bankExpenseCategories.find(
      (category) => category.name === 'Servizi',
    )!;
    const opened = unwrap(await openArchive(path));
    expect(opened.storageVersion).toBe(STORAGE_VERSION);
    expect(opened.document!.bankExpenseCategories).toHaveLength(
      before.bankExpenseCategories.length,
    );
    expect(linkedVehicleCategory(opened.document)).toEqual({
      ...services,
      name: 'auto',
    });
    // From then on the vehicle names it: saving it renames the category.
    const changed = structuredClone(opened.document!);
    const renamed = prepareVehicleCategory(
      changed,
      changed.vehicles[0]!.id,
      'Auto',
    );
    if (!renamed.ok) throw new Error(renamed.error.message);
    linkVehicleCategory(changed, changed.vehicles[0]!.id, renamed.value);
    await saveArchive(path, changed, opened.token);
    closeArchive(path);
    expect(
      linkedVehicleCategory(unwrap(await openArchive(path)).document),
    ).toMatchObject({ id: services.id, name: 'Auto' });
  });

  it('ripristina un backup di v0.1.8 lavorando solo sulla copia temporanea', async () => {
    const source = join(root, 'backup.sqlite');
    await copyFile(release('v0.1.8', 'backup.sqlite'), source);
    const bytes = await readFile(source);
    const { expected: before, withoutNewIds } = await migratedRelease();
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
    expect(withoutNewIds(content(restored.document))).toEqual(content(before));
    expect(restored.token.documentId).toBe(before.documentId);
    expect(await readFile(source)).toEqual(bytes);
  });
});

describe('migrazioni', () => {
  // A backup opened as the archive: its long name is repeated in the safety folder.
  it('migra un archivio la cui cartella di sicurezza sfiora il limite dei percorsi di Windows', async () => {
    const name = `Cash-20261203T195644378Z-rev475-${'a'.repeat(36)}.sqlite`;
    const dir = join(root, 'x'.repeat(Math.max(1, 128 - root.length - 1)));
    await mkdir(dir, { recursive: true });
    const path = join(dir, name);
    await copyFile(release('v0.1.9', 'archive.sqlite'), path);
    const opened = unwrap(await openArchive(path));
    expect(opened.storageVersion).toBe(STORAGE_VERSION);
    expect((await listLocalCopies(path)).map((copy) => copy.reason)).toContain(
      'migration',
    );
  });

  it('conserva originale e copia preventiva, annulla tutto e registra la causa', async () => {
    const path = join(root, 'Cash.sqlite');
    await copyFile(release('v0.1.8', 'archive.sqlite'), path);
    const before = unwrap(await openArchive(path)).document;
    closeArchive(path);
    const next = STORAGE_VERSION + 1;
    // The archive refuses a quote counter that is not positive.
    await expect(
      runSchemaMigrations(
        path,
        [
          {
            version: next,
            sql: 'UPDATE archive_metadata SET nextQuoteNumber=0',
          },
        ],
        next,
      ),
    ).rejects.toMatchObject({ cashCode: 'MIGRATION_FAILED' });
    expect(userVersion(path)).toBe(STORAGE_VERSION);
    expect(unwrap(await openArchive(path)).document).toEqual(before);
    // One copy before the v0.1.8 (storage 7) migration, one before the failed step.
    const preventive = (await listLocalCopies(path)).filter(
      (copy) => copy.reason === 'migration',
    );
    expect(
      preventive
        .map((copy) => Number(userVersion(copy.path)))
        .sort((a, b) => a - b),
    ).toEqual([7, STORAGE_VERSION]);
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
    // Neither the folders nor any word of the name survive.
    expect(report).not.toContain('Studio');
    expect(report).not.toContain('Documenti');
    expect(report).toContain('<file>.sqlite');
  });
});

describe('coordinatore del database', () => {
  const coordinator = (
    states: DatabaseState[] = [],
    reloaded: (session: ArchiveSession) => void = () => undefined,
  ) =>
    new DatabaseManager({
      userData: root,
      defaultBackupDestination: join(root, 'backups'),
      closing: () => false,
      changed: (state) => states.push(state),
      backupChanged: () => undefined,
      reloaded,
    });

  it('avvisa l’interfaccia quando la sincronizzazione scarica la copia condivisa', async () => {
    const drive = join(root, 'Drive');
    const origin = join(root, 'Altro computer');
    await mkdir(drive);
    await mkdir(origin);
    const document = createEmptyDocument();
    document.settings.fuelTerritory = 'Sicilia';
    const published = unwrap(
      await createArchive(join(origin, 'Cash.sqlite'), document),
    );
    // A closed, self-contained copy, as the other computer publishes it.
    unwrap(
      await snapshotArchive(
        published.path,
        join(drive, 'Cash.sqlite'),
        published.token,
      ),
    );
    closeArchive(published.path);
    unwrap(
      await updatePreferences({
        shared: { folder: drive, computerId: randomUUID() },
      }),
    );
    const reloaded: ArchiveSession[] = [];
    const db = coordinator([], (session) => reloaded.push(session));
    // The periodic synchronization, with no dialog and nobody asking.
    expect(unwrap(await db.shared.sync()).decision).toEqual({
      action: 'pull',
    });
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0]).toBe(db.current);
    expect(reloaded[0]!.document!.settings.fuelTerritory).toBe('Sicilia');
    // The new archive starts its first automatic backup: let it end before the folder goes.
    await db.backups.check();
    await db.backups.finish(false);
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
