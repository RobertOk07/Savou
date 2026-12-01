import { isCategory, isEnergyUnit, type ApplianceCategory, type EnergyUnit } from './consumption.ts';

export type VisualCandidate = { brand: string; model: string; image_url: string; commercial_name?: string; category?: ApplianceCategory; aliases?: string[]; capacity_kg?: number; refrigerator_l?: number; freezer_l?: number; rating?: string };

export function isVisualCandidate(value: unknown): value is VisualCandidate {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<VisualCandidate>;
  return typeof candidate.brand === 'string' && !!candidate.brand.trim()
    && typeof candidate.model === 'string' && modelKey(candidate.model).length >= 5
    && (candidate.commercial_name === undefined || typeof candidate.commercial_name === 'string')
    && (candidate.category === undefined || isCategory(candidate.category))
    && (candidate.aliases === undefined || Array.isArray(candidate.aliases) && candidate.aliases.every((alias) => typeof alias === 'string'))
    && typeof candidate.image_url === 'string' && candidate.image_url.startsWith('https://');
}

export type CatalogueProduct = {
  brand: string;
  model: string;
  variant?: string;
  category?: ApplianceCategory;
  annual_kwh?: number;
  energy_value?: number;
  energy_unit?: EnergyUnit;
  capacity_kg?: number;
  water_l_cycle?: number;
  refrigerator_l?: number;
  freezer_l?: number;
  standard?: string;
  rating?: string;
  source_url: string;
  image_url?: string;
  verification: 'verified';
};

export function modelKey(code: string) {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isCatalogueProduct(value: unknown): value is CatalogueProduct {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Partial<CatalogueProduct>;
  return item.verification === 'verified' && typeof item.brand === 'string' && !!item.brand.trim()
    && typeof item.model === 'string' && /[0-9]/.test(item.model) && modelKey(item.model).length >= 5
    && (item.variant === undefined || typeof item.variant === 'string')
    && (item.category === undefined || isCategory(item.category))
    && ((typeof item.annual_kwh === 'number' && item.annual_kwh > 0 && item.annual_kwh < 5000)
      || (isEnergyUnit(item.energy_unit) && typeof item.energy_value === 'number'
        && Number.isFinite(item.energy_value) && item.energy_value > 0))
    && typeof item.source_url === 'string' && item.source_url.startsWith('https://')
    && (item.image_url === undefined || (typeof item.image_url === 'string' && item.image_url.startsWith('https://')));
}
