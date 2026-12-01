import { isFuelUnit } from './fuel.ts';

export const energyLabels = {
  year: 'kwhYear', month: 'kwhMonth', cycle: 'kwhCycle',
  hundred_cycles: 'kwhHundredCycles', watts: 'inputWatts', thousand_hours: 'kwhThousandHours', litres_per_100km: 'litresPer100Km', km_per_litre: 'kmPerLitre',
} as const;
export type EnergyUnit = keyof typeof energyLabels;
export const applianceCategories = [
  'refrigerator', 'washer', 'air_fryer', 'toaster', 'kettle', 'fan', 'heater', 'microwave', 'television', 'appliance', 'motorcycle', 'scooter',
] as const;
export type ApplianceCategory = typeof applianceCategories[number];
export const isCategory = (value: unknown): value is ApplianceCategory => applianceCategories.some((category) => category === value);
export const isEnergyUnit = (value: unknown): value is EnergyUnit =>
  typeof value === 'string' && Object.hasOwn(energyLabels, value);

export type ApplianceUsage = { cyclesPerWeek: number; minutesPerDay: number };
export const defaultUsage: ApplianceUsage = { cyclesPerWeek: 4, minutesPerDay: 30 };
export type UsageSettings = Partial<ApplianceUsage> & {
  minutesByCategory?: Partial<Record<ApplianceCategory, number>>;
};

const defaultMinutes: Partial<Record<ApplianceCategory, number>> = {
  television: 240,
  microwave: 10,
  air_fryer: 30,
  kettle: 10,
  toaster: 5,
  fan: 480,
};

export function effectiveUsage(category: ApplianceCategory | undefined, settings?: UsageSettings): ApplianceUsage {
  const type = category ?? 'appliance';
  return {
    cyclesPerWeek: settings?.cyclesPerWeek ?? defaultUsage.cyclesPerWeek,
    minutesPerDay: settings?.minutesByCategory?.[type] ?? settings?.minutesPerDay ?? defaultMinutes[type] ?? defaultUsage.minutesPerDay,
  };
}

export function usesOperatingTime(unit: EnergyUnit) {
  return unit === 'watts' || unit === 'thousand_hours';
}

export function annualConsumption(value: number, unit: EnergyUnit, usage: ApplianceUsage) {
  if (isFuelUnit(unit)) return undefined;
  switch (unit) {
    case 'year': return value;
    case 'month': return value * 12;
    case 'cycle': return value * usage.cyclesPerWeek * 52;
    case 'hundred_cycles': return value * usage.cyclesPerWeek * 52 / 100;
    case 'watts':
    case 'thousand_hours': return value * usage.minutesPerDay * 365 / 60_000;
  }
}
