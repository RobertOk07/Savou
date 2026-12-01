import { isEnergyUnit, isCategory, type ApplianceCategory } from './consumption.ts';
import { isFuelCategory, isFuelUnit } from './fuel.ts';
import { isCatalogueProduct, modelKey, type CatalogueProduct, type VisualCandidate } from './catalogue.ts';
import { confirmedIdentity, isRecognisedIdentity, isOptionalMeasurement, validMeasurement, parseLocalNumber, type FieldKey, type Product, type ProductField } from './productDraft.ts';

type Candidate = {
  raw: string;
  normalized: string | null;
  unit: string | null;
  confidence: number | null;
  source_ids: string[];
  needs_review: boolean;
};
type DetectedField = Candidate & { alternatives?: Candidate[] };
export type ScanResult = {
  provider: 'oracle_document_understanding';
  status: 'complete' | 'no_supported_fields';
  category: ApplianceCategory | null;
  label_id: string;
  fields: Partial<Record<FieldKey, DetectedField>>;
  visual_candidates?: VisualCandidate[];
  catalogue?: {
    match: 'exact' | 'confirm';
    source: 'oracle_autonomous_database' | 'verified_snapshot';
    candidates: CatalogueProduct[];
  };
};

export function applyScan(product: Product, scan: ScanResult): { product: Product; conflict: boolean; changed: boolean } {
  const fields = { ...product.fields };
  let energyUnit = product.energyUnit;
  let conflict = false;
  const used = ['energy', 'price', 'brand', 'model', 'rating', 'capacity', 'refrigerator_capacity', 'freezer_capacity', 'water', 'hdr_energy', 'energy_profile'] as const;
  const category = isCategory(scan.category) ? scan.category : product.category;
  let changed = category !== product.category;
  if (category && product.category && category !== product.category && product.fields.energy?.status === 'confirmed') {
    return { product, conflict: true, changed: false };
  }
  for (const key of used) {
    const field = scan.fields[key];
    if (!field) continue;
    if (key === 'energy_profile' && (field.needs_review || !['sdr', 'hdr'].includes(field.normalized ?? ''))) continue;
    if (key === 'hdr_energy' && field.unit !== 'thousand_hours') continue;
    const value = field.normalized ?? field.raw;
    if (isOptionalMeasurement(key)) {
      const valid = (value: Candidate) => {
        const reading = parseLocalNumber(value.normalized ?? value.raw);
        return reading.kind === 'number' && validMeasurement(reading.value);
      };
      if (!(field.alternatives?.length ? field.alternatives.some(valid) : valid(field))) continue;
    }
    const identity = key === 'brand' || key === 'model';
    if (identity && !isRecognisedIdentity(key, value) && !field.alternatives?.some((item) =>
      isRecognisedIdentity(key, item.normalized ?? item.raw))) continue;
    const previous = fields[key];
    if (previous?.status === 'confirmed' && (identity ? confirmedIdentity(product, key) : previous.text.trim())) {
      const left = parseLocalNumber(previous.text);
      const right = parseLocalNumber(value);
      const equivalent = left.kind === 'number' && right.kind === 'number' ? left.value === right.value : previous.text === value;
      if (!equivalent || (key === 'energy' && field.unit !== energyUnit) || field.alternatives?.length) conflict = true;
      continue;
    }
    const knownUnit = isEnergyUnit(field.unit);
    if (key === 'energy' && isEnergyUnit(field.unit)) energyUnit = field.unit;
    const options: ProductField['options'] = field.alternatives?.filter((item) => {
      if (identity) return isRecognisedIdentity(key, item.normalized ?? item.raw);
      if (!isOptionalMeasurement(key)) return true;
      const reading = parseLocalNumber(item.normalized ?? item.raw);
      return reading.kind === 'number' && validMeasurement(reading.value);
    }).map((item) => ({
      text: item.normalized ?? item.raw,
      unit: isEnergyUnit(item.unit) ? item.unit : undefined,
    }));
    const energy = key === 'energy' ? parseLocalNumber(field.normalized ?? '') : undefined;
    const needsReview = field.needs_review || Boolean(options?.length) || (identity && (field.confidence ?? 0) < 0.85) || key === 'price' ||
      (energy !== undefined && (!knownUnit || energy.kind !== 'number' || energy.value <= 0));
    fields[key] = {
      text: value,
      status: needsReview ? 'unconfirmed' : 'confirmed',
      source: { kind: 'document', labelId: scan.label_id, confidence: field.confidence, lineIds: field.source_ids },
      ...(options ? { options } : {}),
      ...(key === 'energy' && !knownUnit ? { unitUncertain: true } : {}),
    };
    changed = true;
  }
  return { product: { ...product, fields, energyUnit, ...(category ? { category } : {}) }, conflict, changed };
}

export function applyCatalogueScan(product: Product, scan: ScanResult, entry: CatalogueProduct): ReturnType<typeof applyScan> {
  if (!isCatalogueProduct(entry)) return { product, conflict: false, changed: false };
  const scannedEnergy = scan.fields.energy;
  if (scannedEnergy && !scannedEnergy.needs_review && isEnergyUnit(scannedEnergy.unit)
    && entry.category && isFuelUnit(scannedEnergy.unit) === isFuelCategory(entry.category) && scan.catalogue?.match === 'exact') {
    const priorBrand = confirmedIdentity(product, 'brand');
    const priorModel = confirmedIdentity(product, 'model');
    if ((priorBrand && modelKey(priorBrand) !== modelKey(entry.brand))
      || (priorModel && ![entry.model, entry.variant ?? entry.model].some((name) => modelKey(name) === modelKey(priorModel)))) {
      return { product, conflict: true, changed: false };
    }
    const mapped = applyScan(product, { ...scan, category: entry.category ?? null, fields: { ...scan.fields, brand: undefined, model: undefined } });
    if (mapped.conflict) return mapped;
    const fields = { ...mapped.product.fields };
    const exact: Partial<Record<FieldKey, string | number>> = {
      brand: entry.brand, model: entry.variant ?? entry.model, rating: entry.rating,
      capacity: entry.capacity_kg, water: entry.water_l_cycle,
      refrigerator_capacity: entry.refrigerator_l, freezer_capacity: entry.freezer_l,
    };
    for (const key of Object.keys(exact) as FieldKey[]) {
      if (exact[key] !== undefined && (key === 'brand' || key === 'model' || fields[key]?.status !== 'confirmed')) {
        fields[key] = { text: String(exact[key]), status: 'confirmed', source: { kind: 'catalogue' } };
      }
    }
    return { ...mapped, changed: true, product: { ...mapped.product, catalogue: entry, fields } };
  }
  const entryUnit = entry.energy_unit ?? 'year';
  const entryValue = entry.energy_value ?? entry.annual_kwh;
  if (scannedEnergy) {
    const value = parseLocalNumber(scannedEnergy.normalized ?? '');
    const corroborated = scannedEnergy.needs_review && !scannedEnergy.alternatives?.length
      && value.kind === 'number'
      && entryValue !== undefined && entryValue !== null
      && (((!scannedEnergy.unit || scannedEnergy.unit === entryUnit) && value.value === entryValue)
        || (scannedEnergy.unit === 'month' && entryUnit === 'year' && value.value * 12 === entryValue)
        || (scannedEnergy.unit === 'cycle' && entryUnit === 'hundred_cycles' && Math.abs(value.value * 100 - entryValue) < 1e-8));
    if (!corroborated || scan.catalogue?.match !== 'exact') return applyScan(product, scan);
  }
  const category = entry.category ?? 'refrigerator';
  if (product.category && product.category !== category && product.fields.energy?.status === 'confirmed') {
    return { product, conflict: true, changed: false };
  }
  const previousBrand = confirmedIdentity(product, 'brand');
  const previousModel = confirmedIdentity(product, 'model');
  const previousEnergy = product.fields.energy?.status === 'confirmed'
    ? parseLocalNumber(product.fields.energy.text) : undefined;
  const previousAnnual = previousEnergy?.kind === 'number'
    ? previousEnergy.value * (product.energyUnit === 'month' ? 12 : 1) : undefined;
  if ((previousAnnual !== undefined && (entryUnit === 'year'
    ? Math.abs(previousAnnual - (entryValue ?? 0)) > 0.001
    : product.energyUnit !== entryUnit || previousEnergy?.kind !== 'number' || previousEnergy.value !== entryValue)) ||
    (previousBrand && modelKey(previousBrand) !== modelKey(entry.brand)) ||
    (previousModel && ![entry.model, entry.variant ?? entry.model].some((code) => modelKey(code) === modelKey(previousModel)))) {
    return { product, conflict: true, changed: false };
  }

  const mapped = applyScan(product, { ...scan, fields: { price: scan.fields.price } });
  const fields = { ...mapped.product.fields };
  const energyKnown = fields.energy?.status === 'confirmed';
  const verifiedValues: Partial<Record<FieldKey, string | number>> = {
    energy: entryValue, capacity: entry.capacity_kg, water: entry.water_l_cycle, brand: entry.brand, model: entry.variant ?? entry.model,
    rating: entry.rating, refrigerator_capacity: entry.refrigerator_l, freezer_capacity: entry.freezer_l,
  };
  for (const key of Object.keys(verifiedValues) as FieldKey[]) {
    const value = verifiedValues[key];
    if (value === undefined || fields[key]?.status === 'confirmed') continue;
    fields[key] = { text: String(value), source: { kind: 'catalogue' }, status: 'confirmed' };
  }
  return { changed: true, conflict: mapped.conflict,
    product: { ...mapped.product, fields, energyUnit: energyKnown ? product.energyUnit : entryUnit, category, catalogue: entry } };
}

export function applyPriceScan(product: Product, scan: ScanResult) {
  return applyScan(product, { ...scan, category: null, fields: { price: scan.fields.price } });
}
