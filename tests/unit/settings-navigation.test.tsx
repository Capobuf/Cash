import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyDocument,
  createManualProfile,
  meta,
  type BankAccount,
  type CashDocument,
} from '../../src/domain/model';
import { createQuote } from '../../src/domain/quotes';
import type { BackupState } from '../../src/shared/backup';
import { BankAccountsSettings } from '../../src/renderer/components/BankAccounts';
import { ficStatus } from '../../src/renderer/components/integrations/integration-status';
import { useHistoryState } from '../../src/renderer/hooks/use-history-state';
import {
  parseSettingsLocation,
  parseSettingsReturn,
  resolveSettingsLocation,
  resolveSettingsReturn,
  settingsDetail,
  settingsLocationKey,
} from '../../src/renderer/settings-navigation';
import { AppState } from '../../src/renderer/state';
import { ProfilesSettings } from '../../src/renderer/views/settings/ProfilesSettings';
import { SettingsOverview } from '../../src/renderer/views/settings/SettingsOverview';

afterEach(() => vi.unstubAllGlobals());

const backup = (patch: Partial<BackupState> = {}): BackupState => ({
  config: null,
  running: false,
  latest: null,
  unprotectedChanges: false,
  nextAt: null,
  entries: [],
  error: null,
  warning: null,
  destinationMissing: false,
  ...patch,
});

const ficUi = {
  hasToken: false,
  connectionError: false,
  setupInfo: { clientId: '', requiredScopes: [] },
  setSetupInfo() {},
  setHasToken() {},
  setConnectionError() {},
};
const ors = {
  hasKey: false,
  readError: false,
  busy: false,
  outcome: undefined,
  verify: vi.fn(),
};

function withProfile(year: number, confirmed = false) {
  const doc = createEmptyDocument();
  const profile = { ...createManualProfile(year), confirmed };
  doc.profiles.push(profile);
  return { doc, profile };
}

describe('posizione nelle impostazioni', () => {
  it('legge pagine, dettagli e schede storiche', () => {
    expect(parseSettingsLocation('costs')).toEqual({ page: 'costs' });
    expect(parseSettingsLocation('planning')).toEqual({ page: 'vehicles' });
    expect(parseSettingsLocation('resources')).toEqual({ page: 'costs' });
    expect(parseSettingsLocation('profiles')).toEqual({ page: 'profiles' });
    expect(
      parseSettingsLocation({ page: 'profiles', profileId: 'p1' }),
    ).toEqual({ page: 'profiles', profileId: 'p1' });
    expect(
      parseSettingsLocation({ page: 'integrations', integration: 'ors' }),
    ).toEqual({ page: 'integrations', integration: 'ors' });
    // A detail that does not exist falls back to its list.
    expect(
      parseSettingsLocation({ page: 'integrations', integration: 'stripe' }),
    ).toEqual({ page: 'integrations' });
    // A detail is never attached to a page that has none.
    expect(parseSettingsLocation({ page: 'data', profileId: 'p1' })).toEqual({
      page: 'data',
    });
    for (const value of [undefined, null, 42, 'ghost', { page: 'ghost' }])
      expect(parseSettingsLocation(value)).toEqual({ page: 'overview' });
  });

  it('non riapre il profilo di un altro archivio né uno eliminato', () => {
    const { doc, profile } = withProfile(2025);
    const location = { page: 'profiles' as const, profileId: profile.id };
    expect(resolveSettingsLocation(location, doc, doc.documentId)).toEqual(
      location,
    );
    // Same ids in a cloned archive: the entry belongs to the other one.
    expect(resolveSettingsLocation(location, doc, 'altro-archivio')).toEqual({
      page: 'profiles',
    });
    expect(resolveSettingsLocation(location, doc, undefined)).toEqual({
      page: 'profiles',
    });
    doc.profiles = [];
    expect(resolveSettingsLocation(location, doc, doc.documentId)).toEqual({
      page: 'profiles',
    });
  });

  it('torna alla schermata di partenza con il preventivo aperto, se esiste ancora', () => {
    const doc = createEmptyDocument();
    const quote = createQuote(doc);
    doc.quotes.push(quote);
    const target = parseSettingsReturn({ view: 'quotes', quoteId: quote.id });
    expect(target).toEqual({ view: 'quotes', quoteId: quote.id });
    expect(resolveSettingsReturn(target, doc, doc.documentId)).toEqual(target);
    expect(resolveSettingsReturn(target, doc, 'altro-archivio')).toEqual({
      view: 'quotes',
    });
    doc.quotes = [];
    expect(resolveSettingsReturn(target, doc, doc.documentId)).toEqual({
      view: 'quotes',
    });
    expect(parseSettingsReturn({ view: 'catalog' })).toEqual({
      view: 'catalog',
    });
    for (const value of [undefined, { view: 'settings' }, { view: 'ghost' }])
      expect(parseSettingsReturn(value)).toEqual({ view: 'dashboard' });
  });

  it('nomina il dettaglio aperto e distingue ogni schermata', () => {
    const { doc, profile } = withProfile(2026);
    expect(
      settingsDetail({ page: 'profiles', profileId: profile.id }, doc),
    ).toBe('Profilo 2026');
    expect(settingsDetail({ page: 'profiles' }, doc)).toBeUndefined();
    expect(
      settingsDetail({ page: 'integrations', integration: 'fic' }, doc),
    ).toBe('Fatture in Cloud');
    const keys = [
      { page: 'profiles' as const },
      { page: 'profiles' as const, profileId: profile.id },
      { page: 'integrations' as const },
      { page: 'integrations' as const, integration: 'ors' as const },
      { page: 'data' as const },
    ].map(settingsLocationKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('cronologia della navigazione', () => {
  function stubHistory(state: Record<string, unknown>) {
    const history = {
      state,
      pushState: vi.fn((next: Record<string, unknown>) => {
        history.state = next;
      }),
    };
    vi.stubGlobal('window', {
      history,
      addEventListener() {},
      removeEventListener() {},
    });
    return history;
  }
  function capture(key: string, options?: { resetsOthers: boolean }) {
    let push!: ReturnType<typeof useHistoryState<unknown>>[1];
    function Harness() {
      push = useHistoryState<unknown>(key, undefined, options)[1];
      return null;
    }
    renderToStaticMarkup(createElement(Harness));
    return push;
  }

  it('una sola voce per azione, con le chiavi collegate', () => {
    const history = stubHistory({ view: 'quotes', settings: 'data' });
    const push = capture('view');
    push('settings', {
      settings: { page: 'profiles', profileId: 'p1' },
      settingsReturn: { view: 'quotes', quoteId: 'q1' },
    });
    expect(history.pushState).toHaveBeenCalledOnce();
    expect(history.state).toEqual({
      view: 'settings',
      settings: { page: 'profiles', profileId: 'p1' },
      settingsReturn: { view: 'quotes', quoteId: 'q1' },
    });
  });

  it('una nuova schermata non eredita dettagli vecchi', () => {
    const history = stubHistory({ view: 'quotes', quote: 'q1' });
    capture('view', { resetsOthers: true })('settings', {
      settings: { page: 'overview' },
    });
    expect(history.state).toEqual({
      view: 'settings',
      settings: { page: 'overview' },
    });
  });

  it('non aggiunge voci quando nulla cambia', () => {
    const history = stubHistory({});
    capture('settings')(undefined);
    expect(history.pushState).not.toHaveBeenCalled();
  });
});

describe('stato di Fatture in Cloud', () => {
  const configured = () => {
    const fic = createEmptyDocument().settings.fic;
    fic.company = { id: 1, name: 'Studio' } as typeof fic.company;
    fic.product = 'fatture' as typeof fic.product;
    fic.enabled = true;
    return fic;
  };

  it('distingue configurazione, postazione ed errori', () => {
    const empty = createEmptyDocument().settings.fic;
    expect(ficStatus(empty, ficUi)).toBe('not-configured');
    const fic = configured();
    expect(ficStatus(fic, ficUi)).toBe('needs-device');
    expect(ficStatus(fic, { ...ficUi, hasToken: true })).toBe('active');
    expect(
      ficStatus(fic, { ...ficUi, hasToken: true, connectionError: true }),
    ).toBe('error');
    fic.enabled = false;
    expect(ficStatus(fic, { ...ficUi, hasToken: true })).toBe('disabled');
  });
});

describe('Panoramica', () => {
  function overview(doc: CashDocument, state = new AppState(), year = 2026) {
    return renderToStaticMarkup(
      createElement(SettingsOverview, {
        doc,
        appState: state,
        ficUi,
        ors,
        year,
        onNavigate: vi.fn(),
      }),
    );
  }

  it('segnala solo ciò che va sistemato', () => {
    // Reading the overview contacts nothing: effects do not run here.
    const doc = createEmptyDocument();
    doc.vehicles.push({
      ...meta(),
      name: 'Auto',
      fuel: 'Benzina',
      consumption: '20',
      consumptionUnit: 'km/l',
      annualKm: '10000',
      annualInsurance: '500',
      annualTax: '200',
      annualMaintenance: '300',
    });
    const state = new AppState();
    state.backup = backup();
    const markup = overview(doc, state);
    expect(markup).toContain('Da sistemare');
    expect(markup).toContain('Profilo 2026 mancante');
    expect(markup).toContain('Archivio senza backup valido');
    expect(markup).toContain('Regione del carburante mancante');
    expect(markup).toContain('Nessun conto');
    expect(markup).toContain('Non configurata');
  });

  it('senza problemi mostra solo il riepilogo', () => {
    const { doc } = withProfile(2026, true);
    const state = new AppState();
    state.backup = backup({
      latest: {
        id: 'b1',
        completedAt: '2026-12-01T10:00:00.000Z',
      } as BackupState['latest'],
    });
    const markup = overview(doc, state);
    expect(markup).not.toContain('Da sistemare');
    expect(markup).toContain('Confermato');
    expect(markup).toContain('Dati protetti');
  });

  it('indica un profilo da verificare per l’anno selezionato', () => {
    const { doc } = withProfile(2025);
    const markup = overview(doc, new AppState(), 2025);
    expect(markup).toContain('Profilo 2025 da verificare');
    expect(markup).toContain('Apri il profilo');
    expect(markup).toContain('Stato non disponibile');
  });
});

describe('pagine delle impostazioni', () => {
  it('profili come schede, dal più recente', () => {
    const doc = createEmptyDocument();
    doc.profiles.push(
      createManualProfile(2024),
      { ...createManualProfile(2026), confirmed: true },
      createManualProfile(2025),
    );
    const markup = renderToStaticMarkup(
      createElement(ProfilesSettings, {
        doc,
        appState: new AppState(),
        onOpenProfile: vi.fn(),
        onCopyProfile: vi.fn(),
        requestDelete: vi.fn(),
      }),
    );
    const order = ['2026', '2025', '2024'].map((year) =>
      markup.indexOf(`aria-label="Apri profilo ${year}"`),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(markup).toContain('aria-label="Azioni profilo 2025"');
    expect(markup).toContain('Confermato');
    expect(markup).toContain('Da verificare');
    expect(markup).not.toContain('Attivo');
  });

  it('conti come carte, con azioni accessibili e vincoli visibili', () => {
    const doc = createEmptyDocument();
    const fineco: BankAccount = { ...meta(), name: 'Fineco', bank: 'Fineco' };
    doc.bankAccounts = [fineco];
    doc.bankExpenses.push({
      ...meta(),
      date: '2026-01-10',
      description: 'Spesa',
      amount: '-10.00',
      categoryIds: [],
      accountId: fineco.id,
    });
    const markup = renderToStaticMarkup(
      createElement(BankAccountsSettings, {
        doc,
        appState: new AppState(),
        onOpenMovements: vi.fn(),
      }),
    );
    expect(markup).toContain('aria-label="Modifica Fineco"');
    expect(markup).toContain('aria-label="Elimina Fineco"');
    expect(markup).toContain('XLSX');
    expect(markup).toContain('Vai ai movimenti');
    expect(markup).toContain('aspect-[85.6/53.98]');
  });
});
