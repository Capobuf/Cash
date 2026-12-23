import { BrandLogo } from '@/components/AppSidebar';
import {
  SettingsPageFrame,
  SettingsPageHeader,
  SettingsRow,
  SettingsRows,
  SettingsSection,
} from '@/components/settings/SettingsLayout';
import { UpdatesContent, useCashUpdateStatus } from '@/components/UpdatesPanel';
import type { AppState } from '../../state';

/** Impostazioni → Applicazione: the installed Cash and its updates. */
export function ApplicationSettings({ appState }: { appState: AppState }) {
  const update = useCashUpdateStatus();
  const version = update?.currentVersion;
  return (
    <SettingsPageFrame>
      <SettingsPageHeader
        title={
          <span className="flex items-center gap-3">
            <BrandLogo className="size-8 shrink-0" />
            Applicazione
          </span>
        }
        description={
          version && version !== '—'
            ? `Cash ${version} installato su questa postazione.`
            : 'Versione installata in lettura…'
        }
      />
      <SettingsSection
        title="Aggiornamenti"
        description="Cash scarica gli aggiornamenti solo quando lo chiedi, e li installa al riavvio."
      >
        <div className="flex flex-col gap-4 rounded-lg border bg-card p-4">
          <UpdatesContent appState={appState} update={update} />
        </div>
      </SettingsSection>
      <SettingsSection title="Informazioni sull’applicazione">
        <SettingsRows>
          <SettingsRow label="Versione installata">
            <span className="text-sm tabular-nums">
              {version && version !== '—' ? version : 'Non disponibile'}
            </span>
          </SettingsRow>
          <SettingsRow
            label="Origine degli aggiornamenti"
            description="Le versioni pubblicate del progetto Cash."
          >
            <span className="text-sm">GitHub Releases</span>
          </SettingsRow>
        </SettingsRows>
      </SettingsSection>
    </SettingsPageFrame>
  );
}
