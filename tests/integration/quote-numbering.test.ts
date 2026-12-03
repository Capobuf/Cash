import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyDocument, type Result } from '../../src/domain/model';
import { addQuote, quoteTitle } from '../../src/domain/quotes';
import {
  createArchive,
  saveArchive,
  openArchive,
  closeArchive,
  closeAllArchives,
} from '../../src/native/persistence';
import { comprehensiveDocument } from '../fixtures/sqlite-document';

const directories: string[] = [];
async function directory() {
  const path = await mkdtemp(join(tmpdir(), 'cash-quote-numbering-'));
  directories.push(path);
  return path;
}
function unwrap<T>(result: Result<T>): T {
  if (!result.ok)
    throw new Error(
      `${result.error.message} ${result.error.details?.join(' ')}`,
    );
  return result.value;
}
afterEach(async () => {
  closeAllArchives();
  for (const path of directories.splice(0))
    if (resolve(path).startsWith(resolve(tmpdir()) + sep))
      await rm(path, { recursive: true, force: true });
});

describe('numerazione persistente dei preventivi', () => {
  it('apre i preventivi esistenti e conserva titolo personalizzato e ripristino dopo riapertura SQLite', async () => {
    const path = join(await directory(), 'Cash.sqlite');
    const document = comprehensiveDocument();
    const before = structuredClone(document.quotes[0]!);
    let session = unwrap(await createArchive(path, document));
    closeArchive(path);
    session = unwrap(await openArchive(path));
    expect(session.document!.quotes[0]).toEqual(before);
    expect(session.document!.quotes[0]).not.toHaveProperty('customTitle');
    const automaticTitle = quoteTitle(before);
    let next = structuredClone(session.document!);
    next.quotes[0]!.customTitle = 'Configurazione rete sede nord';
    unwrap(await saveArchive(path, next, session.token));
    closeArchive(path);
    session = unwrap(await openArchive(path));
    const renamed = session.document!.quotes[0]!;
    expect(quoteTitle(renamed)).toBe('Configurazione rete sede nord');
    expect({ ...renamed, customTitle: undefined }).toEqual(before);
    expect(session.document!.nextQuoteNumber).toBe(document.nextQuoteNumber);
    next = structuredClone(session.document!);
    delete next.quotes[0]!.customTitle;
    unwrap(await saveArchive(path, next, session.token));
    closeArchive(path);
    session = unwrap(await openArchive(path));
    expect(quoteTitle(session.document!.quotes[0]!)).toBe(automaticTitle);
    expect(session.document!.quotes[0]).not.toHaveProperty('customTitle');
  });
  it('conserva numero e progressivo alla riapertura e dopo eliminazione del numero più alto', async () => {
    const path = join(await directory(), 'Cash.sqlite');
    let session = unwrap(await createArchive(path, createEmptyDocument()));
    let document = structuredClone(session.document!);
    addQuote(document);
    addQuote(document);
    session = unwrap(await saveArchive(path, document, session.token));
    closeArchive(path);
    session = unwrap(await openArchive(path));
    expect(session.document).toMatchObject({
      nextQuoteNumber: 3,
      quotes: [{ number: 1 }, { number: 2 }],
    });
    document = structuredClone(session.document!);
    document.quotes.pop();
    session = unwrap(await saveArchive(path, document, session.token));
    closeArchive(path);
    session = unwrap(await openArchive(path));
    document = structuredClone(session.document!);
    expect(addQuote(document).number).toBe(3);
    session = unwrap(await saveArchive(path, document, session.token));
    expect(session.document).toMatchObject({
      nextQuoteNumber: 4,
      quotes: [{ number: 1 }, { number: 3 }],
    });
    const invalid = structuredClone(session.document!);
    invalid.quotes[1]!.number = 1;
    expect(await saveArchive(path, invalid, session.token)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION' },
    });
    invalid.quotes.pop();
    invalid.nextQuoteNumber = 2;
    expect(await saveArchive(path, invalid, session.token)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION' },
    });
    const db = new DatabaseSync(path);
    try {
      expect(() => db.exec('UPDATE quotes SET number=1')).toThrow();
      expect(() => db.exec('UPDATE quotes SET number=0')).toThrow();
    } finally {
      db.close();
    }
  });

  it('annulla insieme inserimento e incremento quando la scrittura fallisce', async () => {
    const path = join(await directory(), 'Cash.sqlite');
    const session = unwrap(await createArchive(path, createEmptyDocument()));
    const document = structuredClone(session.document!);
    addQuote(document);
    const db = new DatabaseSync(path);
    try {
      db.exec(
        "CREATE TRIGGER fail_quote BEFORE INSERT ON quotes BEGIN SELECT RAISE(ABORT, 'write failure'); END;",
      );
    } finally {
      db.close();
    }
    expect((await saveArchive(path, document, session.token)).ok).toBe(false);
    closeArchive(path);
    const reopened = unwrap(await openArchive(path));
    expect(reopened.document).toMatchObject({ nextQuoteNumber: 1, quotes: [] });
    const retryDb = new DatabaseSync(path);
    try {
      retryDb.exec('DROP TRIGGER fail_quote');
    } finally {
      retryDb.close();
    }
    const saved = unwrap(await saveArchive(path, document, reopened.token));
    expect(saved.document).toMatchObject({
      nextQuoteNumber: 2,
      quotes: [{ number: 1 }],
    });
  });
});
