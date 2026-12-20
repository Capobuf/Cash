import { useEffect, useRef } from 'react';
import type { CashDocument } from '../../domain/model';
import { BankAccountsSettings } from '@/components/BankAccounts';
import { DataBackupPanel } from '@/components/DataBackupPanel';
import { useOrsCredential } from '@/components/integrations/integration-status';
import type { FicUiState } from '@/components/integrations/FicWizard';
import { IntegrationsSettings } from '@/components/integrations/IntegrationsSettings';
import {
  settingsLocationKey,
  type SettingsLocation,
} from '../settings-navigation';
import type { AppState } from '../state';
import type { DeleteTarget, View } from '../types';
import {
  CostsSettings,
  SitesSettings,
  VehiclesSettings,
} from './ResourcesView';
import { ApplicationSettings } from './settings/ApplicationSettings';
import { ProfilesSettings } from './settings/ProfilesSettings';
import { SettingsOverview } from './settings/SettingsOverview';

export type { FicUiState } from '@/components/integrations/FicWizard';

/**
 * Entry point of Impostazioni: shows the page of `location`, which the
 * workspace already validated against this archive.
 */
export function SettingsView({
  doc,
  appState,
  location,
  year,
  ficUi,
  onNavigate,
  onOpenView,
  onCopyProfile,
  requestDelete,
}: {
  doc: CashDocument;
  appState: AppState;
  location: SettingsLocation;
  /** The year selected in Cash, for the overview. */
  year: number;
  ficUi: FicUiState;
  onNavigate: (location: SettingsLocation) => void;
  onOpenView: (view: View, also?: Record<string, unknown>) => void;
  onCopyProfile: (id: string) => void;
  requestDelete: (target: DeleteTarget) => void;
}) {
  // Shared by overview, list and detail: one local read per visit.
  const ors = useOrsCredential(appState);
  const ref = useRef<HTMLDivElement>(null);
  const key = settingsLocationKey(location);
  useEffect(() => {
    // After each navigation, start from the new page's title.
    ref.current
      ?.querySelector<HTMLElement>('[data-settings-title]')
      ?.focus({ preventScroll: true });
  }, [key]);
  const resources = { doc, appState, requestDelete };
  return (
    <div ref={ref} className="min-w-0">
      {location.page === 'overview' ? (
        <SettingsOverview
          doc={doc}
          appState={appState}
          ficUi={ficUi}
          ors={ors}
          year={year}
          onNavigate={onNavigate}
        />
      ) : location.page === 'profiles' ? (
        <ProfilesSettings
          doc={doc}
          appState={appState}
          profileId={location.profileId}
          onOpenProfile={(profileId) =>
            onNavigate({ page: 'profiles', profileId })
          }
          onCopyProfile={onCopyProfile}
          requestDelete={requestDelete}
        />
      ) : location.page === 'costs' ? (
        <CostsSettings {...resources} />
      ) : location.page === 'vehicles' ? (
        <VehiclesSettings
          {...resources}
          year={year}
          onNavigate={onNavigate}
          onOpenMovements={(categoryId) =>
            onOpenView('bank-movements', { movementsCategory: categoryId })
          }
        />
      ) : location.page === 'sites' ? (
        <SitesSettings {...resources} />
      ) : location.page === 'bank-accounts' ? (
        <BankAccountsSettings
          doc={doc}
          appState={appState}
          onOpenMovements={() => onOpenView('bank-movements')}
        />
      ) : location.page === 'integrations' ? (
        <IntegrationsSettings
          doc={doc}
          appState={appState}
          ficUi={ficUi}
          ors={ors}
          integration={location.integration}
          onNavigate={onNavigate}
        />
      ) : location.page === 'data' ? (
        <DataBackupPanel appState={appState} />
      ) : (
        <ApplicationSettings appState={appState} />
      )}
    </div>
  );
}
