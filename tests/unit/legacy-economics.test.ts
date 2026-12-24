import { expect, it } from 'vitest';
import {
  convertLegacySnapshot,
  desiredNetFromLegacy,
} from '../../src/domain/legacy-economics';
import { createFiscalPreset2026 } from '../../src/domain/model';

// The storage 12 migration rewrites every profile and quote once: its numbers
// are worked out here by hand, never with the functions under test.
// Preset 2026: 67% of the revenue is income, INPS 26.07% of it, tax 15% of the rest.
const { fiscal } = createFiscalPreset2026();

it('ricava il netto mensile che il vecchio fatturato obiettivo lasciava', () => {
  // 50,000 → income 33,500; INPS 8,733.45; tax 3,714.98. Less 2,400 of
  // planned costs and 1,000 of expenses: 34,151.57 a year.
  expect(desiredNetFromLegacy('50000.00', '1000.00', '2400.00', fiscal)).toBe(
    '2845.96',
  );
  // Costs above what is left never make a negative net.
  expect(desiredNetFromLegacy('1000.00', '0.00', '5000.00', fiscal)).toBe(
    '0.00',
  );
});

it('la vecchia tariffa diventa netto orario, senza costi fissi', () => {
  // 60 → income 40.20; INPS 10.48; tax 4.46: 14.94 to set aside.
  const converted = convertLegacySnapshot({
    sourceId: '6e2b0f1c-5d0a-4d43-9a37-0c2f6d1c2a11',
    year: 2026,
    revision: 1,
    availableClientMinutes: 60_000,
    hourlyTarget: '60.00',
    fiscal,
    revenueTarget: '50000.00',
    specificAnnualExpenses: '1000.00',
    revenueFromTime: '49000.00',
  });
  expect(converted).toMatchObject({
    hourlyTarget: '60.00',
    netHourly: '45.06',
    fixedCostsHourly: '0.00',
  });
  expect(converted).not.toHaveProperty('revenueTarget');
  expect(converted).not.toHaveProperty('revenueFromTime');
});
