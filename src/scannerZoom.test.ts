import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pinchMagnification, scannerZoom, ultraWideLens, wideLens } from './scannerZoom.ts';

test('physical ultra-wide zoom covers the 0.5× to 1× range and respects lens limits', () => {
  assert.equal(scannerZoom(ultraWideLens, 0.5, 2), 0);
  assert.equal(scannerZoom(ultraWideLens, 0.75, 2), 0.5);
  assert.equal(scannerZoom(ultraWideLens, 0.9, 2), 0.8);
  assert.equal(scannerZoom(ultraWideLens, 1, 2), 1);
  assert.equal(scannerZoom(ultraWideLens, 1, 1.5), 0.5);
  assert.equal(scannerZoom(wideLens, 1, 2), 0);
});

test('pinching respects available lenses and the scanner zoom ceiling', () => {
  assert.equal(pinchMagnification(1, 0.3, true), 0.5);
  assert.equal(pinchMagnification(1, 0.3, false), 1);
  assert.equal(pinchMagnification(0.5, 1.6, true), 0.8);
  assert.equal(pinchMagnification(1.5, 2, true), 2);
});
