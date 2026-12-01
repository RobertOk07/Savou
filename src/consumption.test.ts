import assert from 'node:assert/strict';
import test from 'node:test';
import { annualConsumption, defaultUsage, effectiveUsage } from './consumption.ts';
import { annualApplianceCost } from './electricity.ts';
import { analyseProduct, compareDraft, decodeDraft, emptyDraft, emptyProduct, encodeDraft, setProductField, type Product } from './productDraft.ts';
import { applyCatalogueScan, applyScan, type ScanResult } from './scanResult.ts';

test('normalizes label figures and operating time into annual kWh', () => {
  assert.equal(annualConsumption(180, 'year', defaultUsage), 180);
  assert.equal(annualConsumption(15, 'month', defaultUsage), 180);
  assert.equal(annualConsumption(47, 'hundred_cycles', defaultUsage), 97.76);
  assert.equal(annualConsumption(0.5, 'cycle', defaultUsage), 104);
  assert.equal(annualConsumption(1500, 'watts', defaultUsage), 273.75);
  assert.equal(annualConsumption(50, 'thousand_hours', defaultUsage), 9.125);
});

test('washing frequency updates water and CEB cost and persists in the draft', () => {
  const washer = setProductField(setProductField(
    { ...emptyProduct(), category: 'washer', energyUnit: 'hundred_cycles' }, 'energy', '47'), 'water', '48');
  const draft = { ...emptyDraft(), products: [washer], usage: { ...defaultUsage, cyclesPerWeek: 5 } };
  const estimate = analyseProduct(washer, draft);
  assert.equal(estimate.annualKwh, 122.2);
  assert.equal(estimate.annualWater, 12_480);
  assert.equal(estimate.annual, annualApplianceCost(122.2, draft.electricity));
  assert.deepEqual(decodeDraft(encodeDraft(draft)).usage, draft.usage);
});

test('comparison suppresses winners for different types and materially different washer capacities', () => {
  function washer(capacity: string): Product {
    return setProductField(setProductField(
      { ...emptyProduct(), category: 'washer', energyUnit: 'cycle' }, 'energy', '0.5'), 'capacity', capacity);
  }
  const refrigerator = setProductField(emptyProduct(), 'energy', '200');
  assert.equal(compareDraft({ ...emptyDraft(), products: [washer('8'), refrigerator] })?.typeMismatch, true);
  assert.equal(compareDraft({ ...emptyDraft(), products: [washer('8'), washer('11')] })?.comparison, undefined);
  assert.ok(compareDraft({ ...emptyDraft(), products: [washer('8'), washer('9')] })?.comparison);
});

test('verified washer lookup applies measured energy and water without changing its units', () => {
  const scan: ScanResult = { provider: 'oracle_document_understanding', status: 'complete', category: 'washer', label_id: 'a', fields: {} };
  const result = applyCatalogueScan(emptyProduct(), scan, {
    brand: 'Samsung', model: 'WW80CGC04DAE', category: 'washer', capacity_kg: 8,
    energy_value: .473, energy_unit: 'cycle', water_l_cycle: 48, verification: 'verified',
    source_url: 'https://images.samsung.com/example',
  });
  const estimate = analyseProduct(result.product, emptyDraft());
  assert.equal(result.product.category, 'washer');
  assert.equal(result.product.energyUnit, 'cycle');
  assert.equal(estimate.annualKwh, 98.384);
  assert.equal(estimate.annualWater, 9984);
});

test('zero usage keeps the comparison and has no operating cost', () => {
  const make = (watts: string) => setProductField({ ...emptyProduct(), category: 'kettle', energyUnit: 'watts' }, 'energy', watts);
  const draft = { ...emptyDraft(), products: [make('1500'), make('2200')], usage: { ...defaultUsage, minutesPerDay: 0 } };
  const result = compareDraft(draft)?.comparison;
  assert.equal(result?.products[0].annualCost, 0);
  assert.equal(result?.winner, null);
});

test('TV estimates use SDR by default and recalculate when HDR is selected', () => {
  const label = (raw: string, unit: string | null) => ({
    raw, normalized: raw, unit, confidence: .99, source_ids: ['1'], needs_review: false,
  });
  const product = applyScan(emptyProduct(), {
    provider: 'oracle_document_understanding', status: 'complete', category: 'television', label_id: 'tv',
    fields: { energy: label('105', 'thousand_hours'), hdr_energy: label('160', 'thousand_hours'), energy_profile: label('sdr', null) },
  }).product;
  assert.equal(product.fields.energy?.status, 'confirmed');
  assert.equal(product.energyUnit, 'thousand_hours');
  const hdrProduct = { ...product, useHdr: true };
  const draft = emptyDraft();
  assert.equal(analyseProduct(product, draft).annualKwh, 153.3);
  assert.equal(analyseProduct(hdrProduct, draft).annualKwh, 233.6);
  assert.equal(compareDraft({ ...draft, products: [product, hdrProduct] })?.viewingModeMismatch, true);
});

test('a clear washing label and input rating are ready for an estimate immediately', () => {
  for (const [category, unit, value] of [
    ['washer', 'hundred_cycles', '47'], ['air_fryer', 'watts', '1500'], ['microwave', 'watts', '1300'],
  ] as const) {
    const result = applyScan(emptyProduct(), {
      provider: 'oracle_document_understanding', status: 'complete', category, label_id: category,
      fields: { energy: { raw: value, normalized: value, unit, confidence: .99, source_ids: ['1'], needs_review: false } },
    });
    assert.equal(result.product.fields.energy?.status, 'confirmed');
    assert.equal(result.product.energyUnit, unit);
    assert.ok(analyseProduct(result.product, emptyDraft()).monthly);
  }
});

test('usage defaults are category-specific and unknown products retain the generic assumption', () => {
  assert.equal(effectiveUsage('television').minutesPerDay, 240);
  assert.equal(effectiveUsage('microwave').minutesPerDay, 10);
  assert.equal(effectiveUsage('air_fryer').minutesPerDay, 30);
  assert.equal(effectiveUsage('kettle').minutesPerDay, 10);
  assert.equal(effectiveUsage('toaster').minutesPerDay, 5);
  assert.equal(effectiveUsage('fan').minutesPerDay, 480);
  assert.equal(effectiveUsage('washer').cyclesPerWeek, 4);
  assert.equal(effectiveUsage('appliance').minutesPerDay, 30);
  assert.equal(effectiveUsage(undefined).minutesPerDay, 30);
});

test('edited duration persists per category and preserves existing shared usage settings', () => {
  const saved = decodeDraft(encodeDraft({
    ...emptyDraft(),
    usage: { minutesByCategory: { microwave: 15, fan: 0 }, cyclesPerWeek: 5 },
  }));
  assert.equal(effectiveUsage('microwave', saved.usage).minutesPerDay, 15);
  assert.equal(effectiveUsage('fan', saved.usage).minutesPerDay, 0);
  assert.equal(effectiveUsage('television', saved.usage).minutesPerDay, 240);
  assert.equal(effectiveUsage('washer', saved.usage).cyclesPerWeek, 5);

  const legacy = decodeDraft(encodeDraft({ ...emptyDraft(), usage: { minutesPerDay: 45, cyclesPerWeek: 4 } }));
  assert.equal(effectiveUsage('television', legacy.usage).minutesPerDay, 45);
  assert.equal(effectiveUsage('washer', legacy.usage).cyclesPerWeek, 4);
});
