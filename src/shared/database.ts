import type { CashError, Result } from '../domain/model';

/** Lifecycle of the active archive (docs/architettura-persistenza.md, D1). */
export type DatabasePhase =
  | 'initializing'
  | 'no-archive'
  | 'opening'
  | 'migrating'
  | 'ready'
  | 'saving'
  | 'restoring'
  | 'read-only'
  | 'recoverable-error'
  | 'blocking-error';
/** Operations that never overlap each other. */
export type DatabaseOperation = 'open' | 'restore' | 'verify';
export interface DatabaseState {
  phase: DatabasePhase;
  operation: DatabaseOperation | null;
  /** The problem behind an error phase, with its recovery action. */
  error: CashError | null;
}
export interface DatabaseApi {
  getState(): Promise<Result<DatabaseState>>;
  copyDiagnostics(): Promise<Result<void>>;
  exportDiagnostics(): Promise<Result<string>>;
  onState(listener: (state: DatabaseState) => void): () => void;
}
