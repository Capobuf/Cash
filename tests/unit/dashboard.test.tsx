import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { calculateProfile } from '../../src/domain/calculations';
import {
  createEmptyDocument,
  createFiscalPreset2026,
  meta,
  type CashDocument,
} from '../../src/domain/model';
import { DashboardView } from '../../src/renderer/views/DashboardView';
import { AppState } from '../../src/renderer/state';
import { formatNumber, workdays } from '../../src/renderer/lib/format';

const fixture = () => {
  const doc = createEmptyDocument();
  const profile = createFiscalPreset2026();
  Object.assign(profile, { confirmed: true, revenueTarget: '50000.00' });
  doc.profiles.push(profile);
  return doc;
};
const render = (doc: CashDocument, year = 2026) =>
  renderToStaticMarkup(
    createElement(DashboardView, {
      doc,
      year,
      appState: new AppState(),
      onEditProfile: vi.fn(),
      onOpenQuote: vi.fn(),
      onNewQuote: vi.fn(),
    }),
  );

describe('Panoramica iniziale', () => {
  it('shows setup actions only while configuration is incomplete', () => {
    const doc = fixture();
    expect(render(doc)).toContain('3 configurazioni da completare');
    expect(render(doc)).toContain('Aggiungi una sede per le trasferte');
    doc.settings.fuelTerritory = 'Lombardia';
    doc.sites.push({ ...meta(), name: 'Studio' });
    doc.vehicles.push({
      ...meta(),
      name: 'Auto',
      fuel: 'benzina',
      consumption: '15',
      consumptionUnit: 'km/l',
      annualKm: '10000',
      annualInsurance: '500',
      annualTax: '200',
      annualMaintenance: '400',
    });
    const html = render(doc);
    expect(html).not.toContain('configurazioni da completare');
    expect(html).not.toContain('Configurazione operativa');
  });

  it('uses confirmed calculations and shows the hourly reference once in the annual profile', () => {
    const doc = fixture();
    const result = calculateProfile(doc.profiles[0]!, doc.businessCosts);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const html = render(doc);
    expect(html).toContain(formatNumber(result.value.hourlyTarget, 2));
    expect(html).not.toContain('Netto fiscale stimato');
    expect(html).not.toContain('Da incassare');
    expect(html).toContain(
      workdays(
        result.value.availableClientMinutes,
        Number(doc.profiles[0]!.capacity.hoursPerDay) * 60,
      ),
    );
    expect(html.match(/Valore Orario Obiettivo/g)).toHaveLength(1);
    for (const title of [
      'Profilo Annuale',
      'Fatturato Obiettivo',
      'Capacità Cliente',
      'Preventivi Recenti',
    ])
      expect(html).toContain(title);
    expect(html.match(/Nuovo preventivo/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Come interpretare il valore orario"');
    expect(html).not.toContain('Riprendi il lavoro');
  });

  it('keeps creation available without a profile and shows an explicit unavailable value', () => {
    const html = render(createEmptyDocument());
    expect(html).toContain('Profilo annuale mancante');
    expect(html).toContain('Crea profilo 2026');
    expect(html).toContain('Nuovo preventivo');
    expect(html).toContain('Nessun preventivo');
    expect(html).not.toContain('>0,00<');
  });

  it('labels draft targets and does not calculate an unconfirmed profile', () => {
    const doc = fixture();
    doc.profiles[0]!.confirmed = false;
    const html = render(doc);
    expect(html).toContain('Obiettivo del profilo da verificare');
    expect(html).toContain('Profilo da verificare');
    expect(html).toContain('Verifica profilo');
    expect(html).not.toContain('37.551,57');
  });

  it('reports calculation errors without replacing missing results with zero', () => {
    const doc = fixture();
    doc.profiles[0]!.capacity.clientTimePercentage = '0';
    const result = calculateProfile(doc.profiles[0]!, []);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const html = render(doc);
    expect(html).toContain('Calcolo non disponibile');
    expect(html).toContain(result.error.message);
    expect(html).not.toContain('>0,00<');
    expect(html).toContain('Nuovo preventivo');
  });

  it('keeps profile warnings visible above the cessation threshold', () => {
    const doc = fixture();
    doc.profiles[0]!.revenueTarget = '100000.01';
    const html = render(doc);
    expect(html).toContain('Superata la soglia di cessazione');
    expect(html).toContain('Indicazioni sul profilo');
  });

  it('preserves the six most recent quotes in reverse order', () => {
    const doc = fixture();
    doc.quotes = Array.from({ length: 7 }, (_, index) => ({
      ...meta(),
      number: index + 1,
      date: '2026-10-01',
      snapshotRevision: 0,
      exportAttempts: [],
      items: [
        {
          ...meta(),
          name: `Lavoro ${index}`,
          subItems: [],
          variantGroups: [],
          variantSelections: [],
        },
      ],
    }));
    const html = render(doc);
    expect(html).not.toContain('Preventivo #1');
    expect(html.indexOf('Preventivo #7')).toBeLessThan(
      html.indexOf('Preventivo #6'),
    );
    expect(html.match(/Apri Preventivo/g)).toHaveLength(6);
  });

  it('does not reuse a confirmed profile from another year', () => {
    const html = render(fixture(), 2027);
    expect(html).toContain('Crea profilo 2027');
    expect(html).toContain('Profilo annuale mancante');
    expect(html).not.toContain('50.000');
  });
});
