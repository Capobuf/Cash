import { beforeEach, expect, it, vi } from 'vitest';
import {
  deleteFicToken,
  hasFicToken,
  hasOrsApiKey,
  requireFicToken,
  requireOrsApiKey,
  setFicToken,
  setOrsApiKey,
} from '../../src/native/credentials';

// The native module itself is tried in credentials-windows.test.ts; here the
// rules Cash puts on top of it.
const keyring = vi.hoisted(() => ({
  store: new Map<string, string>(),
  broken: false,
}));
vi.mock('@zowe/secrets-for-zowe-sdk', () => {
  const guard = () => {
    if (keyring.broken) throw new Error('keyring unavailable');
  };
  return {
    keyring: {
      getPassword: async (_service: string, account: string) => {
        guard();
        return keyring.store.get(account) ?? null;
      },
      setPassword: async (_service: string, account: string, value: string) => {
        guard();
        keyring.store.set(account, value);
      },
      deletePassword: async (_service: string, account: string) => {
        guard();
        return keyring.store.delete(account);
      },
    },
  };
});

beforeEach(() => {
  keyring.store.clear();
  keyring.broken = false;
});

it('senza credenziale salvata la segnala assente e non ne restituisce una', async () => {
  expect(await hasFicToken()).toEqual({ ok: true, value: false });
  expect(await requireFicToken()).toMatchObject({
    ok: false,
    error: { code: 'CREDENTIALS' },
  });
});

it('rifiuta una credenziale vuota e salva le altre senza spazi attorno', async () => {
  expect(await setFicToken('   ')).toMatchObject({
    ok: false,
    error: { code: 'VALIDATION' },
  });
  expect(keyring.store.size).toBe(0);
  expect((await setFicToken('  token  ')).ok).toBe(true);
  expect(await requireFicToken()).toEqual({ ok: true, value: 'token' });
  expect(await hasFicToken()).toEqual({ ok: true, value: true });
});

it('tiene separati token Fatture in Cloud e chiave OpenRouteService', async () => {
  await setFicToken('token');
  expect(await hasOrsApiKey()).toEqual({ ok: true, value: false });
  await setOrsApiKey('chiave');
  expect((await deleteFicToken()).ok).toBe(true);
  expect(await hasFicToken()).toEqual({ ok: true, value: false });
  expect(await requireOrsApiKey()).toEqual({ ok: true, value: 'chiave' });
});

it('un gestore credenziali non disponibile è un errore, mai un’eccezione', async () => {
  keyring.broken = true;
  for (const result of [
    await hasFicToken(),
    await requireFicToken(),
    await setFicToken('token'),
    await deleteFicToken(),
  ])
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'CREDENTIALS' },
    });
});
