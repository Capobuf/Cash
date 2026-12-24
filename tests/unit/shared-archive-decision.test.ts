import { describe, expect, it } from 'vitest';
import {
  decideSync,
  type SharedBase,
  type SharedNote,
} from '../../src/shared/shared-archive';

const me = 'pc-casa';
const doc = 'doc-1';
const base: SharedBase = { sha256: 'aaa', documentId: doc, revision: 10 };
const local = (revision = 10, documentId = doc) => ({ documentId, revision });
const note = (overrides: Partial<SharedNote> = {}): SharedNote => ({
  state: 'libero',
  computer: 'UFFICIO',
  computerId: 'pc-ufficio',
  at: '2026-12-20T10:00:00.000Z',
  sha256: 'aaa',
  ...overrides,
});
const decide = (input: Partial<Parameters<typeof decideSync>[0]>) =>
  decideSync({ computerId: me, ...input });

describe('decideSync', () => {
  it('does nothing when neither side changed', () => {
    expect(decide({ base, local: local(), shared: { sha256: 'aaa' } })).toEqual(
      { action: 'none' },
    );
  });

  it('publishes local changes over the copy it last saw', () => {
    expect(
      decide({ base, local: local(12), shared: { sha256: 'aaa' } }),
    ).toEqual({ action: 'push' });
  });

  it('takes a newer copy when this computer changed nothing', () => {
    expect(
      decide({
        base,
        local: local(),
        shared: { sha256: 'bbb', documentId: doc },
        note: note({ sha256: 'bbb' }),
      }),
    ).toEqual({ action: 'pull' });
  });

  it('asks when both sides changed: nothing is overwritten', () => {
    expect(
      decide({
        base,
        local: local(11),
        shared: { sha256: 'bbb', documentId: doc },
        note: note({ sha256: 'bbb' }),
      }),
    ).toEqual({ action: 'choose' });
  });

  it('asks when the local archive is a different one', () => {
    expect(
      decide({ base, local: local(1, 'doc-2'), shared: { sha256: 'aaa' } }),
    ).toEqual({ action: 'choose' });
    expect(
      decide({
        local: local(1, 'doc-2'),
        shared: { sha256: 'bbb', documentId: doc },
      }),
    ).toEqual({ action: 'choose' });
  });

  it('asks on the first link of a computer that already has data', () => {
    expect(
      decide({ local: local(), shared: { sha256: 'aaa', documentId: doc } }),
    ).toEqual({ action: 'choose' });
  });

  it('publishes the first copy and downloads it on a new computer', () => {
    expect(decide({ local: local() })).toEqual({ action: 'push' });
    expect(decide({ shared: { sha256: 'aaa', documentId: doc } })).toEqual({
      action: 'pull',
    });
  });

  it('waits while another computer holds the archive', () => {
    expect(
      decide({
        base,
        local: local(),
        shared: { sha256: 'aaa' },
        note: note({ state: 'in-uso' }),
      }),
    ).toEqual({ action: 'wait', reason: 'in-use' });
  });

  it('waits until Drive delivers the copy the note announces', () => {
    expect(
      decide({
        base,
        local: local(),
        shared: { sha256: 'aaa' },
        note: note({ sha256: 'ccc' }),
      }),
    ).toEqual({ action: 'wait', reason: 'syncing' });
    expect(
      decide({ base, local: local(), note: note({ sha256: 'ccc' }) }),
    ).toEqual({ action: 'wait', reason: 'syncing' });
  });

  it('never recreates a copy that disappeared', () => {
    expect(decide({ base, local: local(12) })).toEqual({
      action: 'wait',
      reason: 'missing',
    });
    expect(decide({})).toEqual({ action: 'wait', reason: 'missing' });
  });

  it('ignores its own note and, on request, the other computer’s', () => {
    expect(
      decide({
        base,
        local: local(12),
        shared: { sha256: 'aaa' },
        note: note({ computerId: me, state: 'in-uso' }),
      }),
    ).toEqual({ action: 'push' });
    expect(
      decide({
        base,
        local: local(12),
        shared: { sha256: 'aaa' },
        note: note({ state: 'in-uso' }),
        ignoreNote: true,
      }),
    ).toEqual({ action: 'push' });
  });
});
