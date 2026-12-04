import {
  CalendarRange,
  ChevronRight,
  Landmark,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { CashDocument } from '../../../domain/model';
import { protectionState } from '@/components/DataBackupPanel';
import type { FicUiState } from '@/components/integrations/FicWizard';
import {
  ficStatus,
  ficStatusView,
  orsStatusView,
  type OrsCredential,
} from '@/components/integrations/integration-status';
import {
  FicIcon,
  OrsIcon,
  type IconComponent,
} from '@/components/integrations/integration-icons';
import {
  SettingsPageFrame,
  SettingsPageHeader,
  SettingsSection,
  SettingsStatus,
  type SettingsTone,
} from '@/components/settings/SettingsLayout';
import { Button } from '@/components/ui/button';
import { useCashUpdateStatus } from '@/components/UpdatesPanel';
import type { CashUpdateStatus } from '../../../shared/ipc';
import type { SettingsLocation } from '../../settings-navigation';
import type { AppState } from '../../state';
import { profileStatus } from './ProfilesSettings';

interface Attention {
  key: string;
  tone: Extract<SettingsTone, 'warning' | 'error'>;
  title: string;
  description: string;
  action: string;
  target: SettingsLocation;
}

const date = (value: string) =>
  new Date(value).toLocaleString('it-IT', {
    dateStyle: 'short',
    timeStyle: 'short',
  });

function updateSummary(update: CashUpdateStatus | null): {
  tone: SettingsTone;
  label: string;
} {
  switch (update?.phase) {
    case undefined:
      return { tone: 'pending', label: 'Lettura in corso' };
    case 'idle':
      return { tone: 'neutral', label: 'Verifica non ancora effettuata' };
    case 'checking':
      return { tone: 'pending', label: 'Verifica in corso' };
    case 'up-to-date':
      return { tone: 'success', label: 'Versione più recente' };
    case 'available':
      return {
        tone: 'warning',
        label: `Versione ${update.availableVersion} disponibile`,
      };
    case 'downloading':
      return { tone: 'pending', label: 'Download in corso' };
    case 'ready':
      return { tone: 'warning', label: 'Pronto per l’installazione' };
    case 'error':
      return { tone: 'error', label: 'Aggiornamento non riuscito' };
    case 'unsupported':
      return { tone: 'neutral', label: 'Aggiornamento manuale' };
  }
}

/** A summary that opens its destination: the whole tile is one button. */
function OverviewTile({
  icon: Icon,
  title,
  status,
  children,
  onClick,
}: {
  icon: IconComponent;
  title: string;
  status: { tone: SettingsTone; label: string };
  children?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group/tile flex min-w-0 items-start gap-3 rounded-xl bg-card p-4 text-left text-sm shadow-sm ring-1 ring-border transition-colors outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted">
        <Icon aria-hidden="true" className="size-4.5" strokeWidth={1.75} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="font-medium">{title}</span>
        <SettingsStatus tone={status.tone}>{status.label}</SettingsStatus>
        {children ? (
          <span className="text-[13px] text-muted-foreground">{children}</span>
        ) : null}
      </span>
      <ChevronRight
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover/tile:translate-x-0.5 motion-reduce:transition-none"
      />
    </button>
  );
}

/**
 * Impostazioni → Panoramica: what is configured, what needs attention and
 * where to act. Reads only states Cash already has; starts nothing.
 */
export function SettingsOverview({
  doc,
  appState,
  ficUi,
  ors,
  year,
  onNavigate,
}: {
  doc: CashDocument;
  appState: AppState;
  ficUi: FicUiState;
  ors: OrsCredential;
  /** The year selected in Cash. */
  year: number;
  onNavigate: (location: SettingsLocation) => void;
}) {
  const update = useCashUpdateStatus();
  const profile = doc.profiles.find((entry) => entry.year === year);
  const backup = appState.backup;
  const protection =
    appState.backupLoading && !backup
      ? {
          tone: 'pending' as const,
          label: 'Lettura in corso',
          explanation: '',
        }
      : protectionState(backup, appState.backupError);
  const fic = ficStatusView[ficStatus(doc.settings.fic, ficUi)];
  const orsView = orsStatusView(ors);

  const attention: Attention[] = [];
  const backupProblem =
    appState.backupError ?? backup?.error ?? backup?.warning;
  if (backupProblem)
    attention.push({
      key: 'backup',
      tone: 'error',
      title: 'Backup da verificare',
      description: backupProblem.message,
      action: 'Apri Dati e backup',
      target: { page: 'data' },
    });
  else if (backup && !backup.running && !backup.latest)
    attention.push({
      key: 'backup',
      tone: 'warning',
      title: 'Archivio senza backup valido',
      description:
        'Non esiste ancora una copia verificata: crea il primo backup.',
      action: 'Apri Dati e backup',
      target: { page: 'data' },
    });
  else if (backup?.unprotectedChanges && backup.config?.enabled === false)
    attention.push({
      key: 'backup',
      tone: 'warning',
      title: 'Ultime modifiche non protette',
      description:
        'Il backup automatico è disattivato e le modifiche più recenti non sono in nessuna copia.',
      action: 'Apri Dati e backup',
      target: { page: 'data' },
    });
  if (!profile)
    attention.push({
      key: 'profile',
      tone: 'warning',
      title: `Profilo ${year} mancante`,
      description:
        'Senza profilo annuale Cash non può calcolare il tuo riferimento economico.',
      action: 'Apri Profili annuali',
      target: { page: 'profiles' },
    });
  else if (!profile.confirmed)
    attention.push({
      key: 'profile',
      tone: 'warning',
      title: `Profilo ${year} da verificare`,
      description:
        'Conferma il profilo per usarlo nelle proiezioni e nei preventivi.',
      action: 'Apri il profilo',
      target: { page: 'profiles', profileId: profile.id },
    });
  if (fic.tone === 'error' || fic.tone === 'warning')
    attention.push({
      key: 'fic',
      tone: fic.tone,
      title: `Fatture in Cloud: ${fic.label.toLowerCase()}`,
      description: fic.description,
      action: fic.action,
      target: { page: 'integrations', integration: 'fic' },
    });
  if (ors.readError)
    attention.push({
      key: 'ors',
      tone: 'error',
      title: 'Chiave OpenRouteService non leggibile',
      description: orsView.description,
      action: 'Risolvi problema',
      target: { page: 'integrations', integration: 'ors' },
    });
  if (doc.vehicles.length && !doc.settings.fuelTerritory)
    attention.push({
      key: 'fuel',
      tone: 'warning',
      title: 'Regione del carburante mancante',
      description: 'Serve per calcolare il costo chilometrico dei veicoli.',
      action: 'Apri Veicoli e trasferte',
      target: { page: 'vehicles' },
    });

  const profileView = profile
    ? profileStatus(profile, doc)
    : { tone: 'warning' as const, label: 'Mancante' };
  const accounts = doc.bankAccounts.map((account) => account.bank);
  const updateView = updateSummary(update);

  return (
    <SettingsPageFrame>
      <SettingsPageHeader title="Impostazioni" />

      {attention.length ? (
        <section
          aria-labelledby="settings-attention-title"
          className="flex flex-col gap-3"
        >
          <h2 id="settings-attention-title" className="text-base font-semibold">
            Da sistemare
          </h2>
          <ul className="divide-y rounded-lg border bg-card">
            {attention.map((item) => (
              <li
                key={item.key}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <SettingsStatus tone={item.tone}>
                      {item.tone === 'error' ? 'Errore' : 'Attenzione'}
                    </SettingsStatus>
                    {item.title}
                  </p>
                  <p className="text-[13px] text-muted-foreground">
                    {item.description}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onNavigate(item.target)}
                >
                  {item.action}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <SettingsSection title="Riepilogo">
        <div className="grid gap-3 sm:grid-cols-2">
          <OverviewTile
            icon={CalendarRange}
            title={`Profilo annuale ${year}`}
            status={profileView}
            onClick={() =>
              onNavigate(
                profile
                  ? { page: 'profiles', profileId: profile.id }
                  : { page: 'profiles' },
              )
            }
          >
            {profile
              ? `Revisione ${profile.revision} · ${doc.profiles.length} ${doc.profiles.length === 1 ? 'profilo' : 'profili'} in archivio`
              : `${doc.profiles.length} ${doc.profiles.length === 1 ? 'profilo' : 'profili'} in archivio`}
          </OverviewTile>
          <OverviewTile
            icon={ShieldCheck}
            title="Protezione dati"
            status={protection}
            onClick={() => onNavigate({ page: 'data' })}
          >
            {backup?.latest
              ? `Ultimo backup valido: ${date(backup.latest.completedAt)}`
              : backup
                ? 'Nessun backup valido'
                : undefined}
          </OverviewTile>
          <OverviewTile
            icon={Landmark}
            title="Conti bancari"
            status={
              accounts.length
                ? {
                    tone: 'success',
                    label: `${accounts.length} ${accounts.length === 1 ? 'conto' : 'conti'}`,
                  }
                : { tone: 'neutral', label: 'Nessun conto' }
            }
            onClick={() => onNavigate({ page: 'bank-accounts' })}
          >
            {accounts.length
              ? accounts.join(', ')
              : 'Crea un conto per importare i movimenti.'}
          </OverviewTile>
          <OverviewTile
            icon={Settings2}
            title="Aggiornamenti"
            status={updateView}
            onClick={() => onNavigate({ page: 'application' })}
          >
            {update?.currentVersion && update.currentVersion !== '—'
              ? `Versione installata ${update.currentVersion}`
              : undefined}
          </OverviewTile>
        </div>
      </SettingsSection>

      <SettingsSection title="Integrazioni">
        <div className="grid gap-3 sm:grid-cols-2">
          <OverviewTile
            icon={FicIcon}
            title="Fatture in Cloud"
            status={fic}
            onClick={() =>
              onNavigate({ page: 'integrations', integration: 'fic' })
            }
          >
            {doc.settings.fic.company?.name}
          </OverviewTile>
          <OverviewTile
            icon={OrsIcon}
            title="OpenRouteService"
            status={orsView}
            onClick={() =>
              onNavigate({ page: 'integrations', integration: 'ors' })
            }
          />
        </div>
      </SettingsSection>
    </SettingsPageFrame>
  );
}
