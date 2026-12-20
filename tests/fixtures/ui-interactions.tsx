import type {
  FicClientPage,
  FicCreateClientInput,
  FicCreateClientResult,
} from '../../src/shared/fic';
import { act, useState, type ReactNode } from 'react';
import { CSPProvider } from '@base-ui/react/csp-provider';
import { createRoot } from 'react-dom/client';
import { App } from '../../src/renderer/App';
import { state, AppState } from '../../src/renderer/state';
import { AppShell } from '../../src/renderer/components/Layout';
import { DataBackupPanel } from '../../src/renderer/components/DataBackupPanel';
import type { BackupConfig, BackupState } from '../../src/shared/backup';
import { BankCategoryCombobox } from '../../src/renderer/components/BankCategoryCombobox';
import { ProfileEditor } from '../../src/renderer/components/ProfileEditor';
import {
  ClientsView,
  ClientDetailsDialog,
} from '../../src/renderer/views/ClientsView';
import { QuotesView } from '../../src/renderer/views/QuotesView';
import { DashboardView } from '../../src/renderer/views/DashboardView';
import { BankSummaryView } from '../../src/renderer/views/BankSummaryView';
import { addQuote } from '../../src/domain/quotes';
import { cashDocumentSchema } from '../../src/domain/schema';
import { TooltipProvider } from '../../src/renderer/components/ui/tooltip';
import { FinancialAnalysisView } from '../../src/renderer/views/FinancialAnalysisView';
import { FinancialOverviewDashboard } from '../../src/renderer/components/FinancialOverviewDashboard';
import { calculateFinancialOverview } from '../../src/domain/financial-overview';
import { BankMovementsView } from '../../src/renderer/views/BankMovementsView';
import { BankAccountsSettings } from '../../src/renderer/components/BankAccounts';
import { BankRulesTable } from '../../src/renderer/components/BankRulesTable';
import { CustomerDialog } from '../../src/renderer/components/quotes/CustomerDialog';
import {
  SelectField,
  SearchableSelect,
} from '../../src/renderer/components/ui/selection-field';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '../../src/renderer/components/ui/dialog';
import { DataTable } from '../../src/renderer/components/ui/data-table';
import { dateIt, eur } from '../../src/renderer/lib/format';
import { Skeleton } from '../../src/renderer/components/ui/skeleton';
import { Spinner } from '../../src/renderer/components/ui/spinner';
import { Card, CardContent } from '../../src/renderer/components/ui/card';
import {
  createEmptyDocument,
  createFiscalPreset2026,
  meta,
  ok,
  err,
  type FicClientSnapshot,
  type FicClientDetails,
  type Result,
} from '../../src/domain/model';
import type { ArchiveSession } from '../../src/shared/archive';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

export async function runUiChecks() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.getElementById('root')!);
  const check = (condition: unknown, message: string) => {
    if (!condition) throw new Error(message + '\n' + document.body.innerText);
  };
  const find = (selector: string) => {
    const element = document.querySelector<HTMLElement>(selector);
    check(element, 'Missing: ' + selector);
    return element!;
  };
  const render = async (node: ReactNode) => {
    await act(async () => {
      root.render(<CSPProvider disableStyleElements>{node}</CSPProvider>);
    });
  };
  const click = async (element: HTMLElement) => {
    await act(async () => {
      element.click();
    });
  };
  // Account filter changes run in a view transition: the update lands frames later.
  const transitioned = async () => {
    await act(async () => {
      for (let frame = 0; frame < 4; frame++)
        await new Promise(requestAnimationFrame);
    });
  };
  const key = async (element: HTMLElement, value: string) => {
    await act(async () => {
      element.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: value,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
  };
  const fill = async (selector: string, value: string) => {
    await act(async () => {
      const input = find(selector);
      input.focus();
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, value);
      input.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'insertText' }),
      );
    });
  };
  const button = (text: string) => {
    const element = [...document.querySelectorAll('button')].find(
      (entry) => entry.textContent?.trim() === text,
    );
    check(element, 'Missing button: ' + text);
    return element!;
  };
  const choose = async (selector: string, label: string) => {
    await click(find(selector));
    const option = [
      ...document.querySelectorAll<HTMLElement>('[role=option]'),
    ].find((entry) => entry.textContent?.trim() === label);
    check(option, 'Missing option: ' + label);
    await click(option!);
  };
  const results: string[] = [];
  const doc = createEmptyDocument();
  const session = (document = doc): ArchiveSession => ({
    path: 'test.sqlite',
    document,
    readOnly: false,
    token: { documentId: document.documentId, revision: document.revision },
  });
  let opening = deferred<Result<ArchiveSession | null>>();
  let created = 0;
  let opened = 0;
  let clients = deferred<Result<FicClientPage>>();
  const details = deferred<Result<FicClientDetails>>();
  const client: FicClientSnapshot = {
    source: 'fatture_in_cloud',
    companyId: 'company',
    clientId: 'client',
    displayName: 'Cliente di prova',
  };
  Object.assign(window, {
    cash: {
      backup: {
        onState: () => () => {},
        getState: async () =>
          ok({
            config: null,
            running: false,
            latest: null,
            nextAt: null,
            entries: [],
            error: null,
            warning: null,
            destinationMissing: false,
            unprotectedChanges: false,
          }),
      },
      database: { onState: () => () => {} },
      shared: {
        getState: async () => ok({ folder: null, status: 'off', strays: [] }),
        onState: () => () => {},
      },
      archive: {
        openLast: () => opening.promise,
        create: async () => {
          created++;
          return ok(session());
        },
        open: async () => {
          opened++;
          return ok(session());
        },
        save: async (_path: string, document: typeof doc) =>
          ok(session(document)),
      },
      credentials: { hasFicToken: async () => ok(false) },
      fic: {
        getQuota: async () => ok(null),
        onQuota: () => () => {},
        setupInfo: async () => ok({ clientId: '', requiredScopes: [] }),
        searchClients: () => clients.promise,
        getClientDetails: () => details.promise,
      },
      updates: {
        getStatus: async () => ({ phase: 'idle', currentVersion: '0.1.2' }),
        onStatus: () => () => {},
      },
      onExternalChange: () => () => {},
      onArchiveReloaded: () => () => {},
      onCloseRequested: () => () => {},
      setDirty: () => {},
    },
  });
  try {
    for (const outcome of ['found', 'absent', 'error'] as const) {
      state.session = null;
      state.error = null;
      opening = deferred();
      await render(<App />);
      check(
        document.body.innerText.includes('Caricamento archivio'),
        'Missing startup loading',
      );
      check(
        !document.body.innerText.includes('Crea archivio'),
        'Onboarding flashed before initialization',
      );
      await act(async () => {
        opening.resolve(
          outcome === 'found'
            ? ok(session())
            : outcome === 'absent'
              ? ok(null)
              : err({ code: 'IO', message: 'Archivio non leggibile' }),
        );
      });
      check(
        !document.querySelector('[data-slot=skeleton]'),
        'Startup skeleton did not finish',
      );
      if (outcome === 'found')
        check(document.querySelector('#app-year'), 'Archive not shown');
      else {
        check(
          button('Crea archivio'),
          'Onboarding missing after initialization',
        );
        if (outcome === 'error') {
          check(
            document.body.innerText.includes('Archivio non leggibile'),
            'Archive error hidden',
          );
          await click(button('Apri archivio'));
          check(opened === 1, 'Open action unavailable after failure');
        } else {
          await click(button('Crea archivio'));
          check(created === 1, 'Create action unavailable without archive');
        }
      }
      await render(null);
    }
    results.push('startup');

    doc.settings.fic = {
      enabled: true,
      company: { id: 'company', name: 'Azienda di prova' },
      product: { id: 'product', name: 'Consulenza' },
    };
    const appState = new AppState();
    appState.acceptNativeSession(session());
    await render(
      <ClientsView
        doc={doc}
        hasToken
        appState={appState}
        onOpenQuote={() => {}}
        requestDelete={() => {}}
      />,
    );
    check(
      document.querySelectorAll('[data-slot=skeleton]').length === 25,
      'Client table loading shape missing',
    );
    check(
      document.body.innerText.includes('Partita IVA'),
      'Client headings hidden while loading',
    );
    check(
      document.querySelector('[aria-label="Cerca clienti Fatture in Cloud"]'),
      'Search hidden while loading',
    );
    await act(async () => {
      clients.resolve(ok({ clients: [client], page: 1 }));
    });
    await click(find('[aria-label="Azioni per Cliente di prova"]'));
    const clientActions = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ];
    check(
      clientActions.length === 2 &&
        clientActions.every((item) => item.querySelector('svg')),
      'Both client actions must have an icon',
    );
    check(
      clientActions[1]!.textContent?.trim() === 'Aggiungi una sede',
      'Client site action label unclear',
    );
    check(
      clientActions[0]!.textContent?.trim() === 'Apri scheda cliente',
      'Client details action label unclear',
    );
    await click(clientActions[0]!);
    check(
      document.querySelectorAll('[data-slot=skeleton]').length === 12,
      'Client detail skeleton missing',
    );
    await click(button('Chiudi'));
    await act(async () => {
      details.resolve(
        ok({
          ...client,
          fields: [{ key: 'name', value: 'Risposta obsoleta' }],
        }),
      );
    });
    check(
      !document.body.innerText.includes('Risposta obsoleta'),
      'Closed client request was not invalidated',
    );
    clients = deferred();
    await click(button('Aggiorna'));
    await act(async () => {
      clients.resolve(ok({ clients: [], page: 1 }));
    });
    check(
      document.body.innerText.includes('Nessun cliente trovato'),
      'Successful empty client results missing',
    );
    clients = deferred();
    await click(button('Aggiorna'));
    await act(async () => {
      clients.resolve(err({ code: 'IO', message: 'FIC non disponibile' }));
    });
    check(
      document.body.innerText.includes('Recupero clienti non riuscito'),
      'Client error missing',
    );
    check(
      !document.body.innerText.includes('Nessun cliente trovato'),
      'Client failure presented as empty results',
    );
    let creation = deferred<Result<FicCreateClientResult>>();
    const submissions: FicCreateClientInput[] = [];
    const searches: string[] = [];
    window.cash.fic.createClient = (input) => {
      check(input.companyId === 'company', 'Wrong company for client creation');
      submissions.push(input.client);
      return creation.promise;
    };
    window.cash.fic.searchClients = async (input) => {
      searches.push(input.query);
      return ok({ clients: [client], page: 1 });
    };
    await click(button('Nuovo cliente'));
    check(
      find('#new-client-advanced-trigger').getAttribute('aria-expanded') ===
        'false',
      'Advanced client options should start collapsed',
    );
    await fill('#new-client-name', '  Cliente minimo  ');
    await click(button('Crea su FIC'));
    check(
      submissions.length === 0,
      'Client creation allowed without client type',
    );
    check(
      find('#new-client-advanced-trigger').getAttribute('aria-expanded') ===
        'false',
      'Missing client type opened advanced options',
    );
    await choose('#new-client-type', 'Azienda / professionista');
    await click(button('Crea su FIC'));
    check(
      JSON.stringify(submissions[0]) ===
        JSON.stringify({ name: 'Cliente minimo', type: 'company' }),
      'Minimum client payload contains unwanted defaults',
    );
    check(
      button('Creazione…').hasAttribute('disabled'),
      'Repeated creation allowed while pending',
    );
    check(
      button('Annulla').hasAttribute('disabled'),
      'Creation can be dismissed while pending',
    );
    await act(async () => {
      creation.resolve(
        ok({
          outcome: 'created',
          client: { ...client, displayName: 'Cliente minimo' },
        }),
      );
    });
    check(
      !document.querySelector('#new-client-name'),
      'Successful creation did not close dialog',
    );
    check(
      searches.at(-1) === 'Cliente minimo',
      'Created client was not searched on FIC',
    );
    check(
      document.body.innerText.includes('Cliente creato su Fatture in Cloud'),
      'Remote creation success missing',
    );

    creation = deferred();
    await click(button('Nuovo cliente'));
    await fill('#new-client-name', 'Cliente avanzato');
    await choose('#new-client-type', 'Privato');
    await click(find('#new-client-advanced-trigger'));
    await fill('#new-client-code', 'C42');
    await fill('#new-client-tax_code', '01234567890');
    await fill('#new-client-address_extra', 'Interno 2');
    await fill('#new-client-contact_person', 'Mario');
    await fill('#new-client-certified_email', 'pec non valida');
    await choose('#new-client-e_invoice', 'Disattiva');
    await fill('#new-client-payment-terms', '0');
    await click(find('#new-client-advanced-trigger'));
    await click(button('Crea su FIC'));
    check(submissions.length === 1, 'Invalid advanced email was sent');
    check(
      find('#new-client-advanced-trigger').getAttribute('aria-expanded') ===
        'true',
      'Invalid collapsed advanced field was not revealed',
    );
    await fill('#new-client-certified_email', 'cliente@pec.it');
    await click(find('#new-client-advanced-trigger'));
    await click(button('Crea su FIC'));
    check(
      submissions[1]?.code === 'C42' &&
        submissions[1]?.type === 'person' &&
        submissions[1]?.tax_code === '01234567890' &&
        submissions[1]?.address_extra === 'Interno 2' &&
        submissions[1]?.contact_person === 'Mario' &&
        submissions[1]?.e_invoice === false &&
        submissions[1]?.default_payment_terms === 0,
      'Collapsed advanced options lost their values',
    );
    await act(async () => {
      document
        .querySelector<HTMLFormElement>('[role=dialog] form')!
        .dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    check(submissions.length === 2, 'Repeated POST dispatched while pending');
    await act(async () => {
      creation.resolve(
        err({ code: 'CONFLICT', message: 'Cliente già presente' }),
      );
    });
    check(
      document.body.innerText.includes('Cliente già presente'),
      'Creation error hidden',
    );
    check(
      document.querySelector<HTMLInputElement>('#new-client-name')!.value ===
        'Cliente avanzato',
      'Rejected client form data lost',
    );
    creation = deferred();
    await click(button('Crea su FIC'));
    await act(async () => {
      creation.resolve(
        ok({
          outcome: 'uncertain',
          diagnostic: 'Controlla il cliente in FIC prima di riprovare.',
        }),
      );
    });
    check(
      document.body.innerText.includes('Creazione da verificare'),
      'Uncertain creation presented as success',
    );
    check(
      button('Crea su FIC').hasAttribute('disabled'),
      'Uncertain creation allows another POST',
    );
    await click(button('Chiudi'));
    await render(null);
    appState.acceptNativeSession({ ...session(), readOnly: true });
    await render(
      <ClientsView
        doc={doc}
        hasToken
        appState={appState}
        onOpenQuote={() => {}}
        requestDelete={() => {}}
      />,
    );
    check(
      button('Nuovo cliente').hasAttribute('disabled'),
      'Client creation allowed with read-only archive',
    );
    appState.acceptNativeSession(session());
    await render(null);
    results.push('clients');

    const quote = {
      ...meta(),
      number: 1,
      date: '2026-01-01',
      items: [],
      snapshotRevision: 0,
      exportAttempts: [],
    };
    await render(
      <CustomerDialog
        open
        onOpenChange={() => {}}
        quote={quote}
        doc={doc}
        hasToken
        results={[client]}
        searching
        onSearch={async () => {}}
        onSelect={() => true}
      />,
    );
    check(
      document.querySelectorAll('[data-slot=skeleton]').length === 8,
      'Quote client search skeleton missing',
    );
    check(
      !document.body.innerText.includes(client.displayName),
      'Stale client results selectable during search',
    );
    await render(
      <CustomerDialog
        open
        onOpenChange={() => {}}
        quote={quote}
        doc={doc}
        hasToken
        results={[]}
        searchError
        onSearch={async () => {}}
        onSelect={() => true}
      />,
    );
    check(
      document.body.innerText.includes('Ricerca clienti non riuscita'),
      'Quote client search error missing',
    );
    await render(null);
    results.push('customer-search');

    const parent = { ...meta(), name: 'Attività' };
    const child = { ...meta(), name: 'Caffè', parentId: parent.id };
    let categoryId = '';
    function CategoryPicker() {
      const [value, setValue] = useState('');
      return (
        <BankCategoryCombobox
          id="category"
          categories={[parent, child]}
          value={value}
          onChange={(next) => {
            categoryId = next;
            setValue(next);
          }}
        />
      );
    }
    await render(<CategoryPicker />);
    await fill('#category', 'CAFFE ATTIVITA');
    check(
      document.querySelectorAll('[role=option]').length === 1,
      'Category accent, word and hierarchy filtering failed',
    );
    await key(find('#category'), 'ArrowDown');
    await key(find('#category'), 'Enter');
    check(
      categoryId === child.id,
      'Keyboard category selection did not preserve ID',
    );
    await render(null);

    let entityId = '';
    function EntityPicker() {
      const [value, setValue] = useState('');
      return (
        <Dialog open>
          <DialogContent>
            <DialogTitle>Selezione di prova</DialogTitle>
            <SearchableSelect
              id="entity"
              name="entity"
              value={value}
              options={[
                { value: '', label: 'Nessuna' },
                { value: 'site-id', label: 'Sede Roma' },
              ]}
              onValueChange={(next) => {
                entityId = next;
                setValue(next);
              }}
            />
          </DialogContent>
        </Dialog>
      );
    }
    await render(<EntityPicker />);
    await key(find('#entity'), 'ArrowDown');
    check(
      document.querySelector('[aria-label="Cerca opzioni"]'),
      'Popup combobox did not open with keyboard in dialog',
    );
    await fill('[aria-label="Cerca opzioni"]', 'roma');
    await key(find('[aria-label="Cerca opzioni"]'), 'ArrowDown');
    await key(find('[aria-label="Cerca opzioni"]'), 'Enter');
    check(
      entityId === 'site-id',
      'Popup combobox selection did not preserve ID',
    );
    await click(find('#entity'));
    await key(find('[aria-label="Cerca opzioni"]'), 'Escape');
    await act(async () => {
      await new Promise(requestAnimationFrame);
    });
    check(
      document.activeElement === find('#entity'),
      'Combobox did not restore focus inside dialog',
    );
    await render(null);
    await render(
      <form>
        <SelectField
          id="required"
          name="required"
          required
          defaultValue=""
          options={[
            { value: '', label: 'Scegli' },
            { value: 'id', label: 'Opzione' },
          ]}
        />
        <SelectField
          id="disabled"
          name="disabled"
          disabled
          defaultValue="id"
          options={[{ value: 'id', label: 'Opzione' }]}
        />
      </form>,
    );
    check(
      !document.querySelector('form')!.checkValidity(),
      'Required empty select passed validation',
    );
    await choose('#required', 'Opzione');
    check(
      document.querySelector('form')!.checkValidity(),
      'Selected required select failed validation',
    );
    const formData = new FormData(document.querySelector('form')!);
    check(
      formData.get('required') === 'id' && !formData.has('disabled'),
      'Select form submission lost IDs or included disabled field',
    );
    await click(find('#disabled'));
    check(
      find('#disabled').getAttribute('aria-expanded') === 'false',
      'Disabled select opened',
    );
    await render(null);
    results.push('controls');

    const profile = createFiscalPreset2026();
    profile.desiredMonthlyNet = '3000.00';
    profile.fiscal.reducedEligibilityConfirmed = true;
    doc.profiles.push(profile);
    await render(
      <ProfileEditor profile={profile} doc={doc} appState={appState} />,
    );
    check(
      new FormData(document.querySelector('form')!).get('activityPhase') ===
        profile.fiscal.activityPhase,
      'Initial fiscal field missing from FormData',
    );
    await click(button('Fiscalità'));
    await choose('#activityPhase', 'Primi 5 periodi · agevolazione spettante');
    check(
      new FormData(document.querySelector('form')!).get('activityPhase') ===
        'reduced_eligible',
      'Changed fiscal field missing from FormData',
    );
    await click(button('Anteprima'));
    const reducedPreview = document.body.innerText;
    await click(button('Fiscalità'));
    await choose('#activityPhase', 'Oltre i primi 5 periodi / non spettante');
    await click(button('Anteprima'));
    check(
      document.body.innerText !== reducedPreview,
      'Fiscal selection did not update the preview immediately',
    );
    await click(button('Fiscalità'));
    await choose('#activityPhase', 'Primi 5 periodi · agevolazione spettante');
    await click(button('Salva come Da verificare'));
    check(
      appState.document!.profiles[0]!.fiscal.activityPhase ===
        'reduced_eligible',
      'Fiscal select did not save: ' + JSON.stringify(appState.error),
    );
    await render(null);
    results.push('fiscal-form');

    const shell = (view: 'catalog' | 'dashboard' | 'bank-summary') => (
      <AppShell
        appState={appState}
        view={view}
        onView={() => {}}
        onOpenUpdates={() => {}}
        onOpenBackup={() => {}}
        years={[2026, 2025]}
        selectedYear={2026}
        onYearChange={() => {}}
      >
        <input id="editing" defaultValue="Bozza" />
      </AppShell>
    );
    localStorage.removeItem('cash:sidebar-open');
    await render(shell('catalog'));
    const content = find('#editing').parentElement!;
    check(
      !document.querySelector('#app-year'),
      'Year selector shown where the year does not apply',
    );
    const input = find('#editing');
    input.focus();
    let animationChanges = 0;
    const observer = new MutationObserver(() => {
      animationChanges++;
    });
    observer.observe(content, { attributes: true, attributeFilter: ['class'] });
    await fill('#editing', 'Bozza modificata');
    await render(shell('catalog'));
    check(
      find('#editing') === input &&
        document.activeElement === input &&
        !animationChanges,
      'Ordinary render restarted navigation or lost focus',
    );
    await render(shell('dashboard'));
    check(
      !content.classList.contains('section-enter'),
      'Dashboard received duplicate entry animation',
    );
    observer.disconnect();
    await render(shell('bank-summary'));
    const currentPages = document.querySelectorAll('[aria-current="page"]');
    check(
      currentPages.length === 1 &&
        currentPages[0]!.textContent === 'Analisi spese' &&
        document.querySelector('h1')?.textContent === 'Analisi spese' &&
        document.querySelector('#app-year') &&
        ![...document.querySelectorAll('button')].some(
          (entry) => entry.textContent?.trim() === 'Spese',
        ),
      'Navigation must be flat with a single current page',
    );
    // Collapsing keeps the view mounted and the choice survives a restart.
    const sidebar = () =>
      find('[data-slot=sidebar]').getAttribute('data-state');
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'b', ctrlKey: true }),
      );
    });
    check(
      sidebar() === 'collapsed' &&
        localStorage.getItem('cash:sidebar-open') === 'false' &&
        find('#editing') === input &&
        (input as HTMLInputElement).value === 'Bozza modificata',
      'Ctrl+B did not collapse the sidebar in place',
    );
    await render(null);
    await render(shell('bank-summary'));
    check(sidebar() === 'collapsed', 'Sidebar preference not restored');
    await click(find('[data-sidebar=trigger]'));
    check(
      sidebar() === 'expanded' &&
        localStorage.getItem('cash:sidebar-open') === 'true',
      'Sidebar trigger did not expand and remember it',
    );
    // Database commands live in Impostazioni → Dati e backup only.
    check(
      !document.querySelector('[aria-label="Azioni archivio"]'),
      'Top bar still duplicates database commands',
    );
    await render(null);
    results.push('navigation');

    const listDoc = createEmptyDocument();
    const listed = addQuote(listDoc);
    listed.customTitle = 'Preventivo con clic singolo';
    const listState = new AppState();
    listState.acceptNativeSession(session(listDoc));
    const openedQuotes: string[] = [];
    const deletedQuotes: string[] = [];
    await render(
      <QuotesView
        doc={listDoc}
        appState={listState}
        hasToken={false}
        setActiveQuoteId={(id) => {
          if (id) openedQuotes.push(id);
        }}
        requestDelete={(target) => {
          if (target.kind === 'quote') deletedQuotes.push(target.id);
        }}
      />,
    );
    await click(find('tbody td:first-child'));
    check(
      openedQuotes.length === 1 && openedQuotes[0] === listed.id,
      'Single click did not open the quote',
    );
    await click(find('[aria-label="Azioni Preventivo con clic singolo"]'));
    const quoteActions = [
      ...document.querySelectorAll<HTMLElement>('[role=menuitem]'),
    ];
    check(
      quoteActions.length === 1 &&
        quoteActions[0]!.textContent?.trim() === 'Elimina' &&
        quoteActions[0]!.querySelector('svg'),
      'Quote actions must contain only delete with a trash icon',
    );
    await click(quoteActions[0]!);
    check(
      openedQuotes.length === 1 &&
        deletedQuotes.length === 1 &&
        deletedQuotes[0] === listed.id,
      'Delete action opened the quote or requested deletion more than once',
    );
    await key(find('tbody tr'), 'Enter');
    check(openedQuotes.length === 2, 'Quote row is not keyboard accessible');
    await render(null);
    results.push('quote-list');

    const helpDoc = structuredClone(doc);
    helpDoc.profiles[0]!.confirmed = true;
    helpDoc.fiscalPaymentOverrides = [{ year: 2026, total: '12582.66' }];
    helpDoc.financialSnapshot = {
      source: 'fatture_in_cloud',
      company: { id: 'company', name: 'Studio di prova' },
      acquiredAt: '2026-10-22T10:00:00Z',
      issuedDocuments: [
        {
          id: 'invoice',
          type: 'invoice',
          date: '2026-10-01',
          amountGross: '2000.00',
          payments: [
            { amount: '2000.00', status: 'paid', paidDate: '2026-10-01' },
          ],
        },
      ],
      receivedDocuments: [],
    };
    await render(
      <TooltipProvider>
        <DashboardView
          doc={helpDoc}
          year={2026}
          appState={appState}
          onEditProfile={() => {}}
          onOpenQuote={() => {}}
          onNewQuote={() => {}}
        />
        <BankSummaryView doc={doc} year={2026} />
        <FinancialOverviewDashboard
          overview={calculateFinancialOverview(helpDoc, 2026, '2026-10-22')}
        />
      </TooltipProvider>,
    );
    for (const [label, explanation] of [
      ['Come interpretare il valore orario', 'non una tariffa obbligatoria'],
      ['Capacità Cliente', 'giorni disponibili'],
      ['Incassato', 'anche per fatture degli anni precedenti'],
      ['Uscite dai Conti', 'imposte comprese'],
      ['Imposte da Versare', 'totale del commercialista'],
      ['Netto Disponibile', 'non il saldo del conto'],
      ['Come leggere il flusso delle spese', 'Più categorie'],
      [
        'Perché i totali delle categorie non sono sommabili',
        'superare il 100%',
      ],
    ] as const) {
      const trigger =
        document.querySelector<HTMLElement>(`button[aria-label="${label}"]`) ??
        button(label);
      await act(async () => trigger.focus());
      // Base UI opens on keyboard focus and positions the popup asynchronously.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });
      const tooltip = document.getElementById(
        trigger.getAttribute('aria-describedby') ?? '',
      );
      check(
        tooltip?.getAttribute('role') === 'tooltip',
        'Missing accessible tooltip',
      );
      check(
        tooltip!.textContent?.includes(explanation),
        'Contextual explanation lost',
      );
      check(
        trigger.getAttribute('aria-describedby')?.includes(tooltip!.id),
        'Tooltip is not associated with its trigger',
      );
      await key(trigger, 'Escape');
      await act(async () => trigger.blur());
    }
    check(
      document.body.innerText.includes('Totali non sommabili'),
      'Category overlap warning must stay visible',
    );
    await render(null);
    results.push('contextual-help');

    const rows = Array.from({ length: 55 }, (_, index) => ({
      id: String(index),
      name: 'Riga ' + String(index).padStart(2, '0'),
    }));
    const paged = (data = rows, pageResetKey?: string) => (
      <DataTable
        preferencesKey="test-pagination"
        data={data}
        columns={[{ id: 'name', header: 'Nome', value: (row) => row.name }]}
        getRowKey={(row) => row.id}
        emptyMessage="Vuoto"
        searchPlaceholder="Cerca righe"
        pageResetKey={pageResetKey}
      />
    );
    await render(paged());
    check(
      document.querySelectorAll('tbody tr').length === 20,
      'Initial pagination wrong',
    );
    await choose('[aria-label="Filtra la ricerca per colonna"]', 'Nome');
    await fill('[aria-label="Cerca righe"]', 'Riga 0');
    check(
      document.querySelectorAll('tbody tr').length === 10,
      'Column search filter wrong',
    );
    await fill('[aria-label="Cerca righe"]', '');
    await choose('[data-slot=select-trigger]:not([aria-label])', '50');
    check(
      document.querySelectorAll('tbody tr').length === 50,
      'Page size change failed',
    );
    await click(find('[aria-label="Pagina successiva"]'));
    check(
      document.querySelectorAll('tbody tr').length === 5,
      'Next page failed',
    );
    results.push('table');
    await choose('[data-slot=select-trigger]:not([aria-label])', '100');
    check(
      document.querySelectorAll('tbody tr').length === 55,
      'Page size 100 failed',
    );
    await choose('[data-slot=select-trigger]:not([aria-label])', '20');
    const bodyRows = () => document.querySelectorAll('tbody tr').length;
    const current = () =>
      document.querySelector('[aria-current=page]')?.textContent;
    const disabled = (selector: string) =>
      (find(selector) as HTMLButtonElement).disabled;
    check(
      current() === '1' &&
        disabled('[aria-label="Pagina precedente"]') &&
        document.body.innerText.includes('1–20 di 55') &&
        !document.body.innerText.includes('55 righe'),
      'First page state or single row count wrong',
    );
    await click(find('[aria-label="Pagina 3"]'));
    check(
      bodyRows() === 15 &&
        current() === '3' &&
        disabled('[aria-label="Pagina successiva"]'),
      'Numbered page navigation failed',
    );
    await click(find('[aria-label^="Pagina 3 di 3"]'));
    await fill('[aria-label="Vai alla pagina"]', '9');
    check(
      find('[aria-label="Vai alla pagina"]').getAttribute('aria-invalid') ===
        'true' && button('Vai').disabled,
      'Out of range page was accepted',
    );
    await fill('[aria-label="Vai alla pagina"]', '1.5');
    check(button('Vai').disabled, 'Fractional page was accepted');
    await fill('[aria-label="Vai alla pagina"]', '2');
    await click(button('Vai'));
    check(
      bodyRows() === 20 &&
        current() === '2' &&
        !document.querySelector('[aria-label="Vai alla pagina"]') &&
        document.activeElement ===
          document.querySelector('[aria-label^="Pagina 2 di 3"]'),
      'Page jump failed or lost focus',
    );
    await click(find('[aria-label^="Pagina 2 di 3"]'));
    await key(find('[aria-label="Vai alla pagina"]'), 'Escape');
    check(
      current() === '2' &&
        !document.querySelector('[aria-label="Vai alla pagina"]'),
      'Escape did not cancel the page jump',
    );
    await click(find('[aria-label="Pagina 3"]'));
    // Fewer rows (a deletion): the stored page itself must become valid.
    await render(paged(rows.slice(0, 30)));
    check(bodyRows() === 10 && current() === '2', 'Page not clamped');
    await render(paged());
    check(
      bodyRows() === 20 && current() === '2',
      'A stale page came back when rows returned',
    );
    await click(find('[aria-label="Ordina per Nome"]'));
    await click(find('[aria-label="Ordina per Nome"]'));
    await click(find('[aria-label="Pagina 2"]'));
    await render(paged(rows, 'filtro'));
    check(
      current() === '1' && find('tbody td').textContent === 'Riga 54',
      'A filter change kept the page or reset the sort',
    );
    await render(null);

    localStorage.removeItem('cash:table-columns:v1:test-columns');
    localStorage.removeItem('cash:table-columns:v1:test-columns-other');
    const tableRows = [
      { id: 'b', name: 'Beta', amount: 20 },
      { id: 'a', name: 'Alfa', amount: 100 },
      { id: 'c', name: 'Gamma', amount: 3 },
    ];
    const configurableTable = (preferencesKey = 'test-columns') => (
      <DataTable
        preferencesKey={preferencesKey}
        data={tableRows}
        columns={[
          { id: 'name', header: 'Nome', value: (row) => row.name },
          { id: 'amount', header: 'Importo', value: (row) => row.amount },
          {
            id: 'actions',
            header: 'Azioni',
            value: () => 'Apri',
            sortable: false,
            configurable: false,
          },
        ]}
        getRowKey={(row) => row.id}
        emptyMessage="Vuoto"
      />
    );
    const firstCell = () => find('tbody td').textContent;
    const headers = () =>
      [...document.querySelectorAll('thead th')]
        .map((el) => el.textContent)
        .join('|');
    await render(configurableTable());
    check(
      find('[aria-label="Configura colonne"]').closest('th') ===
        document.querySelector('thead th:last-child'),
      'Column control must be in the rightmost header, next to actions',
    );
    await click(find('[aria-label="Ordina per Importo"]'));
    check(firstCell() === 'Gamma', 'Numeric ascending sort failed');
    await click(find('[aria-label="Ordina per Importo"]'));
    check(firstCell() === 'Alfa', 'Numeric descending sort failed');
    await click(find('[aria-label="Ordina per Importo"]'));
    check(
      firstCell() === 'Beta',
      'Third sort click did not restore original order',
    );
    await click(find('[aria-label="Ordina per Nome"]'));
    check(firstCell() === 'Alfa', 'Text sort failed');
    await click(find('[aria-label="Configura colonne"]'));
    const amountCheckbox = [...document.querySelectorAll<HTMLElement>('label')]
      .find((el) => el.textContent === 'Importo')!
      .querySelector<HTMLElement>('[role=checkbox]')!;
    await click(amountCheckbox);
    check(headers() === 'Nome|Azioni', 'Hidden column remains in header');
    check(
      document.querySelectorAll('tbody tr:first-child td').length === 2,
      'Hidden column remains in cells',
    );
    check(
      document.querySelector(
        '[role=checkbox][aria-disabled="true"], [role=checkbox][disabled]',
      ),
      'Last visible data column can be hidden',
    );
    await render(null);
    await render(configurableTable());
    check(headers() === 'Nome|Azioni', 'Column visibility was not persisted');
    await render(configurableTable('test-columns-other'));
    check(
      headers() === 'Nome|Importo|Azioni',
      'Preferences leaked to a different table',
    );
    await render(configurableTable());
    await click(find('[aria-label="Configura colonne"]'));
    await click(button('Ripristina colonne'));
    check(headers() === 'Nome|Importo|Azioni', 'Reset failed');
    const settleDrag = async () =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 250));
      });
    const handle = find('[aria-label="Sposta colonna Nome"]');
    handle.focus();
    await key(handle, ' ');
    await settleDrag();
    await key(handle, 'ArrowDown');
    await settleDrag();
    await key(handle, ' ');
    await settleDrag();
    check(
      headers() === 'Importo|Nome|Azioni',
      'Keyboard drag did not reorder columns',
    );
    check(firstCell() === '20', 'Reordered cells do not follow their headers');
    await render(null);
    await render(configurableTable());
    check(
      headers() === 'Importo|Nome|Azioni',
      'Column order was not persisted',
    );
    await render(null);

    type GroupedRow = { id: string; amount: number; children?: GroupedRow[] };
    await render(
      <DataTable<GroupedRow>
        preferencesKey="test-grouped-columns"
        data={[
          {
            id: 'B',
            amount: 30,
            children: [
              { id: 'B1', amount: 20 },
              { id: 'B2', amount: 10 },
            ],
          },
          {
            id: 'A',
            amount: 10,
            children: [
              { id: 'A1', amount: 9 },
              { id: 'A2', amount: 1 },
            ],
          },
        ]}
        columns={[
          { id: 'name', header: 'Nome', value: (row) => row.id },
          { id: 'amount', header: 'Importo', value: (row) => row.amount },
        ]}
        getRowKey={(row) => row.id}
        getSubRows={(row) => row.children ?? []}
        emptyMessage="Vuoto"
      />,
    );
    const groupedOrder = () =>
      [...document.querySelectorAll('tbody tr td:first-child')]
        .map((el) => el.textContent)
        .join(',');
    check(groupedOrder() === 'B,B1,B2,A,A1,A2', 'Default group order changed');
    await click(find('[aria-label="Ordina per Importo"]'));
    check(
      groupedOrder() === 'A,A2,A1,B,B2,B1',
      'Ascending sorting split category groups',
    );
    await click(find('[aria-label="Ordina per Importo"]'));
    check(
      groupedOrder() === 'B,B1,B2,A,A1,A2',
      'Descending sorting split category groups',
    );
    await click(find('[aria-label="Ordina per Importo"]'));
    check(
      groupedOrder() === 'B,B1,B2,A,A1,A2',
      'Default group order was not restored',
    );
    await render(null);

    doc.bankExpenseCategories.push(parent, child);
    doc.bankExpenseRules.push(
      { ...meta(), matchText: 'Adobe', categoryId: child.id },
      { ...meta(), matchText: 'Taxi', categoryId: parent.id },
    );
    doc.bankExpenses.push({
      ...meta(),
      date: '2026-01-01',
      description: 'Adobe',
      amount: '-10.00',
      categoryIds: [],
    });
    await render(
      <BankRulesTable
        doc={doc}
        readOnly={false}
        onEdit={() => {}}
        onDelete={() => {}}
      />,
    );
    await choose('#bank-rule-matches-filter', 'Con corrispondenze');
    check(
      document.querySelector('tbody')!.innerText.includes('Adobe') &&
        !document.querySelector('tbody')!.innerText.includes('Taxi'),
      'Matched rule filter failed',
    );
    await choose('#bank-rule-matches-filter', 'Senza corrispondenze');
    check(
      !document.querySelector('tbody')!.innerText.includes('Adobe') &&
        document.querySelector('tbody')!.innerText.includes('Taxi'),
      'Unmatched rule filter failed',
    );
    await render(null);
    results.push('bank-filters');

    appState.financialSyncing = true;
    await render(
      <FinancialAnalysisView
        doc={doc}
        appState={appState}
        hasToken
        year={2026}
      />,
    );
    check(
      document.querySelector('[data-slot=skeleton]') &&
        document.querySelector('[aria-label="Indicatori principali"]'),
      'First sync hid local financial indicators',
    );
    const snapshot = {
      source: 'fatture_in_cloud' as const,
      company: { id: 'company', name: 'Snapshot precedente' },
      acquiredAt: '2026-01-01T12:00:00Z',
      issuedDocuments: [],
      receivedDocuments: [],
    };
    doc.financialSnapshot = snapshot;
    await render(
      <FinancialAnalysisView
        doc={doc}
        appState={appState}
        hasToken
        year={2026}
      />,
    );
    check(
      !document.querySelector('[data-slot=skeleton]') &&
        document.querySelector('[aria-label="Indicatori principali"]') &&
        document.querySelector('[aria-label="Sincronizzazione in corso"]') &&
        doc.financialSnapshot === snapshot,
      'Refresh replaced or hid the previous financial snapshot',
    );
    // A failed sync has ended: AppState clears financialSyncing in its finally block.
    appState.financialSyncing = false;
    appState.financialSyncError = {
      code: 'IO',
      message: 'Sincronizzazione non riuscita',
    };
    await render(
      <FinancialAnalysisView
        doc={doc}
        appState={appState}
        hasToken
        year={2026}
      />,
    );
    check(
      document.querySelector(
        '[aria-label^="Ultimo aggiornamento non riuscito"]',
      ),
      'Financial sync error hidden',
    );
    await render(null);
    results.push('financial-loading');

    const config: BackupConfig = {
      installationId: '78a2634a-ceab-43bb-911a-c36f7ed56378',
      destination: 'C:\\Cash\\Backups',
      enabled: false,
      intervalHours: 24,
      retention: 10,
    };
    const backup: BackupState = {
      config,
      running: false,
      latest: null,
      entries: [],
      nextAt: null,
      error: null,
      warning: null,
      destinationMissing: false,
      unprotectedChanges: false,
    };
    appState.backup = backup;
    appState.status = 'Salvato';
    let manualBackups = 0;
    window.cash.backup.run = async () => {
      manualBackups++;
      return ok(backup);
    };
    await render(<DataBackupPanel appState={appState} />);
    check(
      find('#backup-frequency').hasAttribute('disabled'),
      'Frequency must be disabled with automatic backup off',
    );
    check(
      !button('Crea backup ora').disabled,
      'Manual backup unavailable with automatic disabled',
    );
    check(
      document.querySelector('[data-slot=empty]'),
      'Missing backup empty state',
    );
    await click(button('Crea backup ora'));
    check(manualBackups === 1, 'Manual backup was not invoked');
    appState.backup = { ...backup, running: true, phase: 'snapshot' };
    await render(<DataBackupPanel appState={appState} />);
    check(
      button('Crea backup ora').disabled &&
        button('Ripristina dati').disabled &&
        button('Seleziona cartella').disabled,
      'Incompatible backup actions remained enabled',
    );
    check(
      document.body.innerText.includes('Creazione snapshot') &&
        !document.querySelector('[data-slot=progress]'),
      'Snapshot progress must be indeterminate',
    );
    appState.backup = {
      ...backup,
      running: true,
      phase: 'copying',
      totalBytes: 200,
      bytesCopied: 50,
    };
    await render(<DataBackupPanel appState={appState} />);
    check(
      document
        .querySelector('[role=progressbar]')
        ?.getAttribute('aria-valuenow') === '25',
      'Backup progress does not reflect copied bytes',
    );
    appState.backup = {
      ...backup,
      destinationMissing: true,
      error: {
        code: 'FILE_NOT_FOUND',
        message: 'Cartella backup rimossa',
        action: 'Ricrea o cambia cartella.',
      },
    };
    await render(<DataBackupPanel appState={appState} />);
    check(
      document.body.innerText.includes('Cartella backup rimossa') &&
        button('Ricrea cartella') &&
        button('Cambia destinazione'),
      'Missing corrective backup actions',
    );
    await render(null);
    results.push('backup-controls');

    const fineco = { ...meta(), name: 'Fineco', bank: 'Fineco' as const };
    doc.bankAccounts = [fineco];
    const refund = {
      ...meta(),
      date: '2026-01-02',
      description: 'Rimborso cliente',
      amount: '25.00',
      categoryIds: [],
      accountId: fineco.id,
    };
    doc.bankExpenses.push(refund);
    appState.bankExpenseImporting = true;
    // Import outcomes are toasts raised by the state, never a box in the page.
    appState.bankExpenseImportSummary = {
      status: 'saved',
      accountName: 'Fineco',
      added: 1,
      addedIds: [refund.id],
      present: 2,
      skipped: { Autorizzato: 3 },
    };
    await render(
      <BankMovementsView doc={doc} appState={appState} year={2026} />,
    );
    const tableText = () => document.querySelector('tbody')!.innerText;
    check(
      document.querySelector('[data-slot=spinner]') &&
        document.body.innerText.includes('Importazione in corso') &&
        !document.body.innerText.includes('Importazione completata') &&
        !document.body.innerText.includes('Mostra solo i nuovi movimenti') &&
        tableText().includes('Adobe') &&
        !tableText().includes('Rimborso cliente') &&
        document.body.innerText.includes('Importa dai conti'),
      'Import feedback hid bank rows, showed an outcome box in the page or showed credits by default',
    );
    const segment = (label: string) =>
      [
        ...find('[aria-label="Tipo di movimento"]').querySelectorAll('button'),
      ].find((entry) => entry.textContent === label)!;
    check(
      segment('Uscite').getAttribute('aria-pressed') === 'true' &&
        segment('Entrate').getAttribute('aria-pressed') === 'false',
      'Uscite is not the default movement type',
    );
    await click(segment('Entrate'));
    check(
      tableText().includes('Rimborso cliente') &&
        document.querySelector('tbody img[alt="Fineco"][title="Fineco"]') &&
        !tableText().includes('Adobe') &&
        segment('Entrate').getAttribute('aria-pressed') === 'true',
      'Credit filter or account column missing',
    );
    await click(segment('Entrate'));
    check(
      segment('Entrate').getAttribute('aria-pressed') === 'true',
      'The segmented control was left without a choice',
    );
    const credit = [...document.querySelectorAll('tbody td')].find(
      (cell) => cell.textContent === eur('25.00'),
    );
    check(
      credit?.querySelector('.text-accent'),
      'Credits are not distinguished',
    );
    check(
      find('[aria-label="Filtri"]') &&
        !document.querySelector('[aria-label^="Rimuovi filtro"]'),
      'Filters active by default',
    );
    await click(find('[aria-label="Filtri"]'));
    await choose('[aria-labelledby="bank-account-filter"]', 'Senza conto');
    await transitioned();
    check(
      !tableText().includes('Rimborso cliente') &&
        document.querySelector('[aria-label="Filtri, 1 attivo"]') &&
        document.querySelector(
          '[aria-label="Rimuovi filtro Conto: Senza conto"]',
        ),
      'Account filter kept movements of another account or lost its chip',
    );
    await click(button('Azzera filtri'));
    await transitioned();
    check(
      tableText().includes('Rimborso cliente') &&
        segment('Entrate').getAttribute('aria-pressed') === 'true' &&
        !document.querySelector('[aria-label^="Rimuovi filtro"]'),
      'Azzera filtri changed the movement type or kept a filter',
    );
    await click(segment('Uscite'));
    doc.bankExpenses = doc.bankExpenses.filter((row) => row !== refund);
    await render(<BankAccountsSettings doc={doc} appState={appState} />);
    check(
      document.body.innerText.includes('Conti bancari') &&
        document.body.innerText.includes('Fineco') &&
        document.querySelector('[aria-label="Modifica Fineco"]') &&
        document.body.innerText.includes('File XLSX') &&
        !document.body.innerText.includes('Importa dai conti'),
      'Bank account settings missing account or management controls',
    );
    // The single import summary: counts, period, coverage holes, rows to verify.
    doc.bankAccounts = [
      {
        ...fineco,
        coverage: [
          { from: '2026-10-01', to: '2026-10-10' },
          { from: '2026-10-15', to: '2026-10-31' },
        ],
      },
    ];
    const known = doc.bankExpenses[0]!;
    const fresh = {
      date: '2026-11-02',
      description: 'Bar Centrale',
      amount: '-3.50',
    };
    let confirmed: unknown;
    appState.bankExpenseImporting = false;
    appState.bankExpenseImportSummary = null;
    appState.confirmBankImport = async (covered) => {
      confirmed = { covered };
      return true;
    };
    appState.bankImportPreview = {
      accountId: fineco.id,
      context: 0,
      documentId: doc.documentId,
      statement: {
        bank: 'Fineco',
        fileName: 'movimenti.xlsx',
        rows: [fresh],
        period: { from: known.date, to: '2026-11-02' },
        skipped: { Autorizzato: 1 },
      },
      plan: {
        added: [fresh],
        present: 4,
      },
    };
    await render(
      <BankMovementsView doc={doc} appState={appState} year={2026} />,
    );
    const summaryRows = [
      ...document.querySelectorAll<HTMLTableRowElement>(
        '[role=dialog] tbody tr',
      ),
    ].map((row) =>
      [...row.cells].map((cell) => cell.textContent?.trim()).join('|'),
    );
    check(
      document.body.innerText.includes('Importa in Fineco') &&
        summaryRows[0] === 'Nel file|1|' &&
        summaryRows[1] === 'Già presenti|4|' &&
        summaryRows[2] === 'Nuovi da importare|1|' &&
        summaryRows[3]?.startsWith('Uscite|1|') &&
        summaryRows[4]?.startsWith('Entrate|0|') &&
        summaryRows[5] === 'Non definitivi (Autorizzato), esclusi|1|' &&
        document.body.innerText.includes('Dichiarato nel file') &&
        !document.body.innerText.includes('Da verificare') &&
        document.body.innerText.includes('Mancano') &&
        document.body.innerText.includes(`dal ${dateIt('2026-10-11')} a oggi`),
      'Import summary missing counts, period or holes: ' +
        JSON.stringify(summaryRows),
    );
    // Warnings live under the card, readable without opening anything.
    check(
      find('[aria-label="Avvisi per Fineco"]').textContent!.includes('Mancano'),
      'Card warnings missing',
    );
    const confirm = [
      ...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button'),
    ].find((entry) => entry.textContent?.trim() === 'Importa');
    check(confirm && !confirm.disabled, 'Import summary cannot be confirmed');
    await click(confirm!);
    check(
      JSON.stringify(confirmed) ===
        JSON.stringify({
          covered: { from: known.date, to: '2026-11-02' },
        }),
      'Import summary confirmed another period: ' + JSON.stringify(confirmed),
    );
    appState.bankImportPreview = null;
    results.push('bank-import');
    await render(null);

    // A movement's category opens what assigned it; saves go through AppState.
    const ruleDoc = createEmptyDocument();
    const software = { ...meta(), name: 'Software' };
    const travel = { ...meta(), name: 'Trasferte' };
    const personal = { ...meta(), name: 'Personali' };
    ruleDoc.bankExpenseCategories.push(software, travel, personal);
    ruleDoc.bankExpenseRules.push(
      { ...meta(), matchText: 'adobe', categoryId: software.id },
      { ...meta(), matchText: 'paypal', categoryId: travel.id },
      { ...meta(), matchText: 'paypal adobe', categoryId: travel.id },
    );
    ruleDoc.bankExpenses.push({
      ...meta(),
      date: '2026-03-01',
      description: 'PAYPAL *ADOBE',
      amount: '-12.00',
      categoryIds: [personal.id, software.id],
      excludedFromCalculations: true,
    });
    const ruleState = new AppState();
    ruleState.acceptNativeSession(session(ruleDoc));
    const movementsView = () => (
      <TooltipProvider>
        <BankMovementsView
          doc={ruleState.document!}
          appState={ruleState}
          year={2026}
        />
      </TooltipProvider>
    );
    const unsubscribeRules = ruleState.subscribe(() => {
      root.render(
        <CSPProvider disableStyleElements>{movementsView()}</CSPProvider>,
      );
    });
    try {
      await render(movementsView());
      check(
        !/\b(Auto|Manuale)\b/.test(document.querySelector('tbody')!.innerText),
        'Category source still shown as visible text',
      );
      for (const [label, source] of [
        [
          'Software',
          'Assegnata a mano e dalla regola «adobe»: modifica regola',
        ],
        ['Trasferte', 'Assegnata da 2 regole: scegli quale modificare'],
        ['Personali', 'Assegnata a mano: modifica categorie'],
      ] as const) {
        const trigger = button(label);
        await act(async () => trigger.focus());
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 100));
        });
        const tooltip = document.getElementById(
          trigger.getAttribute('aria-describedby') ?? '',
        );
        check(
          tooltip?.getAttribute('role') === 'tooltip' &&
            tooltip.textContent?.includes(source),
          'Category source tooltip missing: ' + label,
        );
        await key(trigger, 'Escape');
        await act(async () => trigger.blur());
      }
      const movementState = () => {
        const [row] = ruleState.document!.bankExpenses;
        return JSON.stringify([
          row!.categoryIds,
          row!.excludedFromCalculations,
          row!.updatedAt,
        ]);
      };
      const movementBefore = movementState();
      await click(button('Software'));
      check(
        (find('#bank-rule-text') as HTMLInputElement).value === 'adobe' &&
          document.body.innerText.includes('Modifica regola') &&
          document.body.innerText.includes('PAYPAL *ADOBE'),
        'Category did not open the rule that assigned it',
      );
      await fill('#bank-rule-text', 'adobe systems');
      await click(button('Conferma modifiche'));
      check(
        !document.querySelector('#bank-rule-text') &&
          ruleState.document!.bankExpenseRules.length === 3 &&
          ruleState.document!.bankExpenseRules[0]!.matchText ===
            'adobe systems',
        'Rule edit from the movements was not saved: ' +
          JSON.stringify(ruleState.error),
      );
      check(
        movementState() === movementBefore,
        'Rule edit changed manual categories or exclusion of the movement',
      );
      await click(button('Trasferte'));
      const choices = [
        ...document.querySelectorAll<HTMLElement>('[role=menuitem]'),
      ];
      check(
        choices.map((item) => item.textContent?.trim()).join('|') ===
          '«paypal»|«paypal adobe»',
        'Rule choice menu missing the matching rules',
      );
      await click(choices[1]!);
      check(
        (find('#bank-rule-text') as HTMLInputElement).value === 'paypal adobe',
        'Chosen rule did not open',
      );
      await click(button('Annulla'));
      await click(button('Personali'));
      check(
        document.body.innerText.includes('Categorie manuali') &&
          !document.querySelector('#bank-rule-text') &&
          !/\bAuto\b/.test(document.body.innerText),
        'Manual category did not open the manual categories',
      );
      await click(button('Annulla'));
    } finally {
      unsubscribeRules();
    }
    results.push('bank-category-source');
    await render(null);

    // Movimenti: 50 rows a page, selection across pages, card as account filter,
    // Senza categoria, saved columns, read-only.
    const pagedDoc = createEmptyDocument();
    const office = { ...meta(), name: 'Ufficio' };
    const finecoCard = { ...meta(), name: 'Fineco', bank: 'Fineco' as const };
    const revolutCard = {
      ...meta(),
      name: 'Revolut',
      bank: 'Revolut' as const,
    };
    pagedDoc.bankAccounts = [finecoCard, revolutCard];
    pagedDoc.bankExpenseCategories.push(office);
    pagedDoc.bankExpenseRules.push({
      ...meta(),
      matchText: 'cancelleria',
      categoryId: office.id,
    });
    pagedDoc.bankExpenses = Array.from({ length: 60 }, (_, index) => ({
      ...meta(),
      date: `2026-${String((index % 12) + 1).padStart(2, '0')}-0${Math.floor(index / 12) + 1}`,
      description:
        index < 5
          ? `Cancelleria ${index}`
          : index < 8
            ? `Manuale ${index}`
            : `Spesa ${index}`,
      amount: `-${index + 1}.00`,
      categoryIds: index >= 5 && index < 8 ? [office.id] : [],
      accountId: index % 2 ? revolutCard.id : finecoCard.id,
    }));
    // Saved before the redesign: column ids and the storage key are unchanged.
    const movementColumns = 'cash:table-columns:v1:bank-movements';
    localStorage.setItem(
      movementColumns,
      JSON.stringify({
        order: [
          'date',
          'description',
          'account',
          'amount',
          'categories',
          'counts',
        ],
        hidden: ['account'],
      }),
    );
    const pagedState = new AppState();
    pagedState.acceptNativeSession(session(pagedDoc));
    const pagedView = () => (
      <TooltipProvider>
        <BankMovementsView
          doc={pagedState.document!}
          appState={pagedState}
          year={2026}
        />
      </TooltipProvider>
    );
    const unsubscribePaged = pagedState.subscribe(() => {
      root.render(
        <CSPProvider disableStyleElements>{pagedView()}</CSPProvider>,
      );
    });
    const pageRange = (text: string) =>
      find('[data-slot=table-pagination]').textContent!.includes(text);
    const cards = () => [
      ...document.querySelectorAll<HTMLButtonElement>(
        '[data-slot=bank-card-filter]',
      ),
    ];
    try {
      await render(pagedView());
      check(
        !headers().includes('Conto') && headers().includes('Importo'),
        'Saved Movimenti column preferences were not applied: ' + headers(),
      );
      check(
        document.querySelectorAll('tbody tr').length === 50 &&
          pageRange('1–50 di 60'),
        'Movimenti does not show 50 rows a page',
      );
      await click(
        find('[aria-label^="Seleziona tutti i 60 movimenti filtrati"]'),
      );
      check(
        document.body.innerText.includes(
          '60 movimenti selezionati su 60 filtrati',
        ),
        'Select all did not cover every filtered row',
      );
      await click(find('[aria-label="Pagina 2"]'));
      check(
        [
          ...document.querySelectorAll('tbody [aria-label^="Seleziona "]'),
        ].every((box) => box.getAttribute('aria-checked') === 'true') &&
          document.querySelectorAll('tbody tr').length === 10,
        'Selection did not extend to the other page',
      );
      await click(segment('Tutti'));
      check(
        document.querySelector('[aria-current=page]')?.textContent === '1' &&
          !document.body.innerText.includes('selezionati su'),
        'A filter change kept the page or the selection',
      );
      // A card filters by its account and slides alone to the centre.
      check(
        cards().length === 2 &&
          cards().every((card) =>
            card
              .closest('li')!
              .style.viewTransitionName.startsWith('bank-card-'),
          ),
        'Both account cards should show, each named for the transition',
      );
      await click(find('[aria-label="Mostra solo i movimenti di Revolut"]'));
      await transitioned();
      const chosen = cards()[0]!;
      check(
        cards().length === 1 &&
          chosen.getAttribute('aria-label')!.endsWith('Revolut') &&
          chosen.getAttribute('aria-pressed') === 'true' &&
          chosen.closest('ul')!.classList.contains('justify-center') &&
          find('[aria-label="Rimuovi filtro Conto: Revolut"]') &&
          pageRange('1–30 di 30'),
        'The card did not filter by its account or did not stay alone',
      );
      await click(chosen);
      await transitioned();
      check(
        cards().length === 2 &&
          !document.querySelector('[aria-label^="Rimuovi filtro Conto"]') &&
          pageRange('1–50 di 60'),
        'Clicking the chosen card again did not show every account',
      );
      await click(find('[aria-label="Filtri"]'));
      await fill('#bank-filter', 'Senza categoria');
      await key(find('#bank-filter'), 'ArrowDown');
      await key(find('#bank-filter'), 'Enter');
      const pagedText = () => document.querySelector('tbody')!.innerText;
      check(
        pageRange('1–50 di 52') &&
          !pagedText().includes('Cancelleria') &&
          !pagedText().includes('Manuale') &&
          document.querySelector(
            '[aria-label="Rimuovi filtro Senza categoria"]',
          ),
        'Senza categoria kept rule or manual categories',
      );
      await click(find('[aria-label="Rimuovi filtro Senza categoria"]'));
      check(
        pageRange('1–50 di 60') &&
          segment('Tutti').getAttribute('aria-pressed') === 'true',
        'Removing the chip did not restore every movement',
      );
    } finally {
      unsubscribePaged();
      localStorage.removeItem(movementColumns);
    }
    await render(null);
    const readOnlyState = new AppState();
    readOnlyState.acceptNativeSession({ ...session(pagedDoc), readOnly: true });
    await render(
      <TooltipProvider>
        <BankMovementsView
          doc={pagedDoc}
          appState={readOnlyState}
          year={2026}
        />
      </TooltipProvider>,
    );
    check(
      button('Importa file').disabled &&
        button('Nuova spesa').disabled &&
        find('[aria-label^="Seleziona tutti"]').matches(
          '[aria-disabled="true"], [data-disabled]',
        ) &&
        !(find('[data-slot=bank-card-filter]') as HTMLButtonElement).disabled,
      'Read-only Movimenti allowed changes or blocked the account filter',
    );
    results.push('bank-movements');
    await render(null);

    // Keep the view subscribed to the real AppState: mutations replace the document.
    const siteDoc = createEmptyDocument();
    const siteQuote = addQuote(siteDoc);
    siteQuote.client = client;
    const originalQuote = JSON.stringify(
      cashDocumentSchema.parse(siteDoc).quotes[0],
    );
    const siteState = new AppState();
    siteState.acceptNativeSession(session(siteDoc));
    let savedSites = structuredClone(siteDoc);
    let rejectSiteSave = false;
    const siteSave = deferred<Result<ArchiveSession>>();
    window.cash.archive.save = async (_path, current) => {
      if (rejectSiteSave) return siteSave.promise;
      savedSites = structuredClone(current);
      return ok(session(savedSites));
    };
    const searchCount = searches.length;
    const submissionCount = submissions.length;
    const quoteView = () => (
      <TooltipProvider>
        <QuotesView
          doc={siteState.document!}
          hasToken={false}
          appState={siteState}
          activeQuoteId={siteQuote.id}
          setActiveQuoteId={() => {
            throw new Error('Site creation navigated away');
          }}
          requestDelete={() => {}}
        />
      </TooltipProvider>
    );
    const unsubscribeSites = siteState.subscribe(() => {
      root.render(
        <CSPProvider disableStyleElements>{quoteView()}</CSPProvider>,
      );
    });
    try {
      await render(quoteView());
      const addSite = () => find('[aria-label="Aggiungi sede"]');
      await click(addSite());
      await fill('#site-name', 'Da annullare');
      await click(button('Annulla'));
      check(siteState.document!.sites.length === 0, 'Cancel inserted a site');
      for (const name of ['Sede Nord', 'Sede Sud']) {
        await click(addSite());
        check(
          (find('#site-name') as HTMLInputElement).value === '',
          'New site reused form data',
        );
        await fill('#site-name', '   ');
        await click(button('Salva sede'));
        check(
          document.querySelector('#site-name'),
          'Invalid site closed dialog',
        );
        await fill('#site-name', name);
        await click(button('Salva sede'));
        check(
          !document.querySelector('#site-name'),
          'Saved site did not close dialog',
        );
        check(
          JSON.stringify(siteState.document!.quotes[0]) === originalQuote,
          'Creating a site changed the quote',
        );
        await click(find('#quote-site'));
        check(
          [...document.querySelectorAll('[role=option]')].some(
            (option) =>
              option.textContent ===
              `${name} · Cliente corrente: ${client.displayName}`,
          ),
          'New site missing from current selector',
        );
        await key(find('#quote-site'), 'Escape');
      }
      check(
        siteState.document!.sites.every(
          (site) =>
            site.client?.companyId === client.companyId &&
            site.client.clientId === client.clientId,
        ),
        'Site associated with wrong client',
      );
      await choose(
        '#quote-site',
        `Sede Nord · Cliente corrente: ${client.displayName}`,
      );
      const selectedSite = JSON.stringify(
        siteState.document!.quotes[0]!.mainSite,
      );

      await click(addSite());
      await fill('#site-name', 'Sede Ovest');
      rejectSiteSave = true;
      await click(button('Salva sede'));
      check(
        button('Salvataggio…').matches(':disabled'),
        'Site submission still enabled while saving',
      );
      check(
        document.querySelector('#site-name'),
        'Site closed before disk save',
      );
      await act(async () => {
        siteSave.resolve(err({ code: 'IO', message: 'Disco non disponibile' }));
      });
      check(
        document.querySelector('#site-name') &&
          document.body.innerText.includes('Disco non disponibile'),
        'Failed disk save closed dialog or hid error',
      );
      rejectSiteSave = false;
      await click(button('Salva sede'));
      check(
        siteState.document!.sites.length === 3,
        'Save retry duplicated the site',
      );
      check(
        JSON.stringify(siteState.document!.quotes[0]!.mainSite) ===
          selectedSite,
        'Site creation replaced main site',
      );
      check(savedSites.sites.length === 3, 'Sites not persisted');
      await act(async () =>
        siteState.acceptNativeSession(session(structuredClone(savedSites))),
      );
      await choose(
        '#quote-site',
        `Sede Sud · Cliente corrente: ${client.displayName}`,
      );
      check(
        siteState.document!.quotes[0]!.mainSite?.name === 'Sede Sud',
        'Reopened site cannot be selected',
      );

      await act(async () =>
        siteState.acceptNativeSession({
          ...session(savedSites),
          readOnly: true,
        }),
      );
      check(
        addSite().hasAttribute('disabled'),
        'Read-only archive allows site creation',
      );
      await click(addSite());
      check(
        !document.querySelector('#site-name'),
        'Read-only opened site editor',
      );
      await act(async () => siteState.acceptNativeSession(session(savedSites)));
      await click(addSite());
      const otherDoc = structuredClone(savedSites);
      otherDoc.documentId = meta().id;
      await act(async () => siteState.acceptNativeSession(session(otherDoc)));
      check(
        !document.querySelector('#site-name'),
        'Old site dialog survived archive switch',
      );

      const noClient = structuredClone(savedSites);
      delete noClient.quotes[0]!.client;
      await act(async () => siteState.acceptNativeSession(session(noClient)));
      check(
        addSite().hasAttribute('disabled') &&
          document.body.innerText.includes('Scegli prima un cliente'),
        'Missing client not explained or not blocked',
      );
      const otherClient = structuredClone(savedSites);
      otherClient.quotes[0]!.client = { ...client, companyId: 'other-company' };
      delete otherClient.quotes[0]!.mainSite;
      await act(async () =>
        siteState.acceptNativeSession(session(otherClient)),
      );
      await click(find('#quote-site'));
      check(
        ![...document.querySelectorAll('[role=option]')].some((option) =>
          option.textContent?.startsWith('Sede Nord ·'),
        ),
        'Site leaked into a different company',
      );
      await key(find('#quote-site'), 'Escape');
      check(
        searches.length === searchCount &&
          submissions.length === submissionCount,
        'Site creation made unnecessary FIC requests',
      );
    } finally {
      unsubscribeSites();
    }
    await render(null);
    await render(
      <ClientDetailsDialog
        appState={siteState}
        doc={savedSites}
        client={client}
        details={{
          ...client,
          fields: [
            { key: 'name', value: client.displayName },
            { key: 'email', value: 'cliente@example.com' },
            { key: 'bank_iban', value: 'IBAN dimostrativo' },
            { key: 'notes', value: 'Note del cliente' },
            { key: 'custom_field', value: 'Campo aggiuntivo' },
            { key: 'internal_id', value: 'private-identifier' },
          ],
        }}
        loading={false}
        onClose={() => {}}
        onOpenQuote={() => {}}
        onAddSite={() => {}}
        onEditSite={() => {}}
        requestDelete={() => {}}
      />,
    );
    check(
      document.body.innerText.includes('Sedi in Cash (3)') &&
        document.body.innerText.includes('Sede Nord') &&
        document.body.innerText.includes('Sede Sud'),
      'Created sites missing from client details',
    );
    check(
      [
        'Anagrafica',
        'Contatti e indirizzo',
        'Fatturazione e pagamenti',
        'Altre informazioni',
        'cliente@example.com',
        'IBAN dimostrativo',
        'Note del cliente',
        'Campo aggiuntivo',
      ].every((text) => document.body.innerText.includes(text)) &&
        !document.body.innerText.includes('private-identifier'),
      'Client field grouping lost data or exposed an internal identifier',
    );
    results.push('quote-sites');
    return results;
  } finally {
    await act(async () => {
      root.unmount();
    });
  }
}

export async function runQuoteClientLayoutChecks() {
  const root = createRoot(document.getElementById('root')!);
  const doc = createEmptyDocument();
  const quote = addQuote(doc);
  const appState = new AppState();
  const longName =
    'Azienda dimostrativa per consulenza e servizi tecnologici internazionali Società a responsabilità limitata';
  const check = (condition: unknown, message: string) => {
    if (!condition) throw new Error(`${message} (viewport ${innerWidth})`);
  };
  try {
    for (const name of [longName, 'Cliente breve', undefined]) {
      quote.client = name
        ? {
            source: 'fatture_in_cloud',
            companyId: 'company',
            clientId: 'client',
            displayName: name,
          }
        : undefined;
      await act(async () => {
        root.render(
          <TooltipProvider>
            <div style={{ padding: 24 }}>
              <QuotesView
                doc={doc}
                hasToken={false}
                appState={appState}
                activeQuoteId={quote.id}
                setActiveQuoteId={() => {}}
                requestDelete={() => {}}
              />
            </div>
          </TooltipProvider>,
        );
        await document.fonts.ready;
        await new Promise(requestAnimationFrame);
      });
      const button = document.querySelector<HTMLButtonElement>(
        'button:has(.lucide-user-round)',
      )!;
      const grid = button.closest('[data-quote-properties]')!;
      const bounds = button.getBoundingClientRect();
      check(
        button.scrollWidth <= button.clientWidth,
        'Client content overflows',
      );
      check(grid.scrollWidth <= grid.clientWidth, 'Quote fields overflow');
      check(
        document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
        'Quote header introduces horizontal scrolling',
      );
      for (const child of button.children) {
        const rect = child.getBoundingClientRect();
        check(
          rect.width > 0 &&
            rect.left >= bounds.left &&
            rect.right <= bounds.right,
          'Client icon, name or badge escapes its button',
        );
      }
      const text = button.querySelector('span')!;
      check(
        text.textContent === (name ?? 'Scegli cliente'),
        'Client name lost',
      );
      check(
        name === longName
          ? text.scrollWidth > text.clientWidth &&
              getComputedStyle(text).textOverflow === 'ellipsis'
          : text.scrollWidth <= text.clientWidth,
        'Client name truncation is incorrect',
      );
      check(
        !!button.querySelector('[data-slot=badge]') === !!name,
        'FIC badge incorrect',
      );
    }
    return 'quote-client-layout';
  } finally {
    await act(async () => root.unmount());
  }
}

export async function runFinancialFlowChecks() {
  const root = createRoot(document.getElementById('root')!);
  const doc = createEmptyDocument();
  doc.fiscalPaymentOverrides = [{ year: 2026, total: '5000.00' }];
  doc.bankExpenses = [
    {
      ...meta(),
      date: '2026-01-01',
      description: 'Spese operative',
      amount: '-10000.00',
      categoryIds: [],
    },
  ];
  doc.financialSnapshot = {
    source: 'fatture_in_cloud',
    company: { id: 'company', name: 'Studio' },
    acquiredAt: '2026-10-01T12:00:00Z',
    issuedDocuments: Array.from({ length: 6 }, (_, index) => ({
      id: `invoice-${index}`,
      type: 'invoice',
      date: '2026-01-01',
      amountGross: '10000.00',
      stampDuty: '0.00',
      entityId: `client-${index}`,
      entityName: `Cliente ${index + 1} con denominazione estesa`,
      payments: [
        { amount: '10000.00', status: 'paid', paidDate: '2026-01-01' },
      ],
    })),
    receivedDocuments: [],
  };
  const overview = calculateFinancialOverview(doc, 2026, '2026-10-01');
  const settled = async () => {
    await act(async () => {
      for (let frame = 0; frame < 4; frame++)
        await new Promise(requestAnimationFrame);
    });
  };
  // The flow card is the one with the fullscreen toggle, wherever the layout places it.
  const card = () =>
    document
      .querySelector(
        '[aria-label="Apri a pieno schermo"], [aria-label="Esci da pieno schermo"]',
      )!
      .closest<HTMLElement>('[data-slot="card"]')!;
  const checkFit = () => {
    const chart = card().querySelector<HTMLElement>('[data-slot="chart"]')!;
    const viewport = chart.parentElement!;
    const area = viewport.getBoundingClientRect();
    const diagram = chart.getBoundingClientRect();
    if (
      !viewport.clientWidth ||
      !viewport.clientHeight ||
      getComputedStyle(viewport).overflow !== 'hidden' ||
      diagram.left < area.left - 1 ||
      diagram.right > area.right + 1 ||
      diagram.top < area.top - 1 ||
      diagram.bottom > area.bottom + 1 ||
      card().scrollWidth > card().clientWidth
    )
      throw new Error('Financial flow overflows or clips the diagram');
  };
  try {
    for (const width of [320, 800, 1280]) {
      await act(async () => {
        root.render(
          <div style={{ width }}>
            <FinancialOverviewDashboard overview={overview} />
          </div>,
        );
      });
      await settled();
      checkFit();
    }
    await act(async () => {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timeout);
          document.removeEventListener('fullscreenchange', entered);
          document.removeEventListener('fullscreenerror', failed);
        };
        const entered = () => {
          cleanup();
          resolve();
        };
        const failed = () => {
          cleanup();
          reject(new Error('Financial flow fullscreen request was rejected'));
        };
        const timeout = setTimeout(() => {
          cleanup();
          reject(new Error('Financial flow did not enter fullscreen'));
        }, 5000);
        document.addEventListener('fullscreenchange', entered);
        document.addEventListener('fullscreenerror', failed);
        card().querySelector<HTMLButtonElement>('button')!.click();
      });
    });
    await settled();
    if (
      document.fullscreenElement !== card() ||
      card().querySelector('button')?.getAttribute('aria-pressed') !== 'true'
    )
      throw new Error('Financial flow fullscreen state is incorrect');
    checkFit();
    await act(async () => {
      await document.exitFullscreen();
    });
    await settled();
    if (
      card().querySelector('button')?.getAttribute('aria-pressed') !== 'false'
    )
      throw new Error('Financial flow did not restore its fullscreen button');
    checkFit();
    return 'financial-flow';
  } finally {
    if (document.fullscreenElement) await document.exitFullscreen();
    await act(async () => root.unmount());
  }
}

export async function renderMotionPreview(reduced: boolean) {
  window.cash.fic.searchClients = () => new Promise<never>(() => {});
  const root = createRoot(document.getElementById('root')!);
  const doc = createEmptyDocument();
  doc.settings.fic = {
    enabled: true,
    company: { id: 'company', name: 'Azienda di prova' },
    product: { id: 'product', name: 'Consulenza' },
  };
  const appState = new AppState();
  await act(async () => {
    root.render(
      <CSPProvider disableStyleElements>
        <AppShell
          appState={appState}
          view="clients"
          onView={() => {}}
          onOpenUpdates={() => {}}
          onOpenBackup={() => {}}
          years={[2026, 2025]}
          selectedYear={2026}
          onYearChange={() => {}}
        >
          <ClientsView
            doc={doc}
            hasToken
            appState={appState}
            onOpenQuote={() => {}}
            requestDelete={() => {}}
          />
          <Card>
            <CardContent className="flex items-center gap-4">
              <label htmlFor="preview-site">Sede principale</label>
              <SearchableSelect
                id="preview-site"
                value=""
                options={[
                  { value: '', label: 'Nessuna' },
                  { value: 'site', label: 'Sede Roma' },
                ]}
              />
              <Spinner aria-label="Operazione in corso" />
              <Skeleton className="h-6 w-40" />
            </CardContent>
          </Card>
        </AppShell>
      </CSPProvider>,
    );
  });
  await document.fonts.ready;
  const content = document.querySelector<HTMLElement>('.section-enter')!;
  const skeleton = document.querySelector<HTMLElement>('[data-slot=skeleton]')!;
  const spinner = document.querySelector<HTMLElement>('[data-slot=spinner]')!;
  if (!content || !skeleton || !spinner)
    throw new Error('Motion preview missing');
  if (reduced) {
    for (const element of [content, skeleton, spinner]) {
      if (getComputedStyle(element).animationName !== 'none')
        throw new Error('Reduced motion did not disable animation');
    }
  } else if (getComputedStyle(content).animationName !== 'section-enter')
    throw new Error('Section transition CSS missing');
  if (!document.querySelector('[role=status]'))
    throw new Error('Loading state lost without motion');
  return true;
}
