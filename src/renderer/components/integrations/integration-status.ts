import { useEffect, useState } from 'react';
import type { CashDocument } from '../../../domain/model';
import type { AppState } from '../../state';
import type { SettingsTone } from '@/components/settings/SettingsLayout';
import type { FicUiState } from './FicWizard';

export type FicStatus =
  'not-configured' | 'disabled' | 'needs-device' | 'error' | 'active';

/**
 * State of Fatture in Cloud for this archive on this computer. A token proves
 * only that a credential exists: «Attiva» never claims a verified connection.
 */
export function ficStatus(
  fic: CashDocument['settings']['fic'],
  ficUi: Pick<FicUiState, 'hasToken' | 'connectionError'>,
): FicStatus {
  if (!fic.company || !fic.product) return 'not-configured';
  if (!fic.enabled) return 'disabled';
  if (ficUi.connectionError || fic.lastVerification?.result === 'error')
    return 'error';
  if (!ficUi.hasToken) return 'needs-device';
  return 'active';
}

export const ficStatusView: Record<
  FicStatus,
  { label: string; tone: SettingsTone; action: string; description: string }
> = {
  'not-configured': {
    label: 'Non configurata',
    tone: 'neutral',
    action: 'Configura',
    description: 'Collega un’azienda per clienti, preventivi e fiscalità.',
  },
  disabled: {
    label: 'Disattivata',
    tone: 'neutral',
    action: 'Gestisci',
    description:
      'La configurazione è conservata, ma Cash non la usa finché non la riattivi.',
  },
  'needs-device': {
    label: 'Da configurare su questa postazione',
    tone: 'warning',
    action: 'Configura',
    description:
      'L’archivio è collegato, ma su questo computer manca il token di accesso.',
  },
  error: {
    label: 'Errore di collegamento',
    tone: 'error',
    action: 'Risolvi problema',
    description:
      'L’ultima operazione non è riuscita: controlla credenziali e permessi.',
  },
  active: {
    label: 'Attiva',
    tone: 'success',
    action: 'Gestisci',
    description:
      'Collegamento configurato e credenziale presente su questa postazione.',
  },
};

export interface OrsVerification {
  ok: boolean;
  message: string;
}

/**
 * The OpenRouteService key stored on this computer: whether it exists (local
 * read only) and, separately, the outcome of a verification asked by the user
 * in this session. Nothing is checked remotely by opening a page.
 */
export function useOrsCredential(appState: AppState) {
  const [hasKey, setHasKey] = useState<boolean>();
  const [readError, setReadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<OrsVerification>();
  useEffect(() => {
    let active = true;
    void window.cash.ors.hasApiKey().then((result) => {
      if (!active) return;
      if (result.ok) setHasKey(result.value);
      else {
        setReadError(true);
        setOutcome({ ok: false, message: result.error.message });
        appState.setError(result.error);
      }
    });
    return () => {
      active = false;
    };
  }, [appState]);
  /** Saves a new key first, when given, then checks the connection. */
  const verify = async (apiKey: string): Promise<boolean> => {
    setBusy(true);
    setOutcome(undefined);
    if (apiKey.trim()) {
      const saved = await window.cash.ors.setApiKey(apiKey);
      if (!saved.ok) {
        setBusy(false);
        appState.setError(saved.error);
        return false;
      }
      setHasKey(true);
      setReadError(false);
    }
    const result = await window.cash.ors.verify();
    setBusy(false);
    setOutcome(
      result.ok
        ? { ok: true, message: 'Connessione verificata.' }
        : {
            ok: false,
            message: [result.error.message, result.error.action]
              .filter(Boolean)
              .join(' '),
          },
    );
    return Boolean(apiKey.trim());
  };
  return { hasKey, readError, busy, outcome, verify };
}

export type OrsCredential = ReturnType<typeof useOrsCredential>;

export function orsStatusView(ors: OrsCredential): {
  label: string;
  tone: SettingsTone;
  action: string;
  description: string;
} {
  if (ors.busy)
    return {
      label: 'Verifica in corso',
      tone: 'pending',
      action: 'Gestisci',
      description: 'Verifica della connessione in corso.',
    };
  if (ors.outcome?.ok)
    return {
      label: 'Connessione verificata',
      tone: 'success',
      action: 'Gestisci',
      description: 'Verifica riuscita in questa sessione.',
    };
  if (ors.readError)
    return {
      label: 'Chiave non leggibile',
      tone: 'error',
      action: 'Risolvi problema',
      description: 'Non è stato possibile leggere la chiave salvata.',
    };
  if (ors.outcome)
    return {
      label: 'Verifica non riuscita',
      tone: 'error',
      action: 'Risolvi problema',
      description: ors.outcome.message,
    };
  if (ors.hasKey === undefined)
    return {
      label: 'Lettura della chiave…',
      tone: 'pending',
      action: 'Gestisci',
      description: 'Lettura della chiave salvata su questa postazione.',
    };
  return ors.hasKey
    ? {
        label: 'Chiave presente',
        tone: 'neutral',
        action: 'Gestisci',
        description:
          'Chiave salvata su questa postazione; connessione non ancora verificata.',
      }
    : {
        label: 'Non configurata',
        tone: 'neutral',
        action: 'Configura',
        description: 'Serve una API key per indirizzi, coordinate e percorsi.',
      };
}
