// Live OCR is opt-in, paced and restricted to explicitly selected benchmark cases.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';

const [endpoint, output, ...ids] = process.argv.slice(2);
const scope = process.env.SAVOU_BENCHMARK_SCOPE ?? 'appliances';
if (!['appliances', 'vehicles'].includes(scope)) throw new Error('Choose appliances or vehicles for SAVOU_BENCHMARK_SCOPE.');
const cases = JSON.parse(await readFile(new URL('./cases.json', import.meta.url), 'utf8'))
  .filter(({ expected }) => ['motorcycle', 'scooter'].includes(expected.category) === (scope === 'vehicles'));
if (!endpoint?.startsWith('https://') || !output || !ids.length || ids.length > 35
  || new Set(ids).size !== ids.length || ids.some((id) => !cases.some((item) => item.id === id))) {
  throw new Error('Usage: node run.mjs HTTPS_ENDPOINT NEW_OUTPUT_DIRECTORY CASE_ID [... up to 35 cases]');
}
await mkdir(output);
for (const id of ids) {
  const testCase = cases.find((item) => item.id === id);
  const source = testCase.asset ? resolve(testCase.asset) : join(output, id + '.pdf');
  if (!testCase.asset) {
    execFileSync('curl', ['-fsSL', '--max-time', '25', testCase.source, '-o', source]);
  }
  const digest = createHash('sha256').update(await readFile(source)).digest('hex');
  if (digest !== testCase.source_sha256) throw new Error(`Source changed for ${id}. Verify against the expected record before scanning.`);
  if (!testCase.asset) {
    const page = String(testCase.page ?? 1);
    execFileSync('pdftoppm', ['-f', page, '-l', page, '-scale-to', String(testCase.raster_edge ?? 1600),
      '-jpeg', '-singlefile', source, join(output, id)]);
  }
}

let previousStart = 0;
for (const id of ids) {
  const testCase = cases.find((item) => item.id === id);
  const asset = testCase.asset ?? join(output, id + '.jpg');
  const format = asset.endsWith('.png') ? 'png' : 'jpeg';
  const response = join(output, id + '.json');
  await setTimeout(Math.max(0, previousStart + 12_000 - Date.now()));
  previousStart = Date.now();
  const line = execFileSync('curl', ['-sS', '--max-time', '45', '-H', `Content-Type: image/${format}`,
    '--data-binary', '@' + asset, '-o', response, '-w', '%{http_code} %{size_upload} %{time_starttransfer} %{time_total}\n',
    endpoint.replace(/\/$/, '') + '/api/v1/scan'], { encoding: 'utf8' });
  await appendFile(join(output, 'timing.txt'), id + ' ' + line);
  process.stdout.write(id + ' ' + line);
  if (line.startsWith('429 ')) break;
}
await writeFile(join(output, 'run.json'), JSON.stringify({ endpoint, requested: ids, visual: false, scope }, null, 2));
