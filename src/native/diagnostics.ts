import { appendFile, mkdir, readFile, rename, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { CashError, CashErrorCode } from '../domain/model';

type Tagged = Error & { cashCode: CashErrorCode };

/** An error that surfaces as the given code, keeping its original cause. */
export function tagged(
  code: CashErrorCode,
  message: string,
  cause?: unknown,
): Tagged {
  return Object.assign(
    new Error(message, cause === undefined ? undefined : { cause }),
    { cashCode: code },
  );
}

// Primary SQLite result codes (errcode & 0xff) and Node system codes.
const sqliteCodes: Record<number, CashErrorCode> = {
  3: 'PERMISSION_DENIED',
  5: 'DB_BUSY',
  6: 'DB_BUSY',
  8: 'PERMISSION_DENIED',
  11: 'DB_CORRUPT',
  13: 'DISK_FULL',
  26: 'DB_CORRUPT',
};
const systemCodes: Record<string, CashErrorCode> = {
  ENOENT: 'FILE_NOT_FOUND',
  EEXIST: 'CONFLICT',
  EBUSY: 'DB_BUSY',
  ENOSPC: 'DISK_FULL',
  EDQUOT: 'DISK_FULL',
  EACCES: 'PERMISSION_DENIED',
  EPERM: 'PERMISSION_DENIED',
  EROFS: 'PERMISSION_DENIED',
};
// Causes the user can act on win over the operation that failed.
const environmental = new Set<CashErrorCode>([
  'DB_BUSY',
  'DB_CORRUPT',
  'DISK_FULL',
  'PERMISSION_DENIED',
  'FILE_NOT_FOUND',
  'SCHEMA_NEWER',
  'SCHEMA_UNSUPPORTED',
]);

function chain(cause: unknown): unknown[] {
  const links: unknown[] = [];
  const queue = [cause];
  while (queue.length && links.length < 10) {
    const link = queue.shift();
    if (link === undefined || link === null || links.includes(link)) continue;
    links.push(link);
    if (typeof link === 'object') {
      if (link instanceof AggregateError) queue.push(...link.errors);
      if ('cause' in link) queue.push(link.cause);
    }
  }
  return links;
}

function codeOf(link: unknown): CashErrorCode | undefined {
  if (!link || typeof link !== 'object') return undefined;
  const value = link as {
    cashCode?: CashErrorCode;
    errcode?: unknown;
    code?: unknown;
  };
  return (
    value.cashCode ??
    (typeof value.errcode === 'number'
      ? sqliteCodes[value.errcode & 0xff]
      : undefined) ??
    (typeof value.code === 'string' ? systemCodes[value.code] : undefined)
  );
}

function classify(cause: unknown, fallback: CashErrorCode): CashErrorCode {
  let operation: CashErrorCode | undefined;
  for (const link of chain(cause)) {
    const code = codeOf(link);
    if (!code) continue;
    if (environmental.has(code)) return code;
    operation ??= code;
  }
  return operation ?? fallback;
}

/** Every cause, outermost first, with its SQLite or system codes. */
export function describe(cause: unknown): string[] {
  return chain(cause).map((link) => {
    if (!link || typeof link !== 'object') return String(link);
    const value = link as Partial<Error> & {
      cashCode?: string;
      code?: unknown;
      errcode?: unknown;
      errstr?: unknown;
      syscall?: unknown;
    };
    const codes = [
      value.cashCode,
      typeof value.code === 'string' ? value.code : undefined,
      typeof value.errcode === 'number' ? `SQLite ${value.errcode}` : undefined,
      typeof value.errstr === 'string' ? value.errstr : undefined,
      typeof value.syscall === 'string' ? value.syscall : undefined,
    ].filter(Boolean);
    const message =
      value.message ??
      (link instanceof Error ? String(link) : JSON.stringify(link));
    return `${value.name && value.name !== 'Error' ? `${value.name}: ` : ''}${message}${codes.length ? ` [${codes.join(', ')}]` : ''}`;
  });
}

const actions: Partial<Record<CashErrorCode, string>> = {
  DB_BUSY:
    'Chiudi gli altri programmi che usano l’archivio e riprova fra qualche istante.',
  DB_CORRUPT:
    'Ripristina i dati da una copia: Impostazioni → Dati e backup → Ripristina dati.',
  DISK_FULL: 'Libera spazio su disco e riprova.',
  PERMISSION_DENIED:
    'Verifica i permessi della cartella oppure scegli un’altra posizione.',
  SCHEMA_NEWER: 'Aggiorna Cash all’ultima versione.',
  SCHEMA_UNSUPPORTED:
    'Apri l’archivio con la versione di Cash che lo ha creato ed esporta una copia, oppure ripristina un backup più recente.',
  MIGRATION_FAILED:
    'I dati originali sono intatti. Riprova; se l’errore persiste, ripristina un backup o copia le informazioni diagnostiche.',
  ROLLBACK_FAILED:
    'Chiudi Cash e riaprilo: SQLite completerà il recupero. Poi verifica i dati.',
};

/** The CashError for a database operation, keeping the full cause chain. */
export function databaseError(
  cause: unknown,
  fallback: CashErrorCode,
  message: string,
  source: 'archive' | 'backup',
  action?: string,
): CashError {
  const code = classify(cause, fallback);
  const resolved = action ?? actions[code];
  return {
    code,
    source,
    message,
    ...(resolved ? { action: resolved } : {}),
    details: describe(cause),
  };
}

// Local event log ------------------------------------------------------------

const LOG_LIMIT = 512 * 1024;
let settings: { directory: string; appVersion: string } | undefined;
let writes: Promise<void> = Promise.resolve();

export function configureDiagnostics(next: typeof settings): void {
  settings = next;
}

const home = homedir();
/** Removes the user's home folder (and so their account name) from text. */
export function anonymize(text: string): string {
  let result = text;
  for (const form of [
    home,
    home.replaceAll('\\', '\\\\'),
    home.replaceAll('\\', '/'),
  ])
    if (form) result = result.split(form).join('~');
  return result;
}

interface DatabaseEvent {
  operation: string;
  operationId?: string;
  phase?: string;
  outcome: 'ok' | 'error';
  storageVersion?: number;
  schemaVersion?: number;
  error?: CashError;
  rollback?: 'ok' | 'failed' | 'not-needed';
  recoverable?: boolean;
  detail?: Record<string, string | number | boolean | undefined>;
}

/** Appends one JSON line; never throws and never blocks the caller's result. */
export function logEvent(event: DatabaseEvent): Promise<void> {
  const config = settings;
  if (!config) return writes;
  const line = `${anonymize(
    JSON.stringify({
      at: new Date().toISOString(),
      app: config.appVersion,
      ...event,
    }),
  )}\n`;
  writes = writes.then(async () => {
    try {
      await mkdir(config.directory, { recursive: true });
      const file = join(config.directory, 'database.log');
      const size = await stat(file).then(
        (info) => info.size,
        () => 0,
      );
      if (size + line.length > LOG_LIMIT)
        await rename(file, join(config.directory, 'database.1.log'));
      await appendFile(file, line, 'utf8');
    } catch {
      // Diagnostics must never turn into a database failure.
    }
  });
  return writes;
}

async function recentEvents(limit: number): Promise<string[]> {
  if (!settings) return [];
  const lines: string[] = [];
  for (const name of ['database.1.log', 'database.log']) {
    try {
      lines.push(
        ...(await readFile(join(settings.directory, name), 'utf8'))
          .split('\n')
          .filter(Boolean),
      );
    } catch {
      // A missing log file is simply empty.
    }
  }
  return lines.slice(-limit);
}

/** Plain-text report for support: no data, credentials or file names. */
export async function diagnosticReport(
  sections: Record<string, unknown>,
): Promise<string> {
  await writes;
  const text = [
    'Cash — informazioni diagnostiche',
    `Generato: ${new Date().toISOString()}`,
    ...Object.entries(sections).map(
      ([key, value]) =>
        `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
    ),
    '',
    'Eventi recenti del database:',
    ...(await recentEvents(80)),
  ].join('\n');
  return (
    anonymize(text)
      // A whole path first: its folders and a name with spaces say as much.
      .replace(/(?:[a-z]:|~)[\\/][^"'\r\n]*?\.(sqlite|json)\b/gi, '<file>.$1')
      // The lookbehind keeps this linear: a name only starts after a separator.
      .replace(/(?<=^|[\\/\s"'])[^\\/\s"']+\.(sqlite|json)\b/gim, '<file>.$1')
  );
}
