import assert from 'node:assert/strict';
import test from 'node:test';
import { observeScannerCorrection, type AssistanceEvidence } from './scannerAssistance.ts';

const dark = { status: 'light', details: { candidate: 'light', stage: 'quality', light: 0.22 } };

test('only shows a strong correction after three fresh observations over time', () => {
  const first = observeScannerCorrection(undefined, dark, 0);
  const second = observeScannerCorrection(first.run, dark, 450);
  const third = observeScannerCorrection(second.run, dark, 900);
  assert.equal(first.hint, undefined);
  assert.equal(second.hint, undefined);
  assert.equal(third.hint, 'light');
  assert.equal(observeScannerCorrection(third.run, dark, 1800).hint, undefined);
  assert.equal(observeScannerCorrection(third.run, { status: 'position' }, 1000).run, undefined);
});

test('uncertain, stale and merely possible quality problems stay neutral', () => {
  const neutral: AssistanceEvidence[] = [
    { status: 'ready' },
    { status: 'position', details: { candidate: 'position', stage: 'evidence' } },
    { status: 'steady', details: { candidate: 'steady', stage: 'tracking', motion: 0.14 } },
    { status: 'steady', details: { candidate: 'steady', stage: 'quality', motion: 0.25 } },
    { status: 'closer', details: { candidate: 'position', stage: 'quality', fill: 0.11 } },
    { status: 'closer', details: { candidate: 'closer', stage: 'quality', fill: 0.23 } },
    { status: 'light', details: { candidate: 'light', stage: 'quality', light: 0.29 } },
  ];
  for (const event of neutral) assert.equal(observeScannerCorrection(undefined, event, 0).run, undefined);
});

test('framing corrections require a corresponding physical preview edge', () => {
  const details = { candidate: 'up', stage: 'quality' };
  const inside = { x: 0.3, y: 0.4, width: 0.2, height: 0.4 };
  assert.equal(observeScannerCorrection(undefined, { status: 'up', details, box: inside }, 0).run, undefined);
  assert.equal(observeScannerCorrection(undefined, {
    status: 'up', details, box: { ...inside, height: 0.6 },
  }, 0).run?.hint, 'up');
});
