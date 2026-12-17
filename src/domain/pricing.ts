import { PRICE_TOLERANCE, type PriceReference, type UsageRecord } from './types.ts';

export function calibratePrice(records: UsageRecord[], service: string, region: string, version: string): PriceReference | null {
  let eligible = records.filter((record) => record.identityResolved && !record.duplicateOf
    && record.calendar && record.effective.service === service && record.effective.region === region
    && record.effective.requests !== null && record.effective.requests > 0
    && record.effective.cost_usd !== null && record.effective.cost_usd > 0);
  while (eligible.length > 0) {
    const rates = eligible.map(({ effective }) => effective.cost_usd! / effective.requests! * 1000)
      .sort((a, b) => a - b);
    const middle = Math.floor(rates.length / 2);
    const median = rates.length % 2 === 1 ? rates[middle]! : (rates[middle - 1]! + rates[middle]!) / 2;
    const reference: PriceReference = {
      id: `${version}:${service}:${region}`, service, region,
      recordIds: eligible.map((record) => record.id), sampleCount: eligible.length,
      usdPer1000: median, minimum: rates[0]!, maximum: rates.at(-1)!, tolerance: PRICE_TOLERANCE,
    };
    // Refine only during source calibration; reported price outliers cannot be reference members.
    const accepted = eligible.filter(({ effective }) =>
      comparePrice(effective.requests!, effective.cost_usd!, reference).withinTolerance);
    if (accepted.length === eligible.length) return reference;
    eligible = accepted;
  }
  return null;
}

export function comparePrice(requests: number, cost: number, reference: PriceReference) {
  const expectedCost = requests / 1000 * reference.usdPer1000;
  const lowerCost = Math.max(0, expectedCost * (1 - reference.tolerance) - 0.005);
  const upperCost = expectedCost * (1 + reference.tolerance) + 0.005;
  const epsilon = Number.EPSILON * Math.max(1, Math.abs(cost), upperCost) * 4;
  return {
    referenceId: reference.id, expectedCost, lowerCost, upperCost,
    observedUsdPer1000: requests > 0 ? cost / requests * 1000 : null,
    deviationPercent: expectedCost > 0 ? (cost / expectedCost - 1) * 100 : null,
    withinTolerance: requests > 0 && cost >= lowerCost - epsilon && cost <= upperCost + epsilon,
  };
}
