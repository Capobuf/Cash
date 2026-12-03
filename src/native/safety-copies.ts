import { randomUUID } from 'node:crypto';
import {
  link,
  mkdir,
  readdir,
  rename,
  rm,
  stat,
  statfs,
} from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import type { ConcurrencyToken } from '../shared/archive';
import { tagged } from './diagnostics';
import {
  APPLICATION_ID,
  STORAGE_VERSION,
  checkIntegrity,
  readDocument,
  readHeader,
} from './sqlite-document';

// Local copies that protect operations on the active archive. They live next
// to it (the active archive is always on a local disk), so they work even when
// the backup destination is offline. See docs/architettura-persistenza.md, D4.

export type SafetyReason = 'session' | 'migration' | 'restore';
export const safetyName =
  /^Cash-(\d{8}T\d{9}Z)-rev(\d+)-[a-f0-9-]{36}-(session|migration|restore)\.sqlite$/;
const KEEP_RECENT = 5;
const KEEP_DAYS = 30;

export function safetyFolder(archivePath: string): string {
  return join(
    dirname(archivePath),
    'Cash-Sicurezza',
    basename(archivePath, extname(archivePath)),
  );
}

export const stampOf = (date: Date) => date.toISOString().replace(/[-:.]/g, '');
export const dateOfStamp = (stamp: string) =>
  `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}.${stamp.slice(15, 18)}Z`;

/** Refuses an operation that cannot fit on the disk before starting it. */
export async function ensureSpace(
  directory: string,
  bytes: number,
): Promise<void> {
  const info = await statfs(directory);
  if (Number(info.bavail) * Number(info.bsize) < bytes)
    throw tagged(
      'DISK_FULL',
      `Spazio insufficiente: servono almeno ${Math.ceil(bytes / 1048576)} MB liberi.`,
    );
}

async function archiveSize(path: string): Promise<number> {
  let size = (await stat(path)).size;
  try {
    size += (await stat(`${path}-wal`)).size;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
  }
  return size;
}

/**
 * Verified, self-contained copy of an archive of any supported storage
 * version. The copy is published with an exclusive link: never overwrites.
 */
export async function createSafetyCopy(
  archivePath: string,
  reason: SafetyReason,
  expected?: ConcurrencyToken,
): Promise<string> {
  const folder = safetyFolder(archivePath);
  await mkdir(folder, { recursive: true });
  await ensureSpace(folder, (await archiveSize(archivePath)) + 1048576);
  const temp = join(folder, `.${randomUUID()}.tmp`);
  let source: DatabaseSync | undefined;
  let copy: DatabaseSync | undefined;
  try {
    source = new DatabaseSync(archivePath, { readOnly: true });
    await backup(source, temp);
    source.close();
    source = undefined;
    copy = new DatabaseSync(temp);
    if (
      copy.prepare('PRAGMA application_id').get()!.application_id !==
      APPLICATION_ID
    )
      throw tagged('DB_CORRUPT', 'Il database SQLite non è un archivio Cash.');
    checkIntegrity(copy, true);
    const header = readHeader(copy);
    if (
      expected &&
      (header.documentId !== expected.documentId ||
        header.revision !== expected.revision)
    )
      throw tagged(
        'CONFLICT',
        'Archivio modificato durante la copia di sicurezza.',
      );
    if (
      Number(copy.prepare('PRAGMA user_version').get()!.user_version) ===
      STORAGE_VERSION
    )
      readDocument(copy);
    if (
      copy.prepare('PRAGMA journal_mode=DELETE').get()!.journal_mode !==
      'delete'
    )
      throw new Error(
        'Impossibile chiudere la copia di sicurezza come file autonomo.',
      );
    copy.close();
    copy = undefined;
    const final = join(
      folder,
      `Cash-${stampOf(new Date())}-rev${header.revision}-${randomUUID()}-${reason}.sqlite`,
    );
    await link(temp, final);
    return final;
  } catch (cause) {
    throw tagged('BACKUP_FAILED', 'Copia di sicurezza non riuscita.', cause);
  } finally {
    copy?.close();
    source?.close();
    await rm(temp, { force: true });
  }
}

export interface LocalCopy {
  path: string;
  name: string;
  kind: 'safety' | 'legacy';
  reason?: SafetyReason | 'quarantine';
  createdAt: string;
  revision?: number;
}

async function files(directory: string): Promise<string[]> {
  try {
    return (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw cause;
  }
}

/** Safety copies, quarantined archives and copies left by earlier releases. */
export async function listLocalCopies(
  archivePath: string,
): Promise<LocalCopy[]> {
  const copies: LocalCopy[] = [];
  const folder = safetyFolder(archivePath);
  for (const name of await files(folder)) {
    const match = safetyName.exec(name);
    if (match)
      copies.push({
        path: join(folder, name),
        name,
        kind: 'safety',
        reason: match[3] as SafetyReason,
        createdAt: dateOfStamp(match[1]!),
        revision: Number(match[2]),
      });
  }
  try {
    for (const entry of await readdir(folder, { withFileTypes: true }))
      if (entry.isDirectory() && /^quarantena-/.test(entry.name)) {
        const name = basename(archivePath);
        const path = join(folder, entry.name, name);
        try {
          const info = await stat(path);
          copies.push({
            path,
            name: `${entry.name}/${name}`,
            kind: 'safety',
            reason: 'quarantine',
            createdAt: info.mtime.toISOString(),
          });
        } catch (cause) {
          if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
        }
      }
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
  }
  // Names used up to v0.1.7 and by the first SQLite releases, next to the archive.
  const base = basename(archivePath, extname(archivePath));
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const legacy = new RegExp(
    `^(?:${escape(base)}\\.backup\\.sqlite|${escape(basename(archivePath))}\\.schema-v\\d+\\.[a-f0-9-]{36}\\.sqlite|${escape(base)}\\.(?:prima-ripristino|backup-conservato)\\.[^\\\\/]+\\.sqlite)$`,
  );
  for (const name of await files(dirname(archivePath)))
    if (legacy.test(name)) {
      const path = join(dirname(archivePath), name);
      copies.push({
        path,
        name,
        kind: 'legacy',
        createdAt: (await stat(path)).mtime.toISOString(),
      });
    }
  return copies;
}

/**
 * Safety retention: per reason, keep the 5 most recent and every copy younger
 * than 30 days. Only copies that `stillReadable` confirms are ever removed.
 */
export async function pruneSafetyCopies(
  archivePath: string,
  stillReadable: (path: string) => Promise<boolean>,
): Promise<void> {
  const limit = Date.now() - KEEP_DAYS * 86_400_000;
  const copies = (await listLocalCopies(archivePath))
    .filter((copy) => copy.kind === 'safety' && copy.reason !== 'quarantine')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const seen = new Map<string, number>();
  for (const copy of copies) {
    const rank = (seen.get(copy.reason!) ?? 0) + 1;
    seen.set(copy.reason!, rank);
    if (rank <= KEEP_RECENT || Date.parse(copy.createdAt) >= limit) continue;
    if (await stillReadable(copy.path)) await rm(copy.path);
  }
}

/**
 * Moves an archive that cannot be used, with its -wal and -shm, out of the
 * way without changing its bytes. Nothing is left half-moved: on failure the
 * files go back where they were.
 */
export async function quarantine(archivePath: string): Promise<string> {
  const folder = join(
    safetyFolder(archivePath),
    `quarantena-${stampOf(new Date())}-${randomUUID().slice(0, 8)}`,
  );
  await mkdir(folder, { recursive: true });
  const target = join(folder, basename(archivePath));
  try {
    await rename(archivePath, target);
  } catch (cause) {
    throw tagged(
      'RESTORE_FAILED',
      'Impossibile mettere in quarantena l’archivio.',
      cause,
    );
  }
  const moved: string[] = [];
  try {
    for (const suffix of ['-wal', '-shm']) {
      try {
        await rename(`${archivePath}${suffix}`, `${target}${suffix}`);
        moved.push(suffix);
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
      }
    }
  } catch (cause) {
    for (const suffix of moved.reverse())
      await rename(`${target}${suffix}`, `${archivePath}${suffix}`).catch(
        () => undefined,
      );
    await rename(target, archivePath).catch(() => undefined);
    throw tagged(
      'RESTORE_FAILED',
      'Impossibile mettere in quarantena l’archivio.',
      cause,
    );
  }
  return target;
}
