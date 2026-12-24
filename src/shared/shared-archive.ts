import type { CashError, Result } from '../domain/model';

/**
 * The hand-off note next to the shared copy (`Cash-stato.json`): who holds the
 * archive and which copy they last published. Drive may deliver it before or
 * after the copy itself, so it is advice, never a lock.
 */
export interface SharedNote {
  state: 'in-uso' | 'libero';
  computer: string;
  computerId: string;
  at: string;
  /** SHA-256 of the shared copy as its writer published it. */
  sha256?: string;
}

/** The shared copy this computer last read or wrote. */
export interface SharedBase {
  sha256: string;
  documentId: string;
  /** Revision of the local archive that holds exactly that copy. */
  revision: number;
}

export type SharedWait = 'in-use' | 'syncing' | 'missing';
export type SharedDecision =
  | { action: 'none' }
  | { action: 'push' }
  | { action: 'pull' }
  | { action: 'choose' }
  | { action: 'wait'; reason: SharedWait };

/**
 * What to do with the local archive and the shared copy. Changes are detected
 * by content (SHA-256), never by revision numbers: two computers can reach the
 * same revision with different data.
 */
export function decideSync(input: {
  base?: SharedBase;
  local?: { documentId: string; revision: number };
  shared?: { sha256: string; documentId?: string };
  note?: SharedNote;
  computerId: string;
  ignoreNote?: boolean;
}): SharedDecision {
  const { base, local, shared, note } = input;
  const other = note && note.computerId !== input.computerId;
  if (!input.ignoreNote && other && note.state === 'in-uso')
    return { action: 'wait', reason: 'in-use' };
  // The note announces a copy that Drive has not delivered yet.
  if (
    !input.ignoreNote &&
    other &&
    note.sha256 &&
    note.sha256 !== shared?.sha256
  )
    return { action: 'wait', reason: 'syncing' };
  if (!shared)
    return !base && local
      ? { action: 'push' }
      : { action: 'wait', reason: 'missing' };
  if (!local) return { action: 'pull' };
  const sharedChanged = !base || shared.sha256 !== base.sha256;
  // An unchanged copy is the base itself, whose identity is known.
  const sharedDocument = sharedChanged ? shared.documentId : base.documentId;
  if (sharedDocument !== local.documentId) return { action: 'choose' };
  const localChanged =
    !base ||
    base.documentId !== local.documentId ||
    base.revision !== local.revision;
  if (!sharedChanged) return { action: localChanged ? 'push' : 'none' };
  return { action: localChanged ? 'choose' : 'pull' };
}

export type SharedStatus =
  | 'off'
  | 'synced'
  | 'syncing'
  | 'in-use'
  | 'waiting-drive'
  | 'missing'
  | 'diverged'
  | 'error';
export interface SharedState {
  folder: string | null;
  status: SharedStatus;
  /** Who holds the archive, when another computer does. */
  holder?: { computer: string; since: string };
  lastSyncAt?: string;
  /** Other `Cash*.sqlite` files in the folder, such as Drive conflict copies. */
  strays: string[];
  error?: CashError;
}
export interface SharedApi {
  getState(): Promise<Result<SharedState>>;
  /** Chooses the Google Drive folder and synchronizes at once. */
  selectFolder(): Promise<Result<SharedState>>;
  sync(): Promise<Result<SharedState>>;
  disable(): Promise<Result<SharedState>>;
  onState(listener: (state: SharedState) => void): () => void;
}
