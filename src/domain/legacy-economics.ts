// Storage 12 (schema 18): the profile asks the desired net, not the revenue.
import { calculateFiscalProjection } from './calculations';
import { d, money } from './decimal';
import type { FiscalParameters, ProfileSnapshot } from './model';

/** The monthly net the old revenue target left: revenue less contributions,
 * tax, the planned business costs and the specific expenses; never negative. */
export function desiredNetFromLegacy(
  revenueTarget: string,
  specificAnnualExpenses: string,
  annualBusinessCosts: string,
  fiscal: FiscalParameters,
): string {
  const projection = calculateFiscalProjection(revenueTarget, fiscal);
  if (!projection.ok) return '0.00';
  const net = d(revenueTarget)
    .minus(projection.value.totalToReserve)
    .minus(annualBusinessCosts)
    .minus(specificAnnualExpenses)
    .div(12);
  return money(net.lt(0) ? 0 : net);
}

export interface LegacyProfileSnapshot extends Omit<
  ProfileSnapshot,
  'netHourly' | 'fixedCostsHourly'
> {
  revenueTarget: string;
  specificAnnualExpenses: string;
  revenueFromTime: string;
}

/** The old rate had no fixed costs: all it left after contributions and tax
 * was the net. Undefined when its fiscal parameters no longer project. */
export function convertLegacySnapshot(
  snapshot: LegacyProfileSnapshot,
): ProfileSnapshot | undefined {
  const {
    revenueTarget: _revenue,
    specificAnnualExpenses: _specific,
    revenueFromTime: _fromTime,
    ...kept
  } = snapshot;
  const projection = calculateFiscalProjection(
    money(snapshot.hourlyTarget),
    snapshot.fiscal,
  );
  if (!projection.ok) return undefined;
  return {
    ...kept,
    netHourly: money(
      d(snapshot.hourlyTarget).minus(projection.value.totalToReserve),
    ),
    fixedCostsHourly: '0.00',
  };
}
