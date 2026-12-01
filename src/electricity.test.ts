import assert from 'node:assert/strict';
import { test } from 'node:test';
import { annualApplianceCost, defaultElectricity, domesticTariffs, householdBaseline, isElectricityAssumptions, monthlyElectricityCharge } from './electricity.ts';
import { analyseProduct, compareDraft, decodeDraft, emptyDraft, emptyProduct, encodeDraft, openEditor, setProductField } from './productDraft.ts';

const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);

test('all CEB bracket endpoints and the fractional renewal of each marginal rate', () => {
  const endpoints = [25, 50, 75, 100, 200, 250, 300, 500, 1000, 1500, 2000];
  const standardTotals = [90.75, 216.75, 353, 509.75, 1216.75, 1620.25, 2074.75, 4480.75, 10620.75, 16895.75, 23295.75];
  const socialTotals = [54.5, 130.5, 212.5, 348.75, 963.75, 1314.75, 1709.75, 3801.75, 9141.75, 14596.75, 20161.75];
  const standardRates = [3.63, 5.04, 5.45, 6.27, 7.07, 8.07, 9.09, 12.03, 12.28, 12.55, 12.8, 13.06];
  const socialRates = [2.18, 3.04, 3.28, 5.45, 6.15, 7.02, 7.9, 10.46, 10.68, 10.91, 11.13, 11.36];
  const minimums = { '110': 50.60, '120': 211.60, '140': 424.35, '110A': 31 };
  for (const tariff of domesticTariffs) {
    const totals = tariff === '110A' ? socialTotals : standardTotals;
    const rates = tariff === '110A' ? socialRates : standardRates;
    for (const [index, endpoint] of endpoints.entries()) {
      near(monthlyElectricityCharge(endpoint - 0.5, tariff), Math.max(minimums[tariff], totals[index] - rates[index] / 2));
      near(monthlyElectricityCharge(endpoint, tariff), Math.max(minimums[tariff], totals[index]));
      near(monthlyElectricityCharge(endpoint + 0.5, tariff), Math.max(minimums[tariff], totals[index] + rates[index + 1] / 2));
    }
  }
});

test('minimum monthly charges floor each bill component, including at zero use', () => {
  assert.deepEqual(domesticTariffs.map((tariff) => monthlyElectricityCharge(0, tariff)), [50.60, 211.60, 424.35, 31]);
  near(annualApplianceCost(120, { ...defaultElectricity, householdKwh: 0 }), 0);
  near(annualApplianceCost(120, { ...defaultElectricity, householdKwh: 45 }), 388.8);
  near(annualApplianceCost(240, { ...defaultElectricity, tariff: '110A', householdKwh: 0 }), 151.2);
});

test('incremental costs span multiple brackets and retain fractional consumption', () => {
  near(annualApplianceCost(1560, { ...defaultElectricity, householdKwh: 195 }), 14329.2);
  near(annualApplianceCost(365, defaultElectricity), 2945.55);
  near(annualApplianceCost(185, { mode: 'flat', rate: 8 }), 1480);
});

test('replacement subtracts the old appliance before evaluating either proposed product', () => {
  const settings = { ...defaultElectricity, householdKwh: 250, householdSource: 'user' as const, oldApplianceKwh: 50 };
  assert.equal(householdBaseline(settings), 200);
  near(annualApplianceCost(365, settings), annualApplianceCost(365, defaultElectricity));
  near(annualApplianceCost(185, settings), annualApplianceCost(185, defaultElectricity));
  near(annualApplianceCost(185, { ...settings, oldApplianceKwh: undefined }), 1681.65);
  assert.equal(isElectricityAssumptions({ ...settings, oldApplianceKwh: 251 }), false);
  assert.throws(() => monthlyElectricityCharge(-1, '120'), RangeError);
});

function appliance(kwh: string, price: string) {
  return setProductField(setProductField(emptyProduct(), 'energy', kwh), 'price', price);
}

test('estimate, purchase-inclusive comparison and break-even use one household baseline and react to changes', () => {
  const draft = { ...emptyDraft(), products: [appliance('365', '17990'), appliance('185', '21990')] };
  const comparison = compareDraft(draft)!.comparison!;
  near(analyseProduct(draft.products[0], draft).monthly!, 245.4625);
  near(comparison.products[0].total, 47445.5);
  near(comparison.products[1].total, 36919.5);
  near(comparison.savings, 10526);
  near(comparison.payback!, 4000 / 1452.6);
  const shorter = compareDraft({ ...draft, years: 2 })!.comparison!;
  assert.equal(shorter.winner, 0);
  near(shorter.savings, 1094.8);
  near(shorter.payback!, comparison.payback!);
  const higherUse = compareDraft({ ...draft, electricity: { ...defaultElectricity, householdKwh: 250 } })!.comparison!;
  near(higherUse.savings, 12362);
  near(higherUse.payback!, 4000 / 1636.2);
});

test('v1 drafts migrate illustrative rates to CEB and preserve explicit custom rates and in-progress edits', () => {
  const old = { ...openEditor(emptyDraft(), 0), years: 5, rate: 8, rateSource: 'illustrative' };
  old.editor!.product = appliance('365', '17990');
  const migrate = (draft: unknown) => decodeDraft(JSON.stringify({ version: 1, draft }));
  const migrated = migrate(old);
  assert.deepEqual(migrated.electricity, defaultElectricity);
  assert.equal(migrated.years, 5);
  assert.deepEqual(migrated.editor, old.editor);
  assert.deepEqual(migrate({ ...old, rateSource: 'user' }).electricity, { mode: 'flat', rate: 8 });
  assert.deepEqual(decodeDraft(encodeDraft(migrated)), migrated);
});
