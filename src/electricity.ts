export const domesticTariffs = ['110', '120', '140', '110A'] as const;
export type DomesticTariff = typeof domesticTariffs[number];

type Block = readonly [kwh: number, rateInCents: number];
type MonthlyTariff = { blocks: readonly Block[]; minimumInCents: number };

const blockSizes = [25, 25, 25, 25, 100, 50, 50, 200, 500, 500, 500, Infinity];
const blocks = (rates: readonly number[]): Block[] => rates.map((rate, index) => [blockSizes[index], rate]);
const standard = blocks([363, 504, 545, 627, 707, 807, 909, 1203, 1228, 1255, 1280, 1306]);

export const cebResidentialSchedule = {
  version: 'MU-CEB-residential-2026-05-01',
  effectiveFrom: '2026-05-01',
  currency: 'MUR',
  source: 'https://mokouran.ceb.mu/tariffs',
  calculator: 'https://mokouran.ceb.mu/bill_calculator',
  regulation: 'https://www.ceb.mu/files/files/publications/regulations/electricity_tariff_2026.pdf',
  tariffs: {
    '110': { blocks: standard, minimumInCents: 5060 },
    '120': { blocks: standard, minimumInCents: 21160 },
    '140': { blocks: standard, minimumInCents: 42435 },
    // The 2026 notice carries forward 110A. Use the current CEB publication and calculator.
    '110A': { blocks: blocks([218, 304, 328, 545, 615, 702, 790, 1046, 1068, 1091, 1113, 1136]), minimumInCents: 3100 },
  } satisfies Record<DomesticTariff, MonthlyTariff>,
};

export type ElectricityAssumptions =
  | { mode: 'ceb'; tariff: DomesticTariff; householdKwh: number; oldApplianceKwh?: number; householdSource: 'default' | 'user'; tariffSource: 'default' | 'user' }
  | { mode: 'flat'; rate: number };

export const defaultElectricity = {
  mode: 'ceb', tariff: '120', householdKwh: 200, householdSource: 'default', tariffSource: 'default',
} as const satisfies ElectricityAssumptions;

type CebAssumptions = Extract<ElectricityAssumptions, { mode: 'ceb' }>;

export function householdBaseline(settings: CebAssumptions) {
  return settings.householdKwh - (settings.oldApplianceKwh ?? 0);
}

export function isElectricityAssumptions(value: unknown): value is ElectricityAssumptions {
  if (typeof value !== 'object' || value === null) return false;
  const settings = value as Record<string, unknown>;
  const nonNegative = (number: unknown): number is number =>
    typeof number === 'number' && Number.isFinite(number) && number >= 0;
  if (settings.mode === 'flat') return nonNegative(settings.rate);
  return settings.mode === 'ceb' && domesticTariffs.some((tariff) => tariff === settings.tariff)
    && nonNegative(settings.householdKwh)
    && (settings.oldApplianceKwh === undefined
      || settings.householdSource === 'user' && nonNegative(settings.oldApplianceKwh) && settings.oldApplianceKwh <= settings.householdKwh)
    && (settings.householdSource === 'default' || settings.householdSource === 'user')
    && (settings.tariffSource === 'default' || settings.tariffSource === 'user');
}

export function monthlyElectricityCharge(kwh: number, tariff: DomesticTariff): number {
  if (!Number.isFinite(kwh) || kwh < 0) throw new RangeError('Monthly consumption must be finite and non-negative.');
  const schedule = cebResidentialSchedule.tariffs[tariff];
  let remaining = kwh;
  let cents = 0;
  for (const [size, rate] of schedule.blocks) {
    const units = Math.min(remaining, size);
    cents += units * rate;
    remaining -= units;
    if (remaining === 0) break;
  }
  // This is the consumption component, before whole-rupee rounding of the full invoice.
  return Math.max(cents, schedule.minimumInCents) / 100;
}

export function annualApplianceCost(annualKwh: number, settings: ElectricityAssumptions): number {
  if (settings.mode === 'flat') return annualKwh * settings.rate;
  const baseline = householdBaseline(settings);
  const without = monthlyElectricityCharge(baseline, settings.tariff);
  const withAppliance = monthlyElectricityCharge(baseline + annualKwh / 12, settings.tariff);
  return (withAppliance - without) * 12;
}
