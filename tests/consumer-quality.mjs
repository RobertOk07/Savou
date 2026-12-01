import assert from 'node:assert/strict';
import { catalogs } from '../src/i18n.ts';

const { chromium } = await import(process.env.SAVOU_PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({ executablePath: process.env.SAVOU_CHROME });
const target = process.env.SAVOU_TEST_URL ?? 'http://127.0.0.1:8142';
const draftKey = 'savou.consumer-draft.v1';
const sessionKey = 'savou.shopping-session.v1';
const vehicles = process.env.SAVOU_TEST_VEHICLES === '1';
const photo = new URL('../backend/test_fixtures/synthetic-upload.png', import.meta.url).pathname;
const field = (text) => ({ text, status: 'confirmed', source: { kind: 'manual' } });
const reading = (value, unit) => ({ normalized: value, raw: value, unit, confidence: .99, needs_review: false, source_ids: ['1'] });
const product = (category, energyUnit, energy, extra = {}) => ({ category, energyUnit, fields: { energy: field(energy), ...extra } });
const fixture = (products) => ({ version: 2, draft: { products, editor: null, years: 5, electricity: { mode: 'flat', rate: 8 } } });
const result = (fields, category = null, extra = {}) => ({
  status: 'complete', provider: 'oracle_document_understanding', label_id: 'screen-test', fields, category, ...extra,
});

async function open(language, payload) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const failures = [];
  page.on('pageerror', (error) => failures.push(error.message));
  await page.addInitScript(({ language, payload, draftKey }) => {
    localStorage.setItem('savou.language.v1', language);
    if (payload && !localStorage.getItem(draftKey)) localStorage.setItem(draftKey, JSON.stringify(payload));
  }, { language, payload, draftKey });
  await page.goto(target);
  return { page, failures };
}

const click = (page, name) => page.getByRole('button', { name, exact: true }).first().click();
const prefix = (page, name) => page.getByRole('button', { name: new RegExp('^' + name + ' · ') }).first();
const see = (page, name) => page.getByText(name, { exact: true }).first().waitFor();
async function upload(page, copy = catalogs.en) {
  const picker = page.waitForEvent('filechooser');
  await click(page, copy.uploadLabel);
  await (await picker).setFiles(photo);
}

try {
  {
    const { page, failures } = await open('en', fixture([
      product('refrigerator', 'year', '185', { capacity: field('0'), rating: { broken: true } }),
      product('refrigerator', 'year', '220'),
    ]));
    await click(page, catalogs.en.compare);
    await see(page, catalogs.en.comparison);
    await see(page, catalogs.en.monthlyElectricity);
    await page.waitForFunction((key) => !JSON.parse(JSON.parse(localStorage.getItem(key)).compare).draft.products[0].fields.capacity, sessionKey);
    assert.deepEqual(failures, []);
    await page.close();
  }

  if (vehicles) for (const language of ['en', 'fr', 'mfe']) {
    const copy = catalogs[language];
    const { page, failures } = await open(language, fixture([
      product('scooter', 'litres_per_100km', '2'), product('scooter', 'km_per_litre', '40'),
    ]));
    await click(page, copy.compare);
    const firstName = copy.duplicateProductName.replace('{name}', copy.category_scooter).replace('{number}', '1');
    await see(page, copy.winnerFuelShort.replace('{name}', firstName));
    await see(page, copy.monthlyFuel);
    assert.deepEqual(failures, []);
    await page.close();
  }

  for (const language of ['en', 'fr', 'mfe']) {
    const copy = catalogs[language];
    const { page, failures } = await open(language, fixture([
      product('refrigerator', 'year', '450', { name: field('Fridge A'), price: field('16000') }),
      product('refrigerator', 'year', '210', { name: field('Fridge B'), price: field('44000') }),
    ]));
    await click(page, copy.compare);
    await see(page, copy.winnerCombinedShort.replace('{name}', 'Fridge A'));
    await see(page, copy.namedEfficiency.replace('{name}', 'Fridge B').replace('{percent}', '53')
      .replace('{resource}', copy.resourceElectricity));
    await see(page, copy.combinedElectricScope);
    await page.getByRole('button', { name: new RegExp(copy.editNamedPrice.split('{value}')[0].replace('{name}', 'Fridge B')) }).click();
    const priceInput = page.getByRole('textbox', { name: copy.priceInput });
    await priceInput.fill('17000');
    await click(page, copy.savePrice);
    await see(page, copy.priceSaved);
    await page.waitForFunction((key) => JSON.parse(JSON.parse(localStorage.getItem(key)).compare).draft.products[1].fields.price.text === '17000', sessionKey);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(failures, []);
    await page.close();
  }

  for (const language of ['en', 'fr', 'mfe']) {
    const copy = catalogs[language];
    const { page, failures } = await open(language);
    let scans = 0;
    await page.route('**/api/v1/scan', (route) => {
      const energy = ++scans === 1
        ? { ...reading('51', null), needs_review: true }
        : reading('51', 'hundred_cycles');
      return route.fulfill({ json: result({ energy }, 'washer') });
    });
    await click(page, copy.startScanning);
    await upload(page, copy);
    await see(page, copy.recoveryWasher);
    await page.getByRole('button', { name: copy.manual, exact: true }).waitFor();
    await upload(page, copy);
    await page.waitForFunction((key) => JSON.parse(JSON.parse(localStorage.getItem(key)).estimate).draft.products[0]?.energyUnit === 'hundred_cycles', sessionKey);
    await click(page, copy.assumptionsShort);
    await page.getByRole('textbox', { name: copy.tariffYears }).fill('1');
    await click(page, copy.tariffApply);
    await see(page, copy.resultUpdated);
    await page.waitForFunction((key) => JSON.parse(JSON.parse(localStorage.getItem(key)).estimate).draft.years === 1, sessionKey);
    assert.equal(await page.getByText(copy.electricityOver.split('{value}')[1].split('{period}')[0].trim(), { exact: false }).count(), 0);

    assert.equal(scans, 2);
    assert.deepEqual(failures, []);
    await page.close();
  }

  if (vehicles) {
    const copy = catalogs.en;
    const { page, failures } = await open('en', fixture([
      product('scooter', 'litres_per_100km', '2'), product('scooter', 'km_per_litre', '40'),
    ]));
    await click(page, copy.compare);
    await click(page, copy.assumptionsShort);
    await click(page, copy.distanceWeek);
    await page.getByRole('textbox', { name: copy.weeklyDistance }).fill('100');
    await click(page, copy.tariffApply);
    await page.waitForFunction((key) => JSON.parse(JSON.parse(localStorage.getItem(key)).compare).draft.fuel.annualKm === 5200, sessionKey);
    await page.getByRole('button', { name: new RegExp(copy.addNamedPrice.replace('{name}', copy.category_scooter)) }).first().click();
    await page.getByRole('textbox', { name: copy.priceInput }).waitFor();
    await page.getByRole('button', { name: copy.scanPrice }).waitFor();
    assert.deepEqual(failures, []);
    await page.close();
  }

  {
    const copy = catalogs.en;
    const { page, failures } = await open('en');
    const captured = [];
    let finishFirstRequest;
    const firstRequest = new Promise((resolve) => { finishFirstRequest = resolve; });
    await page.route('**/api/v1/scan', async (route) => {
      captured.push(route.request().postDataBuffer());
      if (captured.length === 1) {
        await firstRequest;
        return route.fulfill({ status: 429, headers: { 'retry-after': '2', 'access-control-expose-headers': 'Retry-After' },
          json: { detail: { code: 'scan_limit' } } });
      }
      return route.fulfill({ json: result({ energy: reading('185', 'year') }, 'refrigerator') });
    });
    await click(page, copy.startScanning);
    await upload(page);
    await see(page, copy.analysing);
    finishFirstRequest();
    const retry = page.getByRole('button', { name: copy.retryPhoto, exact: true });
    await retry.waitFor();
    assert.equal(await retry.isDisabled(), true);
    await retry.click();
    await see(page, copy.monthlyEstimate);
    assert.ok(captured[0]?.length);
    assert.deepEqual(captured[1], captured[0]);
    await page.waitForFunction((key) => JSON.parse(JSON.parse(localStorage.getItem(key)).estimate).draft.products[0]?.fields.energy.text === '185', sessionKey);
    assert.deepEqual(failures, []);
    await page.close();
  }

  {
    const copy = catalogs.en;
    const { page, failures } = await open('en', fixture([product('refrigerator', 'year', '185')]));
    await page.route('**/api/v1/scan', (route) => {
      assert.equal(route.request().headers()['x-savou-price'], '1');
      return route.fulfill({ json: result({ price: reading('95000', 'MUR'), energy: reading('1800', 'watts'),
        brand: reading('Unrelated', null) }, 'kettle') });
    });
    await click(page, copy.savedResults);
    await prefix(page, copy.estimate).click();
    await click(page, copy.addPrice);
    await click(page, copy.scanPrice);
    await upload(page);
    await click(page, copy.savePrice);
    await page.waitForFunction((key) => JSON.parse(JSON.parse(localStorage.getItem(key)).estimate).draft.products[0]?.fields.price?.status === 'confirmed', sessionKey);
    const saved = await page.evaluate((key) => JSON.parse(JSON.parse(localStorage.getItem(key)).estimate).draft.products[0], sessionKey);
    assert.equal(saved.category, 'refrigerator');
    assert.equal(saved.fields.energy.text, '185');
    assert.equal(saved.fields.brand, undefined);
    assert.equal(saved.fields.price.text, '95000');
    await prefix(page, copy.editPriceValue.split(' · ')[0]).click();
    await page.getByRole('textbox', { name: copy.priceInput }).fill('99000');
    await click(page, copy.cancel);
    await see(page, copy.changesCancelled);
    assert.equal(await page.evaluate((key) => JSON.parse(JSON.parse(localStorage.getItem(key)).estimate).draft.products[0].fields.price.text, sessionKey), '95000');
    assert.deepEqual(failures, []);
    await page.close();
  }
  {
    const copy = catalogs.en;
    const { page, failures } = await open('en');
    await page.route('**/api/v1/scan', (route) => route.fulfill({ json: {
      ...result({}, 'toaster'), status: 'no_supported_fields',
    } }));
    await click(page, copy.startScanning);
    await upload(page);
    await see(page, copy.recoveryPower);
    await click(page, copy.manual);
    await page.getByRole('textbox', { name: copy.energy }).fill('900');
    await click(page, copy.inputWatts);
    await click(page, copy.seeEstimate);
    await see(page, copy.monthlyEstimate);
    assert.deepEqual(failures, []);
    await page.close();
  }

  for (const language of ['en', 'fr', 'mfe']) {
    const copy = catalogs[language];
    const { page, failures } = await open(language);
    let scans = 0;
    await page.route('**/api/v1/scan', (route) => route.fulfill({
      json: result({ energy: reading(String(185 + scans++), 'year') }, 'refrigerator'),
    }));
    await click(page, copy.startScanning);
    await upload(page, copy);
    await see(page, copy.monthlyEstimate);
    await click(page, copy.scanNav);
    await upload(page, copy);
    await see(page, copy.monthlyEstimate);
    await page.waitForFunction((key) => JSON.parse(JSON.parse(localStorage.getItem(key)).estimate).draft.products[0]?.fields.energy.text === '186', sessionKey);
    let state = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), sessionKey);
    assert.equal(JSON.parse(state.compare).draft.products.length, 0);
    assert.equal(JSON.parse(state.saved[0].draft).draft.products[0].fields.energy.text, '185');
    await click(page, copy.compareAnother);
    await upload(page, copy);
    await see(page, copy.comparison);
    await click(page, copy.finishComparison);
    await see(page, copy.comparisonSaved);
    await page.waitForFunction((message) => Array.from(document.querySelectorAll('[role=alert]')).some((item) => {
      const bounds = item.getBoundingClientRect();
      return item.textContent === message && bounds.top >= 0 && bounds.bottom <= innerHeight;
    }), copy.comparisonSaved);
    await see(page, copy.comparison);
    await page.waitForFunction((key) => JSON.parse(JSON.parse(localStorage.getItem(key)).compare).draft.products.length === 0, sessionKey);
    state = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), sessionKey);
    assert.deepEqual(JSON.parse(state.saved[0].draft).draft.products.map((p) => p.fields.energy.text), ['186', '187']);
    assert.equal(JSON.parse(state.estimate).draft.products[0].fields.energy.text, '186');
    await page.reload();
    await prefix(page, copy.estimate).click();
    await see(page, copy.monthlyEstimate);
    assert.deepEqual(failures, []);
    await page.close();
  }

  for (const language of ['en', 'fr', 'mfe']) {
    const copy = catalogs[language];
    const { page, failures } = await open(language, fixture([
      product('refrigerator', 'year', '195', { name: field('Original A') }),
      product('refrigerator', 'year', '220', { name: field('Original B') }),
    ]));
    const state = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), sessionKey);
    let scans = 0;
    await page.route('**/api/v1/scan', (route) => route.fulfill({
      json: result({ energy: reading(String(165 + scans++), 'year') }, 'refrigerator'),
    }));
    await click(page, copy.compare);
    await see(page, 'Original B');
    const original = (await state()).compare;
    await click(page, copy.scanNav);
    await see(page, copy.scan);
    await click(page, copy.cancelScanning);
    await see(page, 'Original B');
    await click(page, copy.exploreSavings);
    const scan = page.getByRole('button', { name: copy.scanNav, exact: true });
    await page.evaluate(() => {
      const scroller = [...document.querySelectorAll('div')].find((item) => getComputedStyle(item).overflowY === 'auto' && item.scrollHeight > item.clientHeight);
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
    assert.ok((await scan.boundingBox()).y < 844);
    await scan.click();
    await see(page, copy.scan);
    await upload(page, copy);
    await see(page, copy.monthlyEstimate);
    assert.equal((await state()).compare, original);
    await click(page, copy.compare);
    await see(page, 'Original B');
    await click(page, copy.home);
    await prefix(page, copy.resumeComparison).click();
    await see(page, 'Original B');
    await click(page, copy.home);
    await prefix(page, copy.estimate).click();
    await click(page, copy.compareAnother);
    await see(page, copy.scanSecond);
    assert.equal((await state()).compare, original);
    await click(page, copy.cancelScanning);
    await see(page, copy.monthlyEstimate);
    await click(page, copy.compare);
    await see(page, 'Original B');
    assert.equal((await state()).compare, original);
    await click(page, copy.home);
    await prefix(page, copy.estimate).click();
    await click(page, copy.compareAnother);
    await upload(page, copy);
    await see(page, copy.comparison);
    await page.waitForFunction((key) => JSON.parse(JSON.parse(localStorage.getItem(key)).compare).draft.products[1]?.fields.energy.text === '166', sessionKey);
    assert.ok((await state()).saved.some(({ mode, draft }) => mode === 'compare' && draft === original));
    await page.reload();
    await prefix(page, copy.resumeComparison).click();
    await see(page, copy.comparison);
    await click(page, copy.home);
    await click(page, copy.savedResults);
    const beforeViewingHistory = (await state()).compare;
    await page.getByRole('button', { name: /Original A · Original B/ }).click();
    await see(page, 'Original B');
    await see(page, copy.savedComparisonLabel);
    assert.equal((await state()).compare, beforeViewingHistory);
    await click(page, copy.makeComparisonActive);
    await page.waitForFunction(({ key, original }) => JSON.parse(localStorage.getItem(key)).compare === original, { key: sessionKey, original });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(failures, []);
    await page.close();
  }

  {
    const copy = catalogs.en;
    const { page, failures } = await open('en', fixture([
      product('refrigerator', 'year', '185', { name: field('First fridge') }),
      product('refrigerator', 'year', '220', { name: field('Second fridge') }),
    ]));
    await click(page, copy.compare);
    assert.equal(await page.getByRole('button', { name: copy.removeNamed.replace('{name}', 'First fridge') }).count(), 0);
    await click(page, copy.namedProductOptions.replace('{name}', 'First fridge'));
    await click(page, copy.removeProduct);
    await see(page, copy.removeNamed.replace('{name}', 'First fridge'));
    await click(page, copy.confirmRemoval);
    await see(page, copy.monthlyEstimate);
    await see(page, 'Second fridge');
    await page.waitForFunction((key) => {
      const session = JSON.parse(localStorage.getItem(key));
      return JSON.parse(session.compare).draft.products.length === 1 && JSON.parse(session.estimate).draft.products.length === 0;
    }, sessionKey);
    assert.deepEqual(failures, []);
    await page.close();
  }

  if (!vehicles) {
    const copy = catalogs.en;
    const { page, failures } = await open('en', fixture([
      product('scooter', 'litres_per_100km', '2'),
      product('refrigerator', 'year', '185'),
    ]));
    await click(page, copy.compare);
    await see(page, copy.monthlyEstimate);
    await page.waitForFunction((key) => {
      const data = JSON.parse(localStorage.getItem(key));
      return JSON.parse(data.compare).draft.products.length === 1 &&
        JSON.parse(data.saved[0].draft).draft.products[0].category === 'scooter';
    }, sessionKey);
    assert.equal(await page.getByText(copy.category_scooter, { exact: true }).count(), 0);
    assert.deepEqual(failures, []);
    await page.close();
  }

  console.log('Consumer screens passed: three-language scan journeys, history, draft migration, photo retry and price-only merging.');
} finally {
  await browser.close();
}
