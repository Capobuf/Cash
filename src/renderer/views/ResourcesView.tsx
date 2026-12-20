import { DataTable } from '@/components/ui/data-table';
import { MoreHorizontal, Plus, Star } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { summarizeBankExpenses } from '../../domain/bank-expenses';
import { calculateVehicleCost } from '../../domain/calculations';
import { annualPlannedBusinessCosts } from '../../domain/financial-analysis';
import { coordinatesInput } from '../../domain/locations';
import type { CashDocument, Vehicle } from '../../domain/model';
import {
  CostDialog,
  SiteDialog,
  VehicleDialog,
} from '@/components/EntityDialogs';
import {
  SettingsPageFrame,
  SettingsPageHeader,
  SettingsRow,
  SettingsRows,
  SettingsSection,
  SettingsStatus,
} from '@/components/settings/SettingsLayout';
import { Amount } from '@/components/Amount';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { dateIt, eur, formatNumber } from '@/lib/format';
import type { SettingsLocation } from '../settings-navigation';
import type { AppState } from '../state';
import type { DeleteTarget } from '../types';

type Editor = { kind: 'cost' | 'vehicle' | 'site'; id?: string } | null;

interface ResourceProps {
  doc: CashDocument;
  appState: AppState;
  requestDelete: (target: DeleteTarget) => void;
}

function vehicleCostInputs(vehicle: Vehicle, territory?: string): string {
  return JSON.stringify([
    territory,
    vehicle.fuel,
    vehicle.consumption,
    vehicle.consumptionUnit,
    vehicle.annualKm,
    vehicle.annualInsurance,
    vehicle.annualTax,
    vehicle.annualMaintenance,
  ]);
}

/** Impostazioni → Costi aziendali. */
export function CostsSettings({ doc, appState, requestDelete }: ResourceProps) {
  const [editor, setEditor] = useState<Editor>(null);
  const annualCosts = annualPlannedBusinessCosts(doc.businessCosts);
  const newCost = (
    <Button onClick={() => setEditor({ kind: 'cost' })}>
      <Plus />
      Nuovo costo
    </Button>
  );
  return (
    <SettingsPageFrame width="wide">
      <SettingsPageHeader
        title="Costi aziendali"
        description="Costi ricorrenti dell’attività: i profili annuali li usano per calcolare il valore da generare."
        actions={newCost}
      />
      {doc.businessCosts.length ? (
        <section aria-label="Elenco dei costi" className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Totale annuale:{' '}
            <strong className="font-semibold text-foreground tabular-nums">
              {eur(annualCosts)}
            </strong>
          </p>
          <DataTable
            preferencesKey="business-costs"
            data={doc.businessCosts}
            getRowKey={(cost) => cost.id}
            emptyMessage="Nessun risultato."
            columns={[
              {
                id: 'category',
                header: 'Categoria',
                value: (cost) => cost.category,
                cell: (cost) => (
                  <Badge variant="secondary">{cost.category}</Badge>
                ),
              },
              {
                id: 'description',
                header: 'Descrizione',
                value: (cost) => cost.description,
                cell: (cost) => cost.description,
              },
              {
                id: 'monthly',
                header: 'Mensile',
                value: (cost) => Number(cost.monthlyAmount),
                cell: (cost) => eur(cost.monthlyAmount),
              },
              {
                id: 'actions',
                header: 'Azioni',
                value: () => undefined,
                sortable: false,
                configurable: false,
                cell: (cost) => (
                  <RowMenu
                    label={cost.description}
                    onEdit={() => setEditor({ kind: 'cost', id: cost.id })}
                    onDelete={() =>
                      requestDelete({
                        kind: 'cost',
                        id: cost.id,
                        label: cost.description,
                      })
                    }
                  />
                ),
              },
            ]}
          />
        </section>
      ) : (
        <EmptyList
          title="Nessun costo aziendale"
          description="Aggiungi i costi ricorrenti, come software, affitto o consulenze."
          action={newCost}
        />
      )}
      <CostDialog
        open={editor?.kind === 'cost'}
        onOpenChange={(open) => {
          if (!open) setEditor(null);
        }}
        appState={appState}
        cost={
          editor?.kind === 'cost'
            ? doc.businessCosts.find((entry) => entry.id === editor.id)
            : undefined
        }
      />
    </SettingsPageFrame>
  );
}

/** Impostazioni → Veicoli e trasferte, with the fuel region they depend on. */
export function VehiclesSettings({
  doc,
  appState,
  requestDelete,
  year,
  onNavigate,
  onOpenMovements,
}: ResourceProps & {
  /** The year selected in Cash: the one Movimenti opens on. */
  year: number;
  onNavigate?: (location: SettingsLocation) => void;
  onOpenMovements?: (categoryId: string) => void;
}) {
  const [editor, setEditor] = useState<Editor>(null);
  const [vehicleCostPreviews, setVehicleCostPreviews] = useState<
    Record<
      string,
      {
        costPerKm: string;
        referenceDate: string;
        inputs: string;
        archiveContext: number;
      }
    >
  >({});
  const territory = doc.settings.fuelTerritory;
  const departure = doc.sites.find(
    (site) => site.id === doc.settings.defaultDepartureSiteId,
  );

  const checkVehicleCost = async (id: string) => {
    const vehicle = doc.vehicles.find((entry) => entry.id === id);
    if (!vehicle || !doc.settings.fuelTerritory) {
      appState.setError({
        code: 'MISSING_DATA',
        field: 'fuelTerritory',
        message: 'Imposta la regione di riferimento per il carburante.',
        action: 'Inseriscila nella sezione Carburante di questa pagina.',
      });
      globalThis.document?.getElementById('fuel-territory')?.focus();
      return;
    }
    const inputs = vehicleCostInputs(vehicle, doc.settings.fuelTerritory);
    const archiveContext = appState.archiveContext;
    const fuel = await window.cash.mimit.latestFuelPrice({
      territory: doc.settings.fuelTerritory,
      fuel: vehicle.fuel,
    });
    if (!fuel.ok) {
      appState.setError(fuel.error);
      return;
    }
    const result = calculateVehicleCost(vehicle, fuel.value);
    if (!result.ok) {
      appState.setError(result.error);
      return;
    }
    setVehicleCostPreviews((current) => ({
      ...current,
      [id]: {
        costPerKm: result.value.costPerKm,
        referenceDate: fuel.value.referenceDate,
        inputs,
        archiveContext,
      },
    }));
  };

  const spending = summarizeBankExpenses(
    doc.bankExpenses,
    doc.bankExpenseCategories,
    year,
    doc.bankExpenseRules,
  ).categories;

  const newVehicle = (
    <Button onClick={() => setEditor({ kind: 'vehicle' })}>
      <Plus />
      Nuovo veicolo
    </Button>
  );
  return (
    <SettingsPageFrame width="wide">
      <SettingsPageHeader
        title="Veicoli e trasferte"
        description="Veicoli e carburante da cui Cash ricava il costo chilometrico delle trasferte."
        actions={newVehicle}
      />
      <SettingsSection
        title="Veicoli"
        description="Il predefinito viene proposto soltanto nelle nuove trasferte. Assicurazione, bollo e manutenzione stimati non vanno duplicati nei costi aziendali. Ogni veicolo è anche una categoria principale delle spese: le sue sottocategorie si aggiungono in Categorie, e le spese reali restano separate dal costo/km."
      >
        {doc.vehicles.length ? (
          <DataTable
            preferencesKey="vehicles"
            data={doc.vehicles.map((vehicle) => {
              const savedPreview = vehicleCostPreviews[vehicle.id];
              const preview =
                savedPreview?.inputs ===
                  vehicleCostInputs(vehicle, doc.settings.fuelTerritory) &&
                savedPreview.archiveContext === appState.archiveContext
                  ? savedPreview
                  : undefined;
              return {
                ...vehicle,
                preview,
                expenses: spending.find(
                  (category) => category.id === vehicle.categoryId,
                )?.amount,
              };
            })}
            getRowKey={(vehicle) => vehicle.id}
            emptyMessage={'Nessun risultato.'}
            columns={[
              {
                id: 'name',
                header: 'Veicolo',
                value: (vehicle) => vehicle.name,
                cell: (vehicle) => (
                  <DefaultName
                    name={vehicle.name}
                    selected={doc.settings.defaultVehicleId === vehicle.id}
                    selectedLabel="Predefinito"
                    label={`Veicolo predefinito: ${vehicle.name}`}
                    onClick={() =>
                      appState.mutate((document) => {
                        document.settings.defaultVehicleId =
                          document.settings.defaultVehicleId === vehicle.id
                            ? undefined
                            : vehicle.id;
                      })
                    }
                  />
                ),
              },
              {
                id: 'consumption',
                header: 'Consumo',
                value: (vehicle) => Number(vehicle.consumption),
                cell: (vehicle) => (
                  <>
                    {formatNumber(vehicle.consumption, 2)}{' '}
                    {vehicle.consumptionUnit}
                  </>
                ),
              },
              {
                id: 'cost',
                header: 'Costo/km',
                value: (vehicle) =>
                  vehicle.preview
                    ? Number(vehicle.preview.costPerKm)
                    : undefined,
                cell: (vehicle) => (
                  <div className="flex flex-wrap items-center gap-2">
                    {vehicle.preview ? (
                      <span>
                        {vehicle.preview.costPerKm} €/km{' '}
                        <span className="text-xs text-muted-foreground">
                          MIMIT {dateIt(vehicle.preview.referenceDate)}
                        </span>
                      </span>
                    ) : null}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void checkVehicleCost(vehicle.id)}
                    >
                      Verifica ora
                    </Button>
                  </div>
                ),
              },
              {
                id: 'expenses',
                header: `Spese ${year}`,
                value: (vehicle) =>
                  vehicle.expenses === undefined
                    ? undefined
                    : Number(vehicle.expenses),
                cell: (vehicle) =>
                  vehicle.expenses === undefined ? (
                    <span
                      className="text-muted-foreground"
                      title="Nessuna categoria: salvando il veicolo viene creata col suo nome."
                    >
                      —
                    </span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <Amount>{eur(vehicle.expenses)}</Amount>
                      {onOpenMovements ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => onOpenMovements(vehicle.categoryId!)}
                        >
                          Movimenti
                        </Button>
                      ) : null}
                    </div>
                  ),
              },
              {
                id: 'actions',
                header: 'Azioni',
                value: () => undefined,
                sortable: false,
                configurable: false,
                cell: (vehicle) => (
                  <RowMenu
                    label={vehicle.name}
                    onEdit={() =>
                      setEditor({ kind: 'vehicle', id: vehicle.id })
                    }
                    onDelete={() =>
                      requestDelete({
                        kind: 'vehicle',
                        id: vehicle.id,
                        label: vehicle.name,
                      })
                    }
                  />
                ),
              },
            ]}
          />
        ) : (
          <EmptyList
            title="Nessun veicolo"
            description="Aggiungi il veicolo che usi per le trasferte di lavoro."
            action={newVehicle}
          />
        )}
      </SettingsSection>
      <SettingsSection
        title="Carburante"
        description="Prezzi medi di riferimento pubblicati dal MIMIT per il costo chilometrico."
      >
        <SettingsRows>
          <SettingsRow
            label="Regione di riferimento per il carburante"
            htmlFor="fuel-territory"
            description="Regione o provincia autonoma come la indica il MIMIT, ad esempio Lazio. SELF o SERVITO dipende dal carburante del veicolo."
          >
            <Input
              id="fuel-territory"
              className="w-56"
              defaultValue={territory ?? ''}
              placeholder="es. Lazio"
              aria-describedby={
                !territory && doc.vehicles.length
                  ? 'fuel-territory-missing'
                  : undefined
              }
              onBlur={(event) => {
                const value = event.currentTarget.value.trim() || undefined;
                if (value !== doc.settings.fuelTerritory)
                  appState.mutate((document) => {
                    document.settings.fuelTerritory = value;
                  });
              }}
            />
            {!territory && doc.vehicles.length ? (
              <SettingsStatus tone="warning">
                <span id="fuel-territory-missing">
                  Necessaria per il costo/km
                </span>
              </SettingsStatus>
            ) : null}
          </SettingsRow>
          {onNavigate ? (
            <SettingsRow
              label="Partenza predefinita"
              description="Proposta come origine delle nuove trasferte; si sceglie tra le sedi."
            >
              <span className="text-sm">
                {departure?.name ?? 'Non impostata'}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onNavigate({ page: 'sites' })}
              >
                Gestisci sedi
              </Button>
            </SettingsRow>
          ) : null}
        </SettingsRows>
      </SettingsSection>
      <VehicleDialog
        open={editor?.kind === 'vehicle'}
        onOpenChange={(open) => {
          if (!open) setEditor(null);
        }}
        appState={appState}
        vehicle={
          editor?.kind === 'vehicle'
            ? doc.vehicles.find((entry) => entry.id === editor.id)
            : undefined
        }
      />
    </SettingsPageFrame>
  );
}

/** Impostazioni → Sedi: client sites and the others, with the default departure. */
export function SitesSettings({ doc, appState, requestDelete }: ResourceProps) {
  const [editor, setEditor] = useState<Editor>(null);
  const newSite = (
    <Button onClick={() => setEditor({ kind: 'site' })}>
      <Plus />
      Nuova sede
    </Button>
  );
  return (
    <SettingsPageFrame width="wide">
      <SettingsPageHeader
        title="Sedi"
        description="Luoghi di partenza e destinazione delle trasferte. La stella indica la partenza predefinita."
        actions={newSite}
      />
      {doc.sites.length ? (
        <DataTable
          preferencesKey="sites"
          data={doc.sites}
          getRowKey={(site) => site.id}
          emptyMessage={'Nessun risultato.'}
          columns={[
            {
              id: 'name',
              header: 'Nome',
              value: (site) => site.name,
              cell: (site) => (
                <DefaultName
                  name={site.name}
                  selected={doc.settings.defaultDepartureSiteId === site.id}
                  selectedLabel="Partenza predefinita"
                  label={`Partenza predefinita: ${site.name}`}
                  onClick={() =>
                    appState.mutate((document) => {
                      document.settings.defaultDepartureSiteId =
                        document.settings.defaultDepartureSiteId === site.id
                          ? undefined
                          : site.id;
                    })
                  }
                />
              ),
            },
            {
              id: 'address',
              header: 'Indirizzo',
              value: (site) => site.address,
              cell: (site) => site.address ?? 'Non indicato',
            },
            {
              // The name saved in Cash when the site was linked: not a live read.
              id: 'client',
              header: 'Cliente',
              value: (site) => site.client?.displayName,
              cell: (site) =>
                site.client?.displayName ?? (
                  <span className="text-muted-foreground">—</span>
                ),
            },
            {
              id: 'position',
              header: 'Posizione',
              value: (site) => (site.location ? 1 : 0),
              cell: (site) =>
                site.location ? (
                  <span title={coordinatesInput(site.location.coordinates)}>
                    Localizzata
                  </span>
                ) : (
                  <span className="text-muted-foreground">Da localizzare</span>
                ),
            },
            {
              id: 'actions',
              header: 'Azioni',
              value: () => undefined,
              sortable: false,
              configurable: false,
              cell: (site) => (
                <RowMenu
                  label={site.name}
                  onEdit={() => setEditor({ kind: 'site', id: site.id })}
                  onDelete={() =>
                    requestDelete({
                      kind: 'site',
                      id: site.id,
                      label: site.name,
                    })
                  }
                />
              ),
            },
          ]}
        />
      ) : (
        <EmptyList
          title="Nessuna sede"
          description="Aggiungi il tuo ufficio e i luoghi dei clienti per calcolare le trasferte."
          action={newSite}
        />
      )}
      <SiteDialog
        open={editor?.kind === 'site'}
        onOpenChange={(open) => {
          if (!open) setEditor(null);
        }}
        appState={appState}
        doc={doc}
        site={
          editor?.kind === 'site'
            ? doc.sites.find((entry) => entry.id === editor.id)
            : undefined
        }
      />
    </SettingsPageFrame>
  );
}

/** A name with its default toggle; the default is said in words too. */
function DefaultName({
  name,
  selected,
  selectedLabel,
  label,
  onClick,
}: {
  name: string;
  selected: boolean;
  selectedLabel: string;
  label: string;
  onClick: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="font-medium">{name}</span>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={label}
              aria-pressed={selected}
              onClick={onClick}
              className={
                selected
                  ? 'text-primary hover:text-primary'
                  : 'text-muted-foreground'
              }
            />
          }
        >
          <Star
            aria-hidden="true"
            className={selected ? 'fill-current' : undefined}
          />
        </TooltipTrigger>
        <TooltipContent>
          {selected ? 'Rimuovi predefinito' : 'Imposta come predefinito'}
        </TooltipContent>
      </Tooltip>
      {selected ? (
        <span className="text-xs text-muted-foreground">{selectedLabel}</span>
      ) : null}
    </div>
  );
}

function RowMenu({
  label,
  onEdit,
  onDelete,
}: {
  label: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Azioni per ${label}`}
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onEdit}>Modifica</DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          Elimina
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function EmptyList({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action: ReactNode;
}) {
  return (
    <Empty className="border border-dashed">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>{action}</EmptyContent>
    </Empty>
  );
}
