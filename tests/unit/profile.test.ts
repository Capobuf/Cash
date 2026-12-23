import { describe, expect, it } from 'vitest';
import {
  calculateFiscalProjection,
  calculateProfile,
  previewProfile,
} from '../../src/domain/calculations';
import { createFiscalPreset2026 } from '../../src/domain/model';
import {
  confirmProfile,
  copyProfileToYear,
  saveProfileRevision,
} from '../../src/domain/profiles';

describe('profilo economico e fiscale', () => {
  it('ricava dal netto desiderato e dai costi fissi il fatturato e la tariffa', () => {
    const profile = createFiscalPreset2026();
    Object.assign(profile, { confirmed: true, desiredMonthlyNet: '3000.00' });
    const result = calculateProfile(profile, '1200.00');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // After contributions and tax the revenue leaves the net and the fixed costs.
    expect(result.value).toMatchObject({
      annualNet: '36000.00',
      annualFixedCosts: '1200.00',
      revenueTarget: '49531.88',
      forfaitIncome: '33186.36',
      contributions: '8651.68',
      substituteTax: '3680.20',
      fiscalNet: '37200.00',
      availableClientMinutes: 65952,
      hourlyTarget: '45.06',
      netHourly: '32.75',
      fixedCostsHourly: '1.09',
    });
  });

  it('blocca la proiezione non confermata e non inventa valori', () => {
    const profile = createFiscalPreset2026();
    profile.desiredMonthlyNet = '3000.00';
    const result = calculateProfile(profile, '0.00');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('MISSING_DATA');
  });

  it('lascia la pianificazione ma omette il fisco oltre 100 mila', () => {
    const profile = createFiscalPreset2026();
    // About 104.000 € of revenue.
    Object.assign(profile, { confirmed: true, desiredMonthlyNet: '6500.00' });
    const result = calculateProfile(profile, '0.00');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.fiscalNet).toBeUndefined();
  });

  it('mostra anteprima 5%/15% e richiede conferma separata per il 5%', () => {
    const profile = createFiscalPreset2026();
    profile.desiredMonthlyNet = '3000.00';
    profile.fiscal.activityPhase = 'reduced_eligible';
    const ordinaryPreview = previewProfile(profile, '0.00');
    expect(ordinaryPreview.ok && ordinaryPreview.value.effectiveTaxRate).toBe(
      '15',
    );
    profile.fiscal.reducedEligibilityConfirmed = true;
    const reducedPreview = previewProfile(profile, '0.00');
    expect(reducedPreview.ok && reducedPreview.value.effectiveTaxRate).toBe(
      '5',
    );
    profile.fiscal.reducedEligibilityConfirmed = false;
    expect(confirmProfile(profile, '0.00').ok).toBe(false);
  });

  it('ogni modifica crea revisione Da verificare e la copia annuale non è confermata', () => {
    const profile = createFiscalPreset2026();
    profile.desiredMonthlyNet = '3000.00';
    profile.confirmed = true;
    const draft = structuredClone(profile);
    draft.desiredMonthlyNet = '3100.00';
    const saved = saveProfileRevision(profile, draft);
    expect(saved.revision).toBe(2);
    expect(saved.confirmed).toBe(false);
    const copied = copyProfileToYear(profile, 2027);
    expect(copied.ok && copied.value.confirmed).toBe(false);
    expect(copied.ok && copied.value.id).not.toBe(profile.id);
  });

  it('richiede conferma specifica oltre la soglia ordinaria', () => {
    const profile = createFiscalPreset2026();
    // About 88.000 € of revenue.
    profile.desiredMonthlyNet = '5500.00';
    expect(confirmProfile(profile, '0.00').ok).toBe(false);
    profile.fiscal.ordinaryApplicabilityConfirmed = true;
    expect(confirmProfile(profile, '0.00').ok).toBe(true);
  });

  it('richiede di configurare INPS nel nuovo anno senza modificare il profilo originale', () => {
    const source = createFiscalPreset2026();
    source.desiredMonthlyNet = '3000.00';
    source.confirmed = true;
    const copied = copyProfileToYear(source, 2027);
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    expect(copied.value.fiscal.contributionRate).toBe('0');
    expect(source.fiscal.contributionRate).toBe('26.07');
    expect(confirmProfile(copied.value, '0.00')).toMatchObject({
      ok: false,
      error: { field: 'contributionRate' },
    });
    copied.value.fiscal.contributionRate = '24';
    expect(confirmProfile(copied.value, '0.00')).toMatchObject({
      ok: true,
      value: { confirmed: true },
    });
  });

  it.each(['0', '0.00', '-1', '100.01', 'NaN', 'Infinity'])(
    'non produce una previsione con aliquota INPS %s',
    (rate) => {
      const fiscal = createFiscalPreset2026().fiscal;
      fiscal.contributionRate = rate;
      expect(calculateFiscalProjection('27268.40', fiscal)).toMatchObject({
        ok: false,
        error: { field: 'contributionRate' },
      });
    },
  );
});
