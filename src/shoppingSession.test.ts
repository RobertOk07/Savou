import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeShoppingSession, emptyShoppingSession, encodeShoppingSession, saveResult } from './shoppingSession.ts';
import { emptyDraft, encodeDraft, type Product } from './productDraft.ts';

const washer: Product = { category: 'washer', energyUnit: 'hundred_cycles', fields: {} };
const scooter: Product = { category: 'scooter', energyUnit: 'litres_per_100km', fields: {} };

test('legacy vehicle records stay recoverable and appliance edits migrate to the remaining slot', () => {
  const legacy = { ...emptyDraft(), products: [scooter, washer], editor: { index: 1 as const, replace: false, product: washer } };
  const session = decodeShoppingSession(null, encodeDraft(legacy));
  assert.deepEqual(session.compare.products, [washer]);
  assert.equal(session.compare.editor?.index, 0);
  assert.deepEqual(session.saved[0].draft.products, [scooter, washer]);
  assert.deepEqual(decodeShoppingSession(encodeShoppingSession(session), null), session);
});

test('separate saved results are retained without duplicating identical entries', () => {
  const saved = { ...emptyDraft(), products: [washer] };
  let session = saveResult(emptyShoppingSession(), 'estimate', saved);
  session = saveResult(session, 'estimate', saved);
  session = saveResult(session, 'compare', saved);
  assert.deepEqual(session.saved.map((item) => item.mode), ['compare', 'estimate']);
  assert.equal(session.estimate.products.length, 0);
});
