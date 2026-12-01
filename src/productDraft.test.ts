import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  analyseProduct, canonicalNumber, compareDraft, comparisonDestination, confirmProductField, decodeDraft, emptyDraft,
  emptyProduct, encodeDraft, hasMeaningfulDraft, mergeLabel, openEditor, productName,
  removeProduct, saveEditor, setProductField,
  parseLocalNumber, type Product,
} from './productDraft.ts';

const flatDraft = () => ({ ...emptyDraft(), electricity: { mode: 'flat' as const, rate: 8 } });

function product(energy: string, price?: string): Product {
  const item = setProductField(emptyProduct(), 'energy', energy);
  return price === undefined ? item : setProductField(item, 'price', price);
}

test('local numeric conventions and ambiguous grouping', () => {
  assert.deepEqual(parseLocalNumber('17,990'), { kind: 'ambiguous', options: [17990, 17.99] });
  assert.deepEqual(parseLocalNumber('17.991'), { kind: 'ambiguous', options: [17991, 17.991] });
  for (const text of ['17 990,50', '17\u202f990,50', '17\u00a0990', '17,990.50', '17.990,50']) {
    assert.deepEqual(parseLocalNumber(text), { kind: 'number', value: text.endsWith('50') ? 17990.5 : 17990 });
  }
  for (const text of ['17 99', '1,23,456', '365 W', 'Rs 17990', '1e3', '-1', '17,990.5.0']) {
    assert.equal(parseLocalNumber(text).kind, 'invalid');
  }
  for (const value of [17990, 17.99, 17.991, 8, 0.005]) {
    assert.deepEqual(parseLocalNumber(canonicalNumber(value)), { kind: 'number', value });
  }
});

test('one energy value gives monthly and annual estimates with no purchase price', () => {
  const item = product('15');
  item.energyUnit = 'month';
  assert.equal(productName(item, 0), 'Product 1');
  assert.deepEqual(analyseProduct(item, flatDraft()), {
    annualKwh: 180, annual: 1440, monthly: 120, operating: 14400,
    price: undefined, capacity: undefined, combined: undefined,
  });
  assert.equal(analyseProduct(setProductField(item, 'price', '20000'), flatDraft()).combined, 34400);
  const priceOnly = setProductField(emptyProduct(), 'price', '18000');
  assert.equal(analyseProduct(priceOnly, emptyDraft()).price, 18000);
  assert.equal(analyseProduct(priceOnly, emptyDraft()).monthly, undefined);
});

test('operating-only comparisons and conditional recommendations', () => {
  const draft = { ...flatDraft(), products: [product('365', '17990'), product('185', '21990')] };
  const long = compareDraft(draft)!;
  assert.equal(long.upfront, 0);
  assert.equal(long.comparison?.winner, 1);
  assert.equal(long.comparison?.efficient, 1);
  assert.equal(long.comparison?.savings, 10400);
  const short = compareDraft({ ...draft, years: 2 })!;
  assert.equal(short.comparison?.winner, 0);
  assert.equal(short.comparison?.efficient, 1);
  const operating = compareDraft({ ...draft, products: [draft.products[0], product('185')] })!;
  assert.equal(operating.pricesKnown, false);
  assert.deepEqual(operating.comparison?.products.map(({ total }) => total), [29200, 14800]);
  assert.equal(operating.comparison?.payback, null);
  assert.equal(compareDraft({ ...draft, products: [draft.products[0], emptyProduct()] })?.comparison, undefined);
});

test('persist and resume an unfinished replacement without losing confirmed products', () => {
  const original = { ...flatDraft(), products: [product('365'), product('185')] };
  const replacing = openEditor(original, 1, true);
  assert.equal(hasMeaningfulDraft(replacing), true);
  const editing = { ...replacing, editor: { ...replacing.editor!, product: product('200') } };
  const restored = decodeDraft(encodeDraft(editing));
  assert.deepEqual(restored, editing);
  assert.deepEqual(restored.products, original.products);
  const saved = saveEditor(restored, restored.editor!.product);
  assert.equal(saved.editor, null);
  assert.deepEqual(saved.products, [original.products[0], product('200')]);
  assert.deepEqual(removeProduct(saved, 1).products, [original.products[0]]);
  assert.equal(hasMeaningfulDraft(emptyDraft()), false);
  assert.deepEqual(decodeDraft('{'), emptyDraft());
  assert.deepEqual(decodeDraft(JSON.stringify({ version: 3, draft: original })), emptyDraft());
});

test('multiple labels preserve confirmed fields and unconfirmed extraction cannot affect estimates', () => {
  const draft = mergeLabel(product('365'), 'energy-label', { energy: { text: '200', unit: 'month' }, capacity: '300' });
  assert.equal(draft.fields.energy?.text, '365');
  assert.equal(draft.energyUnit, 'year');
  const extracted = mergeLabel(emptyProduct(), 'monthly-label', { energy: { text: '15', unit: 'month' } });
  assert.equal(analyseProduct(extracted, emptyDraft()).annualKwh, undefined);
  assert.equal(analyseProduct(confirmProductField(extracted, 'energy'), emptyDraft()).annualKwh, 180);
  assert.equal(draft.fields.capacity?.status, 'unconfirmed');
  assert.equal(analyseProduct(draft, emptyDraft()).capacity, undefined);
  const confirmed = confirmProductField(draft, 'capacity');
  const withPrice = mergeLabel(confirmed, 'price-label', { capacity: '320', price: '18000' });
  assert.deepEqual(withPrice.fields.capacity, confirmed.fields.capacity);
  assert.equal(analyseProduct(withPrice, emptyDraft()).price, undefined);
  assert.deepEqual(withPrice.fields.price?.source, { kind: 'document', labelId: 'price-label' });
  assert.equal(analyseProduct(confirmProductField(withPrice, 'price'), flatDraft()).combined, 47200);
});

test('capacity comparison uses the confirmed total or both confirmed compartments', () => {
  const first = setProductField(product('365', '17990'), 'refrigerator_capacity', '200');
  const second = setProductField(product('185', '21990'), 'refrigerator_capacity', '290');
  const draft = flatDraft();
  assert.equal(analyseProduct(first, draft).capacity, undefined);
  const uncertain = mergeLabel(first, 'freezer-label', { freezer_capacity: '40' });
  assert.equal(analyseProduct(uncertain, draft).capacity, undefined);
  const small = confirmProductField(uncertain, 'freezer_capacity');
  const large = setProductField(second, 'freezer_capacity', '50');
  const compared = compareDraft({ ...draft, products: [small, large] })!;
  assert.deepEqual(compared.products.map(({ capacity }) => capacity), [240, 340]);
  assert.equal(compared.capacityMismatch, true);
  assert.equal(compared.comparison?.savings, 10400);
  const withTotal = setProductField(small, 'capacity', '300');
  assert.equal(analyseProduct(withTotal, draft).capacity, 300);
  assert.equal(compareDraft({ ...draft, products: [withTotal, large] })?.capacityMismatch, false);
});

test('Compare opens an empty state, an estimate, or results and resumes saved label review', () => {
  const first = setProductField(product('365', '17990'), 'capacity', '300');
  const second = setProductField(product('185', '21990'), 'capacity', '300');
  const empty = emptyDraft();
  const single = { ...empty, products: [first] };
  const pair = { ...empty, products: [first, second] };
  assert.equal(comparisonDestination(empty), 'empty');
  assert.equal(comparisonDestination(openEditor(empty, 0)), 'empty');
  assert.equal(comparisonDestination(single), 'analysis');
  assert.equal(comparisonDestination(pair), 'results');

  const editor = openEditor(pair, 1, true).editor!;
  editor.product.fields.energy = {
    text: '', source: { kind: 'document', labelId: 'uncertain' }, status: 'unconfirmed',
    options: [{ text: '185', unit: 'year' }, { text: '205', unit: 'year' }],
  };
  const restored = decodeDraft(encodeDraft({ ...pair, editor }));
  assert.equal(comparisonDestination(restored), 'edit');
  assert.deepEqual(restored.products, [first, second]);
});
