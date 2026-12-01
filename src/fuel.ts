export const petrolReference = {
  pricePerLitre: 77.70,
  effectiveDate: '2026-09-29',
  sourceUrl: 'https://stcmu.com/ppm/press-release',
} as const;

export type FuelUnit = 'litres_per_100km' | 'km_per_litre';
export type FuelSettings = { annualKm?: number; pricePerLitre?: number };
export const isFuelUnit = (unit: unknown): unit is FuelUnit => unit === 'litres_per_100km' || unit === 'km_per_litre';
export const isFuelCategory = (category: unknown) => category === 'motorcycle' || category === 'scooter';
export const validFuelValue = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
export const fuelAssumptions = (settings?: FuelSettings) => ({
  annualKm: settings?.annualKm ?? 8000,
  pricePerLitre: settings?.pricePerLitre ?? petrolReference.pricePerLitre,
});

export function annualLitres(value: number, unit: FuelUnit, annualKm: number) {
  return unit === 'km_per_litre' ? annualKm / value : annualKm * value / 100;
}
