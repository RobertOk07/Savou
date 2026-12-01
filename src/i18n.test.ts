import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogs, initialLanguage, languages, localeTools, type MessageKey } from './i18n.ts';
import { analyseProduct, compareDraft, emptyDraft, emptyProduct, parseLocalNumber, setProductField } from './productDraft.ts';
import { scanErrorKey } from './scanCopy.ts';

const placeholders = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();

test('every supported language supplies every message and interpolation value', () => {
  const keys = Object.keys(catalogs.en).sort() as MessageKey[];
  for (const language of languages) {
    const catalog = catalogs[language];
    assert.deepEqual(Object.keys(catalog).sort(), keys);
    for (const key of keys) {
      assert.ok(catalog[key].trim(), `${language}.${key}`);
      assert.deepEqual(placeholders(catalog[key]), placeholders(catalogs.en[key]), `${language}.${key}`);
    }
  }
});

test('language selection prioritizes the saved language and follows device preferences on first launch', () => {
  assert.equal(initialLanguage('en', ['fr-MU']), 'en');
  assert.equal(initialLanguage(null, ['de-DE', 'fr-MU', 'mfe-MU']), 'fr');
  assert.equal(initialLanguage('unsupported', ['MFE_MU', 'en-GB']), 'mfe');
  assert.equal(initialLanguage(null, ['ja-JP']), 'en');
});

test('localized amounts preserve rupees, decimals and existing confirmation of ambiguous numbers', () => {
  assert.equal(localeTools('en').money(17_990.25), 'Rs\u00a017,990.25');
  assert.match(localeTools('fr').money(17_990.25), /^Rs\s17\s990,25$/);
  assert.equal(localeTools('mfe').money(17_990.25), 'Rs\u00a017\u00a0990.25');
  for (const input of ['17,990.25', '17\u202f990,25', '17\u00a0990.25']) {
    assert.deepEqual(parseLocalNumber(input), { kind: 'number', value: 17_990.25 });
  }
  for (const input of ['17,990', '17.990']) {
    assert.deepEqual(parseLocalNumber(input), { kind: 'ambiguous', options: [17_990, 17.99] });
  }
  assert.equal(localeTools('mfe').date('2026-05-01'), '1 me 2026');
  assert.equal(localeTools('fr').period(1), '1 an');
  assert.equal(localeTools('fr').period(10), '10 ans');
});

test('rendering estimates in all three languages leaves the draft and financial results intact', () => {
  const draft = { ...emptyDraft(), products: [274, 280].map((energy, index) =>
    setProductField(setProductField(emptyProduct(), 'energy', String(energy)), 'price', String(17_990 + index * 1_000))) };
  const initial = compareDraft(draft);
  const draftBefore = JSON.stringify(draft);
  const energy = analyseProduct(draft.products[0], draft).annual!;
  for (const language of languages) {
    const { t, money, period } = localeTools(language);
    const name = t('productName', { number: 1 });
    assert.ok(t('winnerCombined', { name, period: period(draft.years) }).includes(name));
    assert.ok(t('annualValue', { value: money(energy) }).includes('Rs'));
    assert.deepEqual(compareDraft(draft), initial);
  }
  assert.equal(JSON.stringify(draft), draftBefore);
});

test('scan failures map from stable server codes and unknown values cannot expose backend text', () => {
  assert.equal(scanErrorKey('oracle_timeout'), 'oracle_timeout');
  assert.equal(scanErrorKey('constructor'), 'unknownError');
  assert.equal(scanErrorKey({ code: 'oracle_timeout' }), 'unknownError');
  assert.equal(new Set(languages.map((language) => localeTools(language).t(scanErrorKey('oracle_timeout')))).size, 3);
});
