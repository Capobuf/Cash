import { Info } from 'lucide-react';
import { FicIcon, OrsIcon } from './integration-icons';
import { useEffect, useState } from 'react';
import { disableFic } from '../../../domain/integration';
import type { CashDocument } from '../../../domain/model';
import type { AppState } from '../../state';
import type {
  IntegrationId,
  SettingsLocation,
} from '../../settings-navigation';
import { FicAccessPanel } from '@/components/FicAccessPanel';
import {
  FicWizard,
  FicPermissions,
  ficRegimeLabel,
  type FicUiState,
} from './FicWizard';
import {
  ficStatus,
  ficStatusView,
  orsStatusView,
  type OrsCredential,
} from './integration-status';
import { OpenRouteServiceKeyForm } from './OpenRouteServiceCard';
import { IntegrationCard } from '@/components/settings/IntegrationCard';
import {
  SettingsAdvancedSection,
  SettingsPageFrame,
  SettingsPageHeader,
  SettingsRow,
  SettingsRows,
  SettingsSection,
  SettingsStatus,
} from '@/components/settings/SettingsLayout';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import type { FicQuotaObservation } from '../../../shared/fic';

const quotaExhausted = (observation: FicQuotaObservation | null) =>
  observation?.hourlyRemaining === 0 || observation?.monthlyRemaining === 0;

export function FicApiUsage({
  observation,
}: {
  observation: FicQuotaObservation | null;
}) {
  const number = (value?: number) =>
    value === undefined ? 'Non disponibile' : value.toLocaleString('it-IT');
  return (
    <section className="space-y-3" aria-label="Utilizzo API">
      <div className="grid gap-4 sm:grid-cols-2">
        {(
          [
            [
              'Quota oraria',
              observation?.hourlyRemaining,
              observation?.hourlyLimit,
            ],
            [
              'Quota mensile',
              observation?.monthlyRemaining,
              observation?.monthlyLimit,
            ],
          ] as const
        ).map(([label, remaining, limit]) => (
          <div
            key={label}
            className="space-y-2 rounded-lg border bg-card p-4 text-sm"
          >
            <p className="font-medium">{label}</p>
            <p className="tabular-nums">
              {number(remaining)} / {number(limit)} richieste disponibili
            </p>
            {remaining !== undefined &&
            limit !== undefined &&
            limit > 0 &&
            remaining <= limit ? (
              <Progress
                aria-label={`${label} disponibile`}
                value={(remaining / limit) * 100}
              />
            ) : null}
          </div>
        ))}
      </div>
      {observation?.suspendedUntil ? (
        <p className="text-sm">
          Richieste sospese fino al{' '}
          {new Date(observation.suspendedUntil).toLocaleString('it-IT')}.
        </p>
      ) : null}
      <p className="text-[13px] text-muted-foreground">
        Ultimo rilevamento:{' '}
        {observation
          ? new Date(observation.observedAt).toLocaleString('it-IT')
          : 'Non disponibile'}
        . Le quote si riferiscono all’ultimo rilevamento e possono cambiare. Si
        applica anche un limite di 300 richieste ogni 5 minuti, condiviso
        dall’azienda; il residuo non è disponibile.
      </p>
    </section>
  );
}

/**
 * Impostazioni → Integrazioni: both services side by side, one detail page
 * each. Fatture in Cloud drafts, wizard and quota subscription live here, above
 * list and details, so moving between them never duplicates or loses them.
 */
export function IntegrationsSettings({
  doc,
  appState,
  ficUi,
  ors,
  integration,
  onNavigate,
}: {
  doc: CashDocument;
  appState: AppState;
  ficUi: FicUiState;
  ors: OrsCredential;
  integration?: IntegrationId;
  onNavigate: (location: SettingsLocation) => void;
}) {
  const [removeFicOpen, setRemoveFicOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [clientId, setClientId] = useState(ficUi.setupInfo.clientId);
  const [savingClientId, setSavingClientId] = useState(false);
  const fic = doc.settings.fic;
  const [quota, setQuota] = useState<FicQuotaObservation | null>(null);
  const companyId = fic.company?.id;
  useEffect(() => {
    let active = true;
    setQuota(null);
    if (!companyId) return;
    const accept = (observation: FicQuotaObservation | null) => {
      if (!active || (observation && observation.companyId !== companyId))
        return;
      setQuota((previous) =>
        previous &&
        (!observation || previous.observedAt > observation.observedAt)
          ? previous
          : observation,
      );
    };
    const unsubscribe = window.cash.fic.onQuota(accept);
    void window.cash.fic
      .getQuota()
      .then((result) => {
        if (result.ok) accept(result.value);
        else if (active) appState.setError(result.error);
      })
      .catch(() => {
        if (active)
          appState.setError({
            code: 'SOURCE_UNAVAILABLE',
            source: 'FattureInCloud',
            message: 'Lettura locale delle quote non riuscita.',
          });
      });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [appState, companyId, doc.documentId]);

  useEffect(
    () => setClientId(ficUi.setupInfo.clientId),
    [ficUi.setupInfo.clientId],
  );

  const saveClientId = async () => {
    setSavingClientId(true);
    const result = await window.cash.fic.setClientId(clientId);
    setSavingClientId(false);
    if (!result.ok) {
      appState.setError(result.error);
      return;
    }
    ficUi.setSetupInfo({ ...ficUi.setupInfo, clientId: result.value.clientId });
  };

  const removeFic = async () => {
    // The native operation must receive the saved document and its latest token.
    await appState.save();
    if (appState.status !== 'Salvato' || !appState.session?.document) return;
    const removed = await window.cash.fic.removeLink({
      path: appState.session.path,
      document: appState.session.document,
      concurrencyToken: appState.session.token,
    });
    if (!removed.ok) {
      appState.setError(removed.error);
      return;
    }
    ficUi.setHasToken(false);
    appState.acceptNativeSession(removed.value);
  };

  const status = ficStatus(fic, ficUi);
  const statusView = ficStatusView[status];
  const observation = quota?.companyId === companyId ? quota : null;
  const back = {
    label: 'Integrazioni',
    onClick: () => onNavigate({ page: 'integrations' }),
  };
  const configured = Boolean(fic.company && fic.product);
  const canReactivate = !fic.enabled && configured && ficUi.hasToken;
  const wizardLabel = configured
    ? ficUi.hasToken
      ? 'Riconfigura postazione'
      : 'Configura questa postazione'
    : 'Configura Fatture in Cloud';
  const orsView = orsStatusView(ors);

  const content =
    integration === 'fic' ? (
      <SettingsPageFrame>
        <SettingsPageHeader
          back={back}
          title="Fatture in Cloud"
          status={
            <SettingsStatus tone={statusView.tone}>
              {statusView.label}
            </SettingsStatus>
          }
          description={statusView.description}
          actions={
            <>
              {canReactivate ? (
                <Button
                  onClick={() =>
                    appState.mutate((document) => {
                      document.settings.fic.enabled = true;
                    })
                  }
                >
                  Riattiva
                </Button>
              ) : null}
              <Button
                variant={canReactivate ? 'outline' : 'default'}
                onClick={() => setWizardOpen(true)}
              >
                {wizardLabel}
              </Button>
            </>
          }
        />

        {quotaExhausted(observation) || observation?.suspendedUntil ? (
          <Alert variant="destructive">
            <AlertTitle>Richieste a Fatture in Cloud limitate</AlertTitle>
            <AlertDescription>
              {observation?.suspendedUntil
                ? `Richieste sospese fino al ${new Date(observation.suspendedUntil).toLocaleString('it-IT')}.`
                : 'Quota esaurita all’ultimo rilevamento: attendi prima di nuove operazioni.'}
            </AlertDescription>
          </Alert>
        ) : null}

        <SettingsSection
          title="Collegamento"
          description="Azienda e prodotto condivisi da tutte le postazioni che usano questo archivio."
        >
          <SettingsRows>
            <SettingsRow label="Azienda">
              <span className="text-sm">
                {fic.company?.name ?? 'Non configurata'}
              </span>
            </SettingsRow>
            <SettingsRow
              label="Prodotto per i preventivi"
              description="Usato come voce dei preventivi esportati."
            >
              <span className="text-sm">
                {fic.product?.name ?? 'Non configurato'}
              </span>
            </SettingsRow>
            <SettingsRow
              label="Ultima verifica"
              description={fic.lastVerification?.diagnostic}
            >
              <span className="text-sm">
                {fic.lastVerification
                  ? `${new Date(fic.lastVerification.at).toLocaleString('it-IT')} · ${
                      fic.lastVerification.result === 'success'
                        ? 'riuscita'
                        : 'non riuscita'
                    }`
                  : 'Verifica non ancora effettuata'}
              </span>
            </SettingsRow>
          </SettingsRows>
        </SettingsSection>

        <SettingsSection
          title="Dati disponibili"
          description="Fiscalità importata dall’azienda e accessi effettivamente concessi."
        >
          <SettingsRows>
            <SettingsRow
              label="Fiscalità aziendale"
              description="Regime e redditività usati dai profili annuali dell’anno di acquisizione."
            >
              {fic.taxProfile ? (
                <span className="text-sm">
                  {ficRegimeLabel(fic.taxProfile.regime)}
                  {fic.taxProfile.profitCoefficient
                    ? ` · redditività ${fic.taxProfile.profitCoefficient}%`
                    : ''}
                </span>
              ) : (
                <span className="text-sm text-muted-foreground">
                  Non ancora importata
                </span>
              )}
            </SettingsRow>
          </SettingsRows>
          <FicAccessPanel
            key={`${doc.documentId}:${fic.company?.id}:${ficUi.hasToken}:${fic.enabled}:${wizardOpen}:${fic.lastVerification?.at}`}
            companyId={fic.company?.id}
            enabled={fic.enabled && ficUi.hasToken}
            appState={appState}
            className="space-y-3"
          />
        </SettingsSection>

        <SettingsSection
          title="Questa postazione"
          description="Credenziali salvate solo su questo computer, mai nell’archivio."
        >
          <SettingsRows>
            <SettingsRow
              label="Client ID"
              htmlFor="fic-client-id"
              description="Lo trovi nelle impostazioni dell’app privata in Fatture in Cloud."
            >
              <Input
                id="fic-client-id"
                type="password"
                autoComplete="off"
                className="w-56"
                value={clientId}
                onChange={(event) => setClientId(event.target.value)}
                placeholder="Inserisci il Client ID"
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => void saveClientId()}
                disabled={
                  savingClientId ||
                  !clientId.trim() ||
                  clientId.trim() === ficUi.setupInfo.clientId
                }
              >
                {savingClientId ? 'Salvataggio…' : 'Salva'}
              </Button>
            </SettingsRow>
            <SettingsRow
              label="Token di accesso"
              description="Si aggiunge o sostituisce con la configurazione guidata."
            >
              <SettingsStatus tone={ficUi.hasToken ? 'success' : 'neutral'}>
                {ficUi.hasToken ? 'Configurato' : 'Non configurato'}
              </SettingsStatus>
            </SettingsRow>
            <SettingsRow label="Permessi richiesti">
              <Tooltip>
                <TooltipTrigger
                  render={<Button type="button" variant="ghost" size="sm" />}
                >
                  <Info aria-hidden="true" />
                  Mostra permessi
                </TooltipTrigger>
                <TooltipContent className="block rounded-[6px]">
                  <FicPermissions
                    scopes={ficUi.setupInfo.requiredScopes}
                    compact
                  />
                </TooltipContent>
              </Tooltip>
            </SettingsRow>
          </SettingsRows>
        </SettingsSection>

        <SettingsAdvancedSection
          title="Utilizzo API e diagnostica"
          description="Quote dell’ultimo rilevamento, senza nuove richieste al servizio."
        >
          <FicApiUsage observation={observation} />
        </SettingsAdvancedSection>

        <SettingsSection
          title="Disattivazione e rimozione"
          description="Operazioni che cambiano l’uso del collegamento in tutto l’archivio."
        >
          <SettingsRows>
            {fic.enabled ? (
              <SettingsRow
                label="Disattiva"
                description="Cash smette di usare Fatture in Cloud; azienda, prodotto e token restano per riattivarlo."
              >
                <Button
                  variant="outline"
                  onClick={() =>
                    appState.mutate((document) => {
                      document.settings = disableFic(document.settings);
                    })
                  }
                >
                  Disattiva
                </Button>
              </SettingsRow>
            ) : null}
            <SettingsRow
              label="Rimuovi collegamento"
              description="Elimina il token di questa postazione e la configurazione condivisa. Sedi, preventivi e snapshot restano invariati."
            >
              <Button
                variant="destructive"
                onClick={() => setRemoveFicOpen(true)}
                disabled={!fic.company && !ficUi.hasToken}
              >
                Rimuovi collegamento
              </Button>
            </SettingsRow>
          </SettingsRows>
        </SettingsSection>
      </SettingsPageFrame>
    ) : integration === 'ors' ? (
      <SettingsPageFrame>
        <SettingsPageHeader
          back={back}
          title="OpenRouteService"
          status={
            <SettingsStatus tone={orsView.tone}>{orsView.label}</SettingsStatus>
          }
          description="Ricerca degli indirizzi, coordinate delle sedi e percorsi delle trasferte."
        />
        <SettingsSection
          title="Chiave di accesso"
          description="Salvata solo su questa postazione. Aprire questa pagina non contatta il servizio."
        >
          <OpenRouteServiceKeyForm ors={ors} />
        </SettingsSection>
      </SettingsPageFrame>
    ) : (
      <SettingsPageFrame>
        <SettingsPageHeader
          title="Integrazioni"
          description="Servizi esterni usati da Cash. Le credenziali restano su questa postazione."
        />
        <div className="grid gap-4 md:grid-cols-2">
          <IntegrationCard
            icon={FicIcon}
            name="Fatture in Cloud"
            description="Clienti, esportazione dei preventivi, documenti e fiscalità dell’azienda."
            status={statusView}
            detail={fic.company ? fic.company.name : undefined}
            action={statusView.action}
            onAction={() =>
              onNavigate({ page: 'integrations', integration: 'fic' })
            }
          />
          <IntegrationCard
            icon={OrsIcon}
            name="OpenRouteService"
            description="Indirizzi, coordinate delle sedi e chilometri delle trasferte."
            status={orsView}
            action={orsView.action}
            onAction={() =>
              onNavigate({ page: 'integrations', integration: 'ors' })
            }
          />
        </div>
      </SettingsPageFrame>
    );

  return (
    <>
      {content}
      <FicWizard
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        appState={appState}
        ficUi={ficUi}
      />
      <AlertDialog open={removeFicOpen} onOpenChange={setRemoveFicOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rimuovere il collegamento?</AlertDialogTitle>
            <AlertDialogDescription>
              Il token locale e la configurazione condivisa saranno rimossi.
              Sedi, preventivi e snapshot storici resteranno invariati.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => void removeFic()}
            >
              Rimuovi collegamento
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
