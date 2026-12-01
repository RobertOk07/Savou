import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyseProduct, confirmedNumber, emptyDraft, emptyProduct, productName, setProductField } from './productDraft.ts';
import { applyCatalogueScan, applyScan, type ScanResult } from './scanResult.ts';

const label = (fields: ScanResult['fields']): ScanResult => ({
  provider: 'oracle_document_understanding', status: 'complete', category: 'refrigerator',
  label_id: 'label', fields,
});
const value = (raw: string, unit: string | null, normalized: string | null = raw) =>
  ({ raw, normalized, unit, confidence: 0.98, source_ids: ['1:0'], needs_review: false });

test('confirmed energy survives conflicting labels and prices require review', () => {
  const first = applyScan(emptyProduct(), label({ energy: value('252', 'year') })).product;
  const next = applyScan(first, label({ energy: value('100', 'month'), price: value('17,990', 'MUR', null) }));
  assert.equal(confirmedNumber(next.product, 'energy'), 252);
  assert.equal(next.product.energyUnit, 'year');
  assert.equal(next.conflict, true);
  assert.equal(confirmedNumber(next.product, 'price'), undefined);
  assert.deepEqual(next.product.fields.price?.source, { kind: 'document', labelId: 'label', confidence: 0.98, lineIds: ['1:0'] });
});

test('energy with an unknown period stays out of estimates', () => {
  const { product } = applyScan(emptyProduct(), label({ energy: value('252', null) }));
  assert.equal(product.fields.energy?.unitUncertain, true);
  assert.equal(confirmedNumber(product, 'energy'), undefined);
});

test('energy without an unambiguous positive normalized value stays out of estimates', () => {
  for (const energy of [
    value('252', 'year', null),
    value('0', 'year'),
    { ...value('252', 'year'), alternatives: [value('110', 'year'), value('252', 'year')] },
  ]) {
    const { product } = applyScan(emptyProduct(), label({ energy }));
    assert.equal(product.fields.energy?.status, 'unconfirmed');
    assert.equal(confirmedNumber(product, 'energy'), undefined);
  }
});

test('generic OCR headings are ignored in new scans and existing product names', () => {
  const old = emptyProduct();
  old.fields.model = { text: 'IDENTIFIER', status: 'confirmed', source: { kind: 'document', labelId: 'legacy' } };
  assert.equal(productName(old, 0), 'Product 1');

  const generic = applyScan(emptyProduct(), label({
    brand: value('ENERGY LABEL', null), model: value('IDENTIFIER', null), energy: value('252', 'year'),
  })).product;
  assert.equal(productName(generic, 0), 'Product 1');
  assert.equal(generic.fields.brand, undefined);
  assert.equal(generic.fields.model, undefined);
  assert.equal(confirmedNumber(generic, 'energy'), 252);

  const corrected = applyScan(old, label({ brand: value('Samsung', null), model: value('RB29FEJNCSS', null) }));
  assert.equal(productName(corrected.product, 0), 'Samsung RB29FEJNCSS');
  assert.equal(corrected.conflict, false);
  assert.equal(productName(setProductField(old, 'name', 'Shop model'), 0), 'Shop model');
});

const catalogueProduct = {
  brand: 'Samsung', model: 'RF59C701EB1', variant: 'RF59C701EB1/EF', annual_kwh: 362,
  refrigerator_l: 390, freezer_l: 259, source_url: 'https://images.samsung.com/example.pdf',
  verification: 'verified' as const,
};

test('verified catalogue fills annual kWh and identity but leaves OCR price subject to review', () => {
  const scan = label({ price: value('69,990', 'MUR', null) });
  const result = applyCatalogueScan(emptyProduct(), scan, catalogueProduct);
  assert.equal(confirmedNumber(result.product, 'energy'), 362);
  assert.equal(result.product.energyUnit, 'year');
  assert.ok(Math.abs(analyseProduct(result.product, emptyDraft()).annual! - 2921.34) < 0.001);
  assert.equal(productName(result.product, 0), 'Samsung RF59C701EB1/EF');
  assert.equal(confirmedNumber(result.product, 'price'), undefined);
  assert.equal(result.product.fields.energy?.source.kind, 'catalogue');
  const edited = setProductField(result.product, 'model', 'OTHER123');
  assert.equal(edited.catalogue, undefined);
  assert.equal(confirmedNumber(edited, 'energy'), undefined);
});

test('never attaches conflicting catalogue identity to confirmed energy or overrides energy-label evidence', () => {
  const previous = applyScan(emptyProduct(), label({ energy: value('252', 'year') })).product;
  const result = applyCatalogueScan(previous, label({}), catalogueProduct);
  assert.equal(result.conflict, true);
  assert.equal(result.product, previous);
  const withLabel = applyCatalogueScan(emptyProduct(), label({ energy: value('252', 'year') }), catalogueProduct);
  assert.equal(confirmedNumber(withLabel.product, 'energy'), 252);
  assert.equal(withLabel.product.catalogue, undefined);
});

test('exact model corroborates an OCR reading without a period and preserves the pending price', () => {
  const scan: ScanResult = {
    ...label({ energy: { ...value('362', null), needs_review: true }, price: value('69990', 'MUR') }),
    catalogue: { match: 'exact', source: 'oracle_autonomous_database', candidates: [catalogueProduct] },
  };
  const result = applyCatalogueScan(emptyProduct(), scan, catalogueProduct);
  assert.equal(confirmedNumber(result.product, 'energy'), 362);
  assert.equal(result.product.fields.price?.text, '69990');
  assert.equal(result.product.fields.price?.status, 'unconfirmed');
  const conflict = applyCatalogueScan(emptyProduct(), {
    ...scan, fields: { energy: { ...value('365', null), needs_review: true } },
  }, catalogueProduct);
  assert.equal(confirmedNumber(conflict.product, 'energy'), undefined);
  assert.equal(conflict.product.fields.energy?.text, '365');
});

test('exact catalogue enrichment fills missing specs without replacing a readable label', () => {
  const catalogue = {
    brand: 'Example', model: 'FR12345', category: 'refrigerator' as const,
    annual_kwh: 200, refrigerator_l: 188, freezer_l: 98, rating: 'A++',
    verification: 'verified' as const, source_url: 'https://example.org/label',
  };
  const scan: ScanResult = {
    ...label({ energy: value('252', 'year'), refrigerator_capacity: value('187', 'L') }),
    catalogue: { match: 'exact', source: 'oracle_autonomous_database', candidates: [catalogue] },
  };
  const { product } = applyCatalogueScan(emptyProduct(), scan, catalogue);
  assert.equal(confirmedNumber(product, 'energy'), 252);
  assert.equal(confirmedNumber(product, 'refrigerator_capacity'), 187);
  assert.equal(confirmedNumber(product, 'freezer_capacity'), 98);
  assert.equal(product.fields.model?.text, 'FR12345');
});
