import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  createEmptyDocument,
  createFiscalPreset2026,
} from '../../src/domain/model';
import { AppShell } from '../../src/renderer/components/Layout';
import { DashboardView } from '../../src/renderer/views/DashboardView';
import { AppState } from '../../src/renderer/state';
import type { View } from '../../src/renderer/types';

describe('selezione anno', () => {
  it('mostra il selettore condiviso nell’header solo dove l’anno conta', () => {
    const appState = new AppState();
    const render = (view: View) =>
      renderToStaticMarkup(
        <AppShell
          appState={appState}
          view={view}
          onView={() => {}}
          onOpenUpdates={() => {}}
          onOpenBackup={() => {}}
          years={[2026, 2025]}
          selectedYear={2025}
          onYearChange={() => {}}
        >
          <div>Contenuto</div>
        </AppShell>,
      );
    for (const view of [
      'dashboard',
      'financial-analysis',
      'bank-summary',
      'bank-movements',
    ] as const) {
      const html = render(view);
      expect(html.indexOf('<header')).toBeLessThan(
        html.indexOf('id="app-year"'),
      );
      expect(html).toMatch(/data-slot="select-value"[^>]*>2025<\/span>/);
      expect(html).toContain('role="combobox"');
    }
    for (const view of [
      'quotes',
      'clients',
      'catalog',
      'bank-categories',
      'settings',
    ] as const)
      expect(render(view)).not.toContain('id="app-year"');
  });

  it('usa il profilo dell’anno scelto nella panoramica', () => {
    const doc = createEmptyDocument();
    const profile2025 = createFiscalPreset2026();
    Object.assign(profile2025, {
      year: 2025,
      confirmed: true,
      desiredMonthlyNet: '1000.00',
    });
    const profile2026 = createFiscalPreset2026();
    Object.assign(profile2026, {
      confirmed: true,
      desiredMonthlyNet: '5000.00',
    });
    doc.profiles.push(profile2025, profile2026);

    const html = renderToStaticMarkup(
      <DashboardView
        doc={doc}
        year={2025}
        appState={new AppState()}
        onEditProfile={() => {}}
        onOpenQuote={() => {}}
        onNewQuote={() => {}}
      />,
    );

    expect(html).toContain('>2025</span>');
    // The revenue each net asks, contributions and tax included.
    expect(html).toContain('15.978,02');
    expect(html).not.toContain('79.890,14');
  });
});
