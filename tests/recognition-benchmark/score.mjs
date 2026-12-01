import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isCatalogueProduct, isVisualCandidate, modelKey } from '../../src/catalogue.ts';
import { isFuelCategory, isFuelUnit } from '../../src/fuel.ts';
import { confirmedIdentity, confirmedNumber, emptyProduct } from '../../src/productDraft.ts';
import { applyCatalogueScan, applyScan } from '../../src/scanResult.ts';

const scope = process.env.SAVOU_BENCHMARK_SCOPE ?? 'appliances';
if (!['appliances', 'vehicles'].includes(scope)) throw new Error('Choose appliances or vehicles for SAVOU_BENCHMARK_SCOPE.');
const cases = JSON.parse(await readFile(new URL('./cases.json', import.meta.url), 'utf8'))
  .filter(({ expected }) => ['motorcycle', 'scooter'].includes(expected.category) === (scope === 'vehicles'));
const run = process.argv[2];
if (!run) throw new Error('Pass the directory containing live responses and timing.txt.');
const timings = new Map((await readFile(join(run, 'timing.txt'), 'utf8')).trim().split('\n').map((line) => {
  const [id, status, bytes, firstByte, elapsed] = line.split(/\s+/);
  return [id, { status: Number(status), bytes: Number(bytes), firstByte: Number(firstByte), elapsed: Number(elapsed) }];
}));

const observations = [];
const numeric = (value) => value !== undefined && value !== null && value !== '' ? Number(value) : undefined;
const matches = (actual, expected) => typeof expected === 'number'
  ? numeric(actual) === expected : typeof actual === 'string' && modelKey(actual) === modelKey(expected);

for (const [id, timing] of timings) {
  const [caseId, variant] = id.split('--');
  const source = cases.find((item) => item.id === caseId);
  if (!source) continue;
  const item = variant ? { ...source, id, split: 'robustness', medium: 'controlled-image-variant' } : source;
  const result = JSON.parse(await readFile(join(run, item.id + '.json'), 'utf8'));
  const verified = result.catalogue?.candidates.filter(isCatalogueProduct) ?? [];
  const exact = result.catalogue?.match === 'exact' && verified.length === 1 ? verified[0] : undefined;
  const product = !result.fields ? emptyProduct() : exact
    ? applyCatalogueScan(emptyProduct(), result, exact).product : applyScan(emptyProduct(), result).product;
  const value = confirmedNumber(product, 'energy');
  const direct = value !== undefined && (!isFuelUnit(product.energyUnit) || isFuelCategory(product.category));
  const route = timing.status !== 200 ? 'http-error' : direct ? exact ? 'direct-enriched' : 'direct-label'
    : result.catalogue?.match === 'confirm' ? 'catalogue-review'
      : result.visual_candidates?.some(isVisualCandidate) ? 'visual-review' : 'review-or-recapture';
  const { expected } = item;
  const correctReading = expected.value === null
    ? !direct : value === expected.value && product.energyUnit === expected.unit;
  const correctCategory = product.category === expected.category;
  const fields = Object.fromEntries(Object.entries(expected.fields).map(([key, target]) => {
    const field = product.fields[key];
    const actual = key === 'brand' || key === 'model' ? confirmedIdentity(product, key)
      : field?.status === 'confirmed' ? field.text : undefined;
    return [key, { expected: target, actual: actual || null, correct: matches(actual, target) }];
  }));
  observations.push({ id: item.id, split: item.split, medium: item.medium, ...timing, oracle: Boolean(result.oracle_request_id),
    ocr: { value: result.fields?.energy?.normalized, unit: result.fields?.energy?.unit, category: result.category },
    interpreted: { value, unit: product.energyUnit, category: product.category }, route,
    correctReading, correctCategory, fields });
}
function summarize(rows) {
  const time = rows.filter((row) => row.status === 200).map((row) => row.elapsed).sort((a,b) => a-b);
  const percentile = (fraction) => time[Math.ceil(time.length * fraction) - 1] ?? null;
  const automatic = rows.filter((row) => row.route.startsWith('direct'));
  const middle = Math.floor(time.length / 2);
  const median = time.length ? time.length % 2 ? time[middle] : (time[middle - 1] + time[middle]) / 2 : null;
  return { attempted: rows.length, liveOcr: rows.filter((row) => row.oracle).length,
    correctReadingAndCategory: rows.filter((row) => row.correctReading && row.correctCategory).length,
    direct: automatic.length, incorrectAutomaticReading: automatic.filter((row) => !row.correctReading).length,
    automaticCategoryMismatch: automatic.filter((row) => !row.correctCategory).length,
    medianSeconds: median, p95Seconds: percentile(.95) };
}
console.log(JSON.stringify({ scope, development: summarize(observations.filter((row) => row.split === 'development')),
  validation: summarize(observations.filter((row) => row.split === 'validation')),
  validationLabels: summarize(observations.filter((row) => row.split === 'validation' && row.medium === 'energy-label')),
  validationSpecifications: summarize(observations.filter((row) => row.split === 'validation' && row.medium === 'manufacturer-specifications')),
  safety: summarize(observations.filter((row) => row.split === 'safety')),
  robustness: summarize(observations.filter((row) => row.split === 'robustness')), observations }, null, 2));
