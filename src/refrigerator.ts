import { annualApplianceCost, isElectricityAssumptions, type ElectricityAssumptions } from './electricity.ts';

export type Refrigerator = {
  name: string;
  price: number;
  annualKwh: number;
  capacity?: number;
};

export type Assumptions = { years: number } & ({ rate: number } | { electricity: ElectricityAssumptions });

export function compareRefrigerators(
  products: [Refrigerator, Refrigerator],
  assumptions: Assumptions,
) {
  const { years } = assumptions;
  const electricity = 'electricity' in assumptions ? assumptions.electricity : { mode: 'flat' as const, rate: assumptions.rate };
  for (const product of products) {
    if (!product.name.trim() || ![product.price, product.annualKwh].every(Number.isFinite)
      || product.price < 0 || product.annualKwh < 0 || (product.capacity !== undefined && (!Number.isFinite(product.capacity) || product.capacity <= 0))) {
      throw new RangeError('Enter a name, non-negative price and energy, and positive capacity.');
    }
  }
  if (!Number.isFinite(years) || years <= 0 || !isElectricityAssumptions(electricity)) {
    throw new RangeError('Enter a positive ownership period and a non-negative electricity rate.');
  }

  const [a, b] = products.map((product) => {
    const annualCost = annualApplianceCost(product.annualKwh, electricity);
    const electricityCost = annualCost * years;
    const total = product.price + electricityCost;
    if (![total, product.annualKwh * years].every(Number.isFinite)) {
      throw new RangeError('Enter smaller values to calculate a comparison.');
    }
    return { ...product, annualCost, electricityCost, total };
  });

  const comparison = compareOperatingCosts([
    { ...a, annualUse: a.annualKwh }, { ...b, annualUse: b.annualKwh },
  ], years);
  const { resourceSavings, ...result } = comparison;
  return { ...result, products: [a, b] as const, electricitySavings: resourceSavings };
}

export function compareOperatingCosts<T extends { price: number; annualCost: number; annualUse: number; total: number; capacity?: number }>(
  [a, b]: [T, T], years: number,
) {
  const cheaper = (first: number, second: number) => {
    const difference = Math.round((first - second) * 100) / 100;
    return difference === 0 ? null : difference < 0 ? 0 : 1;
  };
  const winner = cheaper(a.total, b.total);
  const efficient = a.annualUse === b.annualUse ? null : a.annualUse < b.annualUse ? 0 : 1;
  const upfront = cheaper(a.price, b.price);
  const annualDifference = Math.abs(a.annualCost - b.annualCost);
  const payback = upfront !== null && efficient !== null && upfront !== efficient && annualDifference > 0
    ? Math.abs(a.price - b.price) / annualDifference
    : null;
  const capacityMismatch = a.capacity !== undefined && b.capacity !== undefined && Math.abs(a.capacity - b.capacity) / Math.max(a.capacity, b.capacity) >= 0.2;

  return {
    products: [a, b] as const,
    winner,
    upfront,
    efficient,
    payback: payback !== null && Number.isFinite(payback) ? payback : null,
    capacityMismatch,
    savings: winner === null ? 0 : Math.abs(a.total - b.total),
    resourceSavings: Math.abs(a.annualUse - b.annualUse) * years,
  };
}

export function parseDecimal(value: string): number {
  const trimmed = value.trim();
  return /^\d+(?:[.,]\d+)?$/.test(trimmed) ? Number(trimmed.replace(',', '.')) : NaN;
}
