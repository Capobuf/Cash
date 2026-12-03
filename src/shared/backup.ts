import type { CashError, Result } from '../domain/model';
import type { ArchiveSession } from './archive';

export interface BackupConfig {
  installationId: string;
  destination: string;
  enabled: boolean;
  intervalHours: 6 | 12 | 24 | 168;
  retention: 5 | 10 | 20 | 30;
}
/** Classification of a copy (docs/architettura-persistenza.md, D4). */
export type CopyStatus =
  | 'ready'
  | 'needs-migration'
  | 'migratable'
  | 'newer'
  | 'unsupported'
  | 'unavailable'
  | 'damaged'
  | 'pending';
export type CopyKind = 'automatic' | 'manual' | 'safety' | 'legacy';
export interface BackupEntry {
  id: string;
  path: string;
  kind: CopyKind;
  reason?: 'session' | 'migration' | 'restore' | 'quarantine';
  completedAt: string;
  documentId?: string;
  revision?: number;
  /** Time of the saved state the copy holds: with the revision, it identifies the content. */
  updatedAt?: string;
  storageVersion?: number;
  schemaVersion?: number;
  size: number;
  sha256?: string;
  status: CopyStatus;
  error?: CashError;
}
export const isRestorable = (entry: Pick<BackupEntry, 'status'>): boolean =>
  ['ready', 'needs-migration', 'migratable'].includes(entry.status);
export interface BackupState {
  config: BackupConfig | null;
  running: boolean;
  phase?: 'preparing' | 'snapshot' | 'verifying' | 'copying' | 'completing';
  bytesCopied?: number;
  totalBytes?: number;
  operationDocumentId?: string;
  currentRevision?: number;
  /** Most recent verified copy at the destination (automatic or manual). */
  latest: BackupEntry | null;
  /** The saved state of the open archive is not in any verified copy yet. */
  unprotectedChanges: boolean;
  nextAt: string | null;
  entries: BackupEntry[];
  error: CashError | null;
  warning: CashError | null;
  destinationMissing: boolean;
}
export interface BackupApi {
  getState(): Promise<Result<BackupState>>;
  configure(
    input: Pick<BackupConfig, 'enabled' | 'intervalHours' | 'retention'>,
  ): Promise<Result<BackupState>>;
  selectDirectory(): Promise<Result<BackupState>>;
  recreateDirectory(): Promise<Result<BackupState>>;
  run(): Promise<Result<BackupState>>;
  verify(id: string): Promise<Result<BackupState>>;
  verifyFile(): Promise<Result<import('./archive').ArchiveInspection>>;
  restore(id?: string): Promise<Result<ArchiveSession>>;
  openFolder(): Promise<Result<void>>;
  reveal(id: string): Promise<Result<void>>;
  onState(listener: (state: BackupState) => void): () => void;
}
