import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { compareRefrigerators, parseDecimal, type Refrigerator } from './refrigerator.ts';

const a = { name: 'A', price: 17990, annualKwh: 365, capacity: 300 };
const b = { name: 'B', price: 21990, annualKwh: 185, capacity: 300 };
const assumptions = { years: 10, rate: 8 };
const compare = (first: Refrigerator, second: Refrigerator, years = 10, rate = 8) =>
  compareRefrigerators([first, second], { years, rate });

test('reference comparison and annual costs', () => {
  const result = compare(a, b);
  assert.deepEqual(result.products.map((item) => item.total), [47190, 36790]);
  assert.deepEqual(result.products.map((item) => item.annualCost), [2920, 1480]);
  assert.equal(result.savings, 10400);
  assert.equal(result.electricitySavings, 1800);
  assert.equal(result.payback?.toFixed(2), '2.78');
  assert.equal(result.upfront, 0);
  assert.equal(result.winner, 1);
});

test('short ownership favors the cheaper upfront product', () => {
  const result = compare(a, b, 2);
  assert.equal(result.winner, 0);
  assert.equal(result.efficient, 1);
  assert.equal(result.savings, 1120);
  assert.ok(result.payback! > 2);
});

test('ties, no operating savings, capacity mismatch and no premium', () => {
  assert.equal(compare(a, a).winner, null);
  assert.equal(compare(a, b, 10, 0).payback, null);
  assert.equal(compare(a, { ...b, capacity: 240 }).capacityMismatch, true);
  assert.equal(compare(a, { ...b, price: 17000 }).payback, null);
  assert.equal(compare(a, b, 4000 / 1440).winner, null);
});

test('invalid inputs are rejected and decimal entry is unambiguous', () => {
  for (const invalid of [
    { ...a, name: ' ' }, { ...a, price: -1 }, { ...a, annualKwh: NaN },
    { ...a, capacity: 0 }, { ...a, annualKwh: Number.MAX_VALUE },
  ]) {
    assert.throws(() => compareRefrigerators([invalid, b], assumptions), RangeError);
  }
  assert.throws(() => compare(a, b, 0), RangeError);
  assert.throws(() => compare(a, b, 10, -1), RangeError);
  assert.throws(() => compare(a, b, Infinity), RangeError);
  assert.equal(parseDecimal(' 8,5 '), 8.5);
  for (const value of ['', '-1', '12foo', '1e3', '0xff']) assert.ok(Number.isNaN(parseDecimal(value)));
});
