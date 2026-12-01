import assert from 'node:assert/strict';
import test from 'node:test';
import { annualLitres, fuelAssumptions } from './fuel.ts';
import { analyseProduct, compareDraft, decodeDraft, emptyDraft, emptyProduct, encodeDraft, productName, setProductField, type Product } from './productDraft.ts';

test('normalizes both fuel units and calculates fuel costs and payback with shared assumptions', () => {
  const vehicle = (unit: Product['energyUnit'], value: string, price: string) => setProductField(setProductField(
    { ...emptyProduct(), category: 'scooter', energyUnit: unit }, 'energy', value), 'price', price);
  const a = vehicle('litres_per_100km', '4', '100000');
  const b = vehicle('km_per_litre', '50', '110000');
  const draft = { ...emptyDraft(), years: 5, products: [a, b], fuel: { annualKm: 10000, pricePerLitre: 75 } };
  assert.equal(annualLitres(4, 'litres_per_100km', 10000), 400);
  assert.equal(annualLitres(50, 'km_per_litre', 10000), 200);
  const estimate = analyseProduct(b, draft);
  assert.equal(estimate.annualLitres, 200);
  assert.equal(estimate.annualKwh, undefined);
  assert.equal(estimate.annual, 15000);
  assert.equal(estimate.monthly, 1250);
  assert.equal(estimate.operating, 75000);
  assert.equal(estimate.combined, 185000);
  const comparison = compareDraft(draft)?.comparison;
  assert.equal(comparison?.winner, 1);
  assert.equal(comparison?.savings, 65000);
  assert.equal(comparison?.resourceSavings, 1000);
  assert.equal(comparison?.payback, 2 / 3);
  assert.equal(compareDraft({ ...draft, years: 0.5 })?.comparison?.winner, 0);
  assert.equal(compareDraft({ ...draft, products: [a, { ...b, category: 'motorcycle' }] })?.comparison, undefined);
  assert.equal(compareDraft({ ...draft, products: [a, setProductField(b, 'price', '')] })?.comparison?.payback, null);
  assert.deepEqual(decodeDraft(encodeDraft(draft)).fuel, draft.fuel);
  assert.deepEqual(fuelAssumptions(), { annualKm: 8000, pricePerLitre: 77.7 });
});

test('consumer names use verified identity, category, specification and an editable override', () => {
  const doc = (text: string) => ({ text, status: 'confirmed' as const, source: { kind: 'document' as const, labelId: 'label' } });
  const product = (brand: string, model: string): Product => ({ ...emptyProduct(), fields: { brand: doc(brand), model: doc(model) } });
  assert.equal(productName(product('Bosch', 'WAN20171IL'), 0, 'Product 1', 'Washer'), 'Bosch WAN20171IL');
  assert.equal(productName(product('Bosch', 'IDENTIFIER'), 0, 'Product 1', 'Washer'), 'Bosch Washer');
  assert.equal(productName(product('Energy', 'IDENTIFIER'), 0, 'Product 1', 'Washer'), 'Washer');
  assert.equal(productName(product('Energy', 'IDENTIFIER'), 0, 'Product 1', undefined, '1,500 W'), '1,500 W');
  assert.equal(productName(setProductField(product('Bosch', 'WAN20171IL'), 'name', 'Laundry room'), 0), 'Laundry room');
});

test('verified vehicle identity displays the commercial name and retains its technical code', () => {
  const product: Product = {
    ...emptyProduct(), category: 'motorcycle', energyUnit: 'litres_per_100km',
    catalogue: { brand: 'Suzuki', model: 'GSX-8R', variant: 'GSX-800RQ', verification: 'verified',
      category: 'motorcycle', energy_value: 4.2, energy_unit: 'litres_per_100km', source_url: 'https://www.globalsuzuki.com/' },
    fields: {
      brand: { text: 'Suzuki', source: { kind: 'catalogue' }, status: 'confirmed' },
      model: { text: 'GSX-800RQ', source: { kind: 'catalogue' }, status: 'confirmed' },
    },
  };
  assert.equal(productName(product, 0), 'Suzuki GSX-8R');
  assert.equal(product.fields.model?.text, 'GSX-800RQ');
  assert.equal(productName(setProductField(product, 'name', 'My motorcycle'), 0), 'My motorcycle');
});

test('hour-based television comparisons require an explicitly comparable viewing mode', () => {
  const television = setProductField({ ...emptyProduct(), category: 'television', energyUnit: 'thousand_hours' }, 'energy', '105');
  const hdr = setProductField(television, 'energy_profile', 'hdr');
  const sdr = setProductField(television, 'energy_profile', 'sdr');
  const result = (products: Product[]) => compareDraft({ ...emptyDraft(), products });
  assert.equal(result([television, hdr])?.comparison, undefined);
  assert.equal(result([television, television])?.comparison, undefined);
  assert.equal(result([sdr, hdr])?.comparison, undefined);
  assert.ok(result([hdr, hdr])?.comparison);
});
