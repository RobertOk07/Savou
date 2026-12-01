import { annualConsumption, effectiveUsage, isCategory, isEnergyUnit, type ApplianceCategory, type UsageSettings, type EnergyUnit } from './consumption.ts';
import { isCatalogueProduct, type CatalogueProduct } from './catalogue.ts';
import { annualApplianceCost, defaultElectricity, isElectricityAssumptions, type ElectricityAssumptions } from './electricity.ts';
import { annualLitres, fuelAssumptions, isFuelCategory, isFuelUnit, validFuelValue, type FuelSettings } from './fuel.ts';
import { compareOperatingCosts, compareRefrigerators } from './refrigerator.ts';

export const fieldKeys = ['energy', 'price', 'name', 'brand', 'model', 'capacity', 'rating', 'refrigerator_capacity', 'freezer_capacity', 'water', 'hdr_energy', 'energy_profile'] as const;
export const optionalMeasurements = ['capacity', 'refrigerator_capacity', 'freezer_capacity', 'water', 'hdr_energy'] as const;
export const isOptionalMeasurement = (key: string) => optionalMeasurements.some((value) => value === key);
export const validMeasurement = (value: number) => Number.isFinite(value) && value > 0;
export type FieldKey = typeof fieldKeys[number];
export type FieldSource = { kind: 'manual' } | { kind: 'catalogue' } | { kind: 'document'; labelId: string; confidence?: number | null; lineIds?: string[] };
export type ProductField = { text: string; source: FieldSource; status: 'confirmed' | 'unconfirmed'; corrected?: boolean; unitUncertain?: boolean; options?: { text: string; unit?: EnergyUnit }[] };
export type Product = {
  fields: Partial<Record<FieldKey, ProductField>>;
  energyUnit: EnergyUnit;
  category?: ApplianceCategory;
  useHdr?: boolean;
  catalogue?: CatalogueProduct;
};
export type Editor = { index: 0 | 1; product: Product; replace: boolean };
export type Draft = {
  products: Product[];
  editor: Editor | null;
  years: number;
  usage?: UsageSettings;
  fuel?: FuelSettings;
  electricity: ElectricityAssumptions;
};
export type NumericValue = { kind: 'empty' | 'invalid' } | { kind: 'number'; value: number } |
  { kind: 'ambiguous'; options: [number, number] };

export const emptyProduct = (): Product => ({ fields: {}, energyUnit: 'year' });
export const emptyDraft = (): Draft => ({ products: [], editor: null, years: 10, electricity: defaultElectricity });
export const textOf = (product: Product, key: FieldKey) => product.fields[key]?.text ?? '';

export function parseLocalNumber(input: string): NumericValue {
  const text = input.trim().replace(/[\u00a0\u202f]/g, ' ');
  if (!text) return { kind: 'empty' };
  if (!/^\d[\d., ]*$/.test(text)) return { kind: 'invalid' };

  const number = (normalized: string): NumericValue => {
    const value = Number(normalized);
    return Number.isFinite(value) && value <= Number.MAX_SAFE_INTEGER
      ? { kind: 'number', value } : { kind: 'invalid' };
  };
  const integer = (part: string, separator: string) => {
    if (/^\d+$/.test(part)) return part;
    const groups = part.split(separator);
    return groups.length > 1 && /^[1-9]\d{0,2}$/.test(groups[0])
      && groups.slice(1).every((group) => /^\d{3}$/.test(group))
      ? groups.join('') : null;
  };

  const lastDot = text.lastIndexOf('.');
  const lastComma = text.lastIndexOf(',');
  const last = Math.max(lastDot, lastComma);
  if (last < 0) {
    const digits = integer(text, ' ');
    return digits === null ? { kind: 'invalid' } : number(digits);
  }
  const separator = text[last];
  const prefix = text.slice(0, last);
  const fraction = text.slice(last + 1);
  if (!/^\d{1,4}$/.test(fraction)) return { kind: 'invalid' };

  if (prefix.includes(separator)) {
    const digits = integer(text, separator);
    return digits === null ? { kind: 'invalid' } : number(digits);
  }
  const grouping = lastDot >= 0 && lastComma >= 0 ? (separator === '.' ? ',' : '.') : ' ';
  const digits = integer(prefix, grouping);
  if (digits === null) return { kind: 'invalid' };
  if (/^[1-9]\d{0,2}$/.test(prefix) && fraction.length === 3) {
    return { kind: 'ambiguous', options: [Number(prefix + fraction), Number(prefix + '.' + fraction)] };
  }
  return number(digits + '.' + fraction);
}

// A spaced integer and decimal comma keep confirmed decimal values unambiguous.
export function canonicalNumber(value: number): string {
  const [whole, fraction] = String(value).split('.');
  return fraction === undefined ? whole : whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ',' + (fraction.length === 3 ? fraction + '0' : fraction);
}

export function confirmedNumber(product: Product, key: FieldKey): number | undefined {
  if (product.fields[key]?.status !== 'confirmed') return undefined;
  const result = parseLocalNumber(textOf(product, key));
  return result.kind === 'number' && (!isOptionalMeasurement(key) || validMeasurement(result.value)) ? result.value : undefined;
}

export function setProductField(product: Product, key: FieldKey, text: string): Product {
  const previous = product.fields[key];
  const detach = product.catalogue && (key === 'brand' || key === 'model') && text.trim() !== previous?.text;
  const fields = { ...product.fields };
  if (detach) {
    for (const field of fieldKeys) if (fields[field]?.source.kind === 'catalogue') delete fields[field];
  }
  const source = !previous || previous.source.kind === 'catalogue' ? { kind: 'manual' as const } : previous.source;
  const unitUncertain = previous?.unitUncertain;
  fields[key] = { text, source, status: unitUncertain ? 'unconfirmed' : 'confirmed',
    corrected: source.kind === 'document', ...(unitUncertain ? { unitUncertain } : {}) };
  return { ...product, ...(detach ? { catalogue: undefined } : {}), fields };
}

export function confirmProductField(product: Product, key: FieldKey, text = textOf(product, key)): Product {
  const previous = product.fields[key];
  return {
    ...product,
    fields: { ...product.fields, [key]: { text, source: previous?.source ?? { kind: 'manual' }, status: 'confirmed' } },
  };
}

// Keep alternative extracted values unconfirmed and never overwrite confirmed input.
type LabelValues = Partial<Record<Exclude<FieldKey, 'energy'>, string>> & {
  energy?: { text: string; unit: Product['energyUnit'] };
};

export function mergeLabel(product: Product, labelId: string, values: LabelValues): Product {
  const fields = { ...product.fields };
  let energyUnit = product.energyUnit;
  for (const key of fieldKeys) {
    const text = (key === 'energy' ? values.energy?.text : values[key])?.trim();
    if (text && !(fields[key]?.status === 'confirmed' && fields[key]?.text.trim())) {
      fields[key] = { text, source: { kind: 'document', labelId }, status: 'unconfirmed' };
      if (key === 'energy' && values.energy) energyUnit = values.energy.unit;
    }
  }
  return { ...product, fields, energyUnit };
}

export function isRecognisedIdentity(key: 'brand' | 'model', value: string): boolean {
  const text = value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (!text || /\b(?:identif(?:ier|iant|icador|ication)|model|modele|energy|energie|energi[ae]|label|etiquette|manufacturer|fabricant|reference|kwh|annum|unknown|undefined|product|produit|scan|qr|barcode|eprel|regulation|directive|consumption|consommation|noise|bruit|capacity|supplier|trademark|serial|number)\b/.test(text)) return false;
  if (key === 'model') return /[a-z]/.test(text) && /\d/.test(text) && /^[a-z0-9][a-z0-9 ./_()-]*$/.test(text);
  return /[a-z]/.test(text) && !/^\W*(?:class|classe|brand|marque|logo|name|nom|eu|ue)\W*$/.test(text);
}

export function confirmedIdentity(product: Product, key: 'name' | 'brand' | 'model'): string {
  const field = product.fields[key];
  if (field?.status !== 'confirmed') return '';
  if (field.source.kind === 'document' && !field.corrected &&
    (key === 'name' || !isRecognisedIdentity(key, field.text))) return '';
  return field.text.trim();
}

export function productName(product: Product, index: number, fallback = `Product ${index + 1}`, categoryName?: string, specification?: string, brandCategory?: string) {
  const name = confirmedIdentity(product, 'name');
  const brand = confirmedIdentity(product, 'brand');
  const model = confirmedIdentity(product, 'model');
  const commercialName = product.catalogue?.model;
  if (name) return name;
  if (brand && model && commercialName && isFuelCategory(product.category)) return `${brand} ${commercialName}`;
  if (brand && model) return model.toLowerCase().startsWith(brand.toLowerCase() + ' ') ? model : `${brand} ${model}`;
  if (brand && categoryName) return brandCategory ?? `${brand} ${categoryName}`;
  if (categoryName) return categoryName;
  if (model) return model;
  return specification || fallback;
}

export function displayEnergyProfile(product: Product) {
  if (product.category !== 'television' || product.energyUnit !== 'thousand_hours') return undefined;
  if (product.useHdr && confirmedNumber(product, 'hdr_energy') !== undefined) return 'hdr';
  const profile = product.fields.energy_profile;
  return profile?.status === 'confirmed' && (profile.text === 'sdr' || profile.text === 'hdr') ? profile.text : undefined;
}

export function analyseProduct(product: Product, draft: Pick<Draft, 'years' | 'electricity' | 'usage' | 'fuel'>) {
  const energy = (product.useHdr && product.category === 'television' && product.energyUnit === 'thousand_hours'
    ? confirmedNumber(product, 'hdr_energy') : undefined) ?? confirmedNumber(product, 'energy');
  const usage = effectiveUsage(product.category, draft.usage);
  const annualKwh = energy !== undefined && energy > 0 ? annualConsumption(energy, product.energyUnit, usage) : undefined;
  const fuel = fuelAssumptions(draft.fuel);
  const litres = energy !== undefined && energy > 0 && isFuelUnit(product.energyUnit) && isFuelCategory(product.category)
    ? annualLitres(energy, product.energyUnit, fuel.annualKm) : undefined;
  const water = confirmedNumber(product, 'water');
  const annualWater = product.category === 'washer' && water !== undefined && water > 0
    ? water * usage.cyclesPerWeek * 52 : undefined;
  const price = confirmedNumber(product, 'price');
  const refrigerator = confirmedNumber(product, 'refrigerator_capacity');
  const freezer = confirmedNumber(product, 'freezer_capacity');
  const compartmentTotal = refrigerator !== undefined && freezer !== undefined
    ? refrigerator + freezer : undefined;
  const capacity = confirmedNumber(product, 'capacity') ?? compartmentTotal;
  const annual = litres !== undefined ? litres * fuel.pricePerLitre
    : annualKwh === undefined || isFuelCategory(product.category) ? undefined : annualApplianceCost(annualKwh, draft.electricity);
  const operating = annual === undefined ? undefined : annual * draft.years;
  return {
    annualKwh, ...(litres === undefined ? {} : { annualLitres: litres }), ...(annualWater === undefined ? {} : { annualWater }), price, capacity, annual, operating,
    monthly: annual === undefined ? undefined : annual / 12,
    combined: price === undefined || operating === undefined ? undefined : price + operating,
  };
}

export function compareDraft(draft: Draft) {
  if (draft.products.length !== 2) return undefined;
  const [first, second] = draft.products.map((product, index) => ({
    ...analyseProduct(product, draft), name: productName(product, index),
  }));
  const pricesKnown = first.price !== undefined && second.price !== undefined;
  const upfront = !pricesKnown || first.price === second.price ? null : first.price! < second.price! ? 0 : 1;
  const capacityMismatch = first.capacity !== undefined && second.capacity !== undefined
    && Math.abs(first.capacity - second.capacity) / Math.max(first.capacity, second.capacity) >= 0.2;
  const firstCategory = draft.products[0].category ?? 'refrigerator';
  const secondCategory = draft.products[1].category ?? 'refrigerator';
  const typeMismatch = firstCategory !== secondCategory || firstCategory === 'appliance';
  const [firstMode, secondMode] = draft.products.map(displayEnergyProfile);
  const viewingModeMismatch = firstCategory === 'television' && secondCategory === 'television'
    && draft.products.some((product) => product.energyUnit === 'thousand_hours')
    && (!firstMode || !secondMode || firstMode !== secondMode);
  const capabilityMismatch = firstCategory === 'washer' && secondCategory === 'washer' && capacityMismatch;
  const fuelComparison = isFuelCategory(firstCategory) && isFuelCategory(secondCategory);
  const blocked = typeMismatch || capabilityMismatch || viewingModeMismatch;
  const fuelProduct = (item: typeof first) => ({
    name: item.name, price: pricesKnown ? item.price! : 0, annualCost: item.annual!,
    annualUse: item.annualLitres!, total: (pricesKnown ? item.price! : 0) + item.operating!,
  });
  const comparison = blocked ? undefined
    : fuelComparison
      ? first.annualLitres === undefined || second.annualLitres === undefined ? undefined
        : compareOperatingCosts([fuelProduct(first), fuelProduct(second)], draft.years)
      : first.annualKwh === undefined || second.annualKwh === undefined ? undefined : (() => {
        const result = compareRefrigerators([
          { name: first.name, annualKwh: first.annualKwh, price: pricesKnown ? first.price! : 0, capacity: first.capacity },
          { name: second.name, annualKwh: second.annualKwh, price: pricesKnown ? second.price! : 0, capacity: second.capacity },
        ], draft);
        const [a, b] = result.products;
        return { ...result, resourceSavings: result.electricitySavings,
          products: [{ ...a, annualUse: a.annualKwh }, { ...b, annualUse: b.annualKwh }] as const };
      })();
  return { products: [first, second] as const, comparison, pricesKnown, upfront, capacityMismatch, typeMismatch, capabilityMismatch, viewingModeMismatch, fuelComparison };
}

export function openEditor(draft: Draft, index: 0 | 1, replace = false): Draft {
  return { ...draft, editor: { index, product: (replace ? undefined : draft.products[index]) ?? emptyProduct(), replace } };
}

export function saveEditor(draft: Draft, product: Product): Draft {
  if (!draft.editor) return draft;
  const products = [...draft.products];
  products[draft.editor.index] = product;
  return { ...draft, products, editor: null };
}

export function removeProduct(draft: Draft, index: number): Draft {
  return { ...draft, products: draft.products.filter((_, position) => position !== index), editor: null };
}

export function comparisonDestination(draft: Draft): 'empty' | 'edit' | 'analysis' | 'results' {
  const pending = draft.editor?.product;
  if (pending && fieldKeys.some((key) => textOf(pending, key).trim() || pending.fields[key]?.options?.length)) return 'edit';
  if (draft.products.length === 2) return 'results';
  return draft.products.length === 1 ? 'analysis' : 'empty';
}

export function hasMeaningfulDraft(draft: Draft): boolean {
  const pending = draft.editor?.product;
  return draft.products.length > 0 || Boolean(pending && fieldKeys.some((key) => textOf(pending, key).trim()));
}

function validUsageValue(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
}

export function decodeDraft(raw: string | null): Draft {
  if (!raw) return emptyDraft();
  try {
    const { version, draft } = JSON.parse(raw);
    const cleanProduct = (product: Product): Product | undefined => {
      if (!product || !isEnergyUnit(product.energyUnit) || !product.fields || typeof product.fields !== 'object') return undefined;
      const fields: Product['fields'] = {};
      for (const key of fieldKeys) {
        const field = product.fields[key];
        if (!field || typeof field.text !== 'string' || !['confirmed', 'unconfirmed'].includes(field.status)) continue;
        if (field.source?.kind !== 'manual' && field.source?.kind !== 'catalogue'
          && !(field.source?.kind === 'document' && typeof field.source.labelId === 'string')) continue;
        const parsed = parseLocalNumber(field.text);
        if (isOptionalMeasurement(key) && field.status === 'confirmed' && (parsed.kind !== 'number' || !validMeasurement(parsed.value))) continue;
        const options = Array.isArray(field.options) ? field.options.filter((option) =>
          option && typeof option.text === 'string' && (option.unit === undefined || isEnergyUnit(option.unit))) : undefined;
        const { options: _options, ...reading } = field;
        fields[key] = options ? { ...reading, options } : reading;
      }
      return { energyUnit: product.energyUnit, fields,
        ...(isCategory(product.category) ? { category: product.category } : {}),
        ...(isCatalogueProduct(product.catalogue) ? { catalogue: product.catalogue } : {}),
        ...(product.useHdr === true ? { useHdr: true } : {}) };
    };
    if ((version === 1 || version === 2) && Array.isArray(draft?.products) && draft.products.length <= 2
      && Number.isFinite(draft.years) && draft.years > 0) {
      const products = draft.products.map(cleanProduct).filter((product: Product | undefined): product is Product => Boolean(product));
      const pending = draft.editor;
      const cleanEdit = pending && cleanProduct(pending.product);
      const editor = cleanEdit && products.length === draft.products.length && [0, 1].includes(pending.index)
        && pending.index <= products.length && typeof pending.replace === 'boolean'
        ? { index: pending.index, replace: pending.replace, product: cleanEdit } : null;
      const { years } = draft;
      if (version === 2 && isElectricityAssumptions(draft.electricity)) {
        const saved: UsageSettings = draft.usage ?? {};
        const minutesByCategory: UsageSettings['minutesByCategory'] = {};
        for (const [category, minutes] of Object.entries(saved.minutesByCategory ?? {})) {
          if (isCategory(category) && validUsageValue(minutes, 1440)) minutesByCategory[category] = minutes;
        }
        const usage: UsageSettings = {
          ...(validUsageValue(saved.cyclesPerWeek, 70) ? { cyclesPerWeek: saved.cyclesPerWeek } : {}),
          ...(validUsageValue(saved.minutesPerDay, 1440) ? { minutesPerDay: saved.minutesPerDay } : {}),
          ...(Object.keys(minutesByCategory).length ? { minutesByCategory } : {}),
        };
        const fuel: FuelSettings = {};
        if (validFuelValue(draft.fuel?.annualKm, 200_000)) fuel.annualKm = draft.fuel.annualKm;
        if (validFuelValue(draft.fuel?.pricePerLitre, 1000)) fuel.pricePerLitre = draft.fuel.pricePerLitre;
        return { products, editor, years, electricity: draft.electricity,
          ...(Object.keys(usage).length ? { usage } : {}), ...(Object.keys(fuel).length ? { fuel } : {}) };
      }
      if (version === 1 && Number.isFinite(draft.rate) && draft.rate >= 0 && ['illustrative', 'user'].includes(draft.rateSource)) {
        const electricity = draft.rateSource === 'user' ? { mode: 'flat' as const, rate: draft.rate } : defaultElectricity;
        return { products, editor, years, electricity };
      }
    }
  } catch {
    // Invalid persisted data opens an empty comparison.
  }
  return emptyDraft();
}

export const encodeDraft = (draft: Draft) => JSON.stringify({ version: 2, draft });
