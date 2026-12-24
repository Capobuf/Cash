import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyDocument, ok, type Result } from '../../src/domain/model';
import {
  closeAllArchives,
  createArchive,
  restoreArchiveCopy,
  saveArchive,
  verifyArchiveCopy,
} from '../../src/native/persistence';
import { listLocalCopies } from '../../src/native/safety-copies';
import {
  NOTE_NAME,
  SHARED_NAME,
  SharedArchive,
  type SharedConfig,
} from '../../src/native/shared-archive';
import type { ArchiveSession } from '../../src/shared/archive';

const native = vi.hoisted(() => ({ directory: '' }));
vi.mock('electron', () => ({ app: { getPath: () => native.directory } }));
// Real SQLite archives on disk: a busy CI runner took over the default 5 s.
vi.setConfig({ testTimeout: 20_000 });

function unwrap<T>(result: Result<T>): T {
  if (!result.ok)
    throw new Error(`${result.error.message}: ${result.error.details}`);
  return result.value;
}
let root: string;
let drive: string;

/** One computer: its own local archive and preferences, the same Drive folder. */
function computer(name: string) {
  const directory = join(root, name);
  const archivePath = join(directory, 'Cash.sqlite');
  let config: SharedConfig | null = null;
  const machine = {
    archivePath,
    current: null as ArchiveSession | null,
    shared: undefined as unknown as SharedArchive,
    async edit(territory: string) {
      const session = machine.current!;
      machine.current = unwrap(
        await saveArchive(
          archivePath,
          {
            ...session.document!,
            settings: {
              ...session.document!.settings,
              fuelTerritory: territory,
            },
          },
          session.token,
        ),
      );
    },
  };
  machine.shared = new SharedArchive({
    current: () => machine.current,
    dirty: () => false,
    stagingRoot: join(directory, 'staging'),
    readConfig: async () => ok(config),
    writeConfig: async (next) => {
      config = next ? structuredClone(next) : null;
      return ok(undefined);
    },
    // As DatabaseManager.restore: the replaced data become a safety copy.
    pull: async (path) => {
      const restored = await restoreArchiveCopy(
        path,
        archivePath,
        true,
        machine.current?.token.revision ?? 0,
      );
      if (restored.ok) machine.current = restored.value;
      return restored;
    },
    changed: () => {},
  });
  return machine;
}
const note = async () =>
  JSON.parse(await readFile(join(drive, NOTE_NAME), 'utf8'));
/** The Drive folder only ever holds closed copies: no journal, WAL or temporary file. */
async function expectOnlyClosedFiles() {
  for (const name of await readdir(drive))
    expect(name).toMatch(
      /^(Cash\.sqlite|Cash-stato\.json|Cash \(\d\)\.sqlite)$/,
    );
  unwrap(await verifyArchiveCopy(join(drive, SHARED_NAME)));
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cash-shared-'));
  native.directory = root;
  drive = join(root, 'drive');
  await mkdir(drive);
});
afterEach(async () => {
  closeAllArchives();
  await rm(root, { recursive: true, force: true });
});

it('hands the archive from one computer to another without corrupting it', async () => {
  const a = computer('a');
  const b = computer('b');
  await mkdir(join(root, 'a'));
  a.current = unwrap(await createArchive(a.archivePath, createEmptyDocument()));
  await a.edit('Lazio');
  unwrap(await a.shared.selectFolder(drive));
  expect(unwrap(await a.shared.sync()).decision).toEqual({ action: 'push' });
  expect(a.shared.held).toBe(true);
  expect(await note()).toMatchObject({ state: 'in-uso' });
  await expectOnlyClosedFiles();

  // B starts while A holds the archive.
  unwrap(await b.shared.selectFolder(drive));
  expect(unwrap(await b.shared.sync()).decision).toEqual({
    action: 'wait',
    reason: 'in-use',
  });
  expect(b.shared.snapshot.status).toBe('in-use');

  // A closes; B downloads the copy and works on its own local file.
  unwrap(await a.shared.release());
  expect(await note()).toMatchObject({ state: 'libero' });
  expect(unwrap(await b.shared.sync()).decision).toEqual({ action: 'pull' });
  expect(b.current?.document?.settings.fuelTerritory).toBe('Lazio');
  expect(b.current?.token.documentId).toBe(a.current?.token.documentId);

  await b.edit('Sicilia');
  expect(unwrap(await b.shared.sync()).decision).toEqual({ action: 'push' });
  expect(unwrap(await b.shared.sync()).decision).toEqual({ action: 'none' });
  unwrap(await b.shared.release());
  await expectOnlyClosedFiles();

  // A comes back with nothing new: it takes B's version by itself.
  expect(unwrap(await a.shared.sync()).decision).toEqual({ action: 'pull' });
  expect(a.current?.document?.settings.fuelTerritory).toBe('Sicilia');
  await expectOnlyClosedFiles();
});

it('keeps both versions when two computers changed the archive', async () => {
  const a = computer('a');
  const b = computer('b');
  await mkdir(join(root, 'a'));
  a.current = unwrap(await createArchive(a.archivePath, createEmptyDocument()));
  unwrap(await a.shared.selectFolder(drive));
  unwrap(await a.shared.sync());
  unwrap(await a.shared.release());
  unwrap(await b.shared.selectFolder(drive));
  unwrap(await b.shared.sync());

  // B publishes, while A edited offline.
  await b.edit('Sicilia');
  unwrap(await b.shared.sync());
  unwrap(await b.shared.release());
  await a.edit('Lazio');
  expect(unwrap(await a.shared.sync()).decision).toEqual({ action: 'choose' });
  expect(a.shared.snapshot.status).toBe('diverged');
  expect(a.current?.document?.settings.fuelTerritory).toBe('Lazio');

  // Keeping this computer's version: Drive's one becomes a local safety copy.
  unwrap(await a.shared.resolve('local'));
  const copies = await listLocalCopies(a.archivePath);
  expect(copies.some((copy) => copy.reason === 'drive')).toBe(true);
  expect(unwrap(await b.shared.sync()).decision).toEqual({
    action: 'wait',
    reason: 'in-use',
  });
  unwrap(await a.shared.release());
  expect(unwrap(await b.shared.sync()).decision).toEqual({ action: 'pull' });
  expect(b.current?.document?.settings.fuelTerritory).toBe('Lazio');

  // Keeping Drive's version: the local data become a safety copy of the restore.
  unwrap(await b.shared.release());
  await a.edit('Puglia');
  await b.edit('Molise');
  unwrap(await b.shared.sync());
  unwrap(await b.shared.release());
  expect(unwrap(await a.shared.sync()).decision).toEqual({ action: 'choose' });
  expect(unwrap(await a.shared.resolve('drive')).decision).toEqual({
    action: 'pull',
  });
  expect(a.current?.document?.settings.fuelTerritory).toBe('Molise');
  expect(
    (await listLocalCopies(a.archivePath)).some(
      (copy) => copy.reason === 'restore',
    ),
  ).toBe(true);
  await expectOnlyClosedFiles();
});

it('waits for the copy a note announces and reports Drive conflict copies', async () => {
  const a = computer('a');
  const b = computer('b');
  await mkdir(join(root, 'a'));
  a.current = unwrap(await createArchive(a.archivePath, createEmptyDocument()));
  unwrap(await a.shared.selectFolder(drive));
  unwrap(await a.shared.sync());
  unwrap(await a.shared.release());
  // Drive delivered the note but not yet the copy it names.
  const delivered = await note();
  await writeFile(
    join(drive, NOTE_NAME),
    JSON.stringify({ ...delivered, sha256: 'f'.repeat(64) }),
  );
  unwrap(await b.shared.selectFolder(drive));
  expect(unwrap(await b.shared.sync()).decision).toEqual({
    action: 'wait',
    reason: 'syncing',
  });
  expect(b.current).toBeNull();

  await writeFile(join(drive, NOTE_NAME), JSON.stringify(delivered));
  await writeFile(join(drive, 'Cash (1).sqlite'), 'copia in conflitto');
  expect(unwrap(await b.shared.sync()).decision).toEqual({ action: 'pull' });
  expect(b.shared.snapshot.strays).toEqual(['Cash (1).sqlite']);
});

it('never takes the working folder as the shared folder', async () => {
  const a = computer('a');
  await mkdir(join(root, 'a'));
  a.current = unwrap(await createArchive(a.archivePath, createEmptyDocument()));
  const result = await a.shared.selectFolder(join(root, 'a'));
  expect(result.ok).toBe(false);
});
