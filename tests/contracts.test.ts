import test from 'node:test';
import assert from 'node:assert/strict';
import { confidenceLevel, toGrams, validateVision, visionSchema, saveInput } from '../lib/contracts';
const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const catalog = [{ id, size_ml: 750 }];
const good = { product_id: id, size_ml: 750, displayed_weight: 812, unit: 'g' as const, product_confidence: .99, weight_confidence: .99, candidate_product_ids: [], issues: [] };
test('accepts a strict known-product reading', () => assert.deepEqual(validateVision(good, catalog), good));
test('rejects a hallucinated/cross-tenant SKU or candidate', () => {
  assert.throws(() => validateVision({ ...good, product_id: other }, catalog));
  assert.throws(() => validateVision({ ...good, candidate_product_ids: [other] }, catalog));
});
test('never conflates 750 mL with 1 L', () => assert.throws(() => validateVision({ ...good, size_ml: 1000 }, catalog)));
test('strict schema rejects missing fields, extras, negative and nonfinite values', () => {
  for (const value of [{}, { ...good, extra: true }, { ...good, displayed_weight: -1 }, { ...good, displayed_weight: Infinity }, { ...good, weight_confidence: 1.1 }, { ...good, unit: 'fl oz' }]) assert.equal(visionSchema.safeParse(value).success, false);
});
test('converts mass units without treating unknown or fluid units as grams', () => {
  assert.equal(toGrams(1.25, 'kg'), 1250);
  assert.equal(toGrams(10, 'oz'), 283.495);
  assert.equal(toGrams(812, 'g'), 812);
  assert.equal(toGrams(812, 'unknown'), null);
  assert.equal(toGrams(null, 'g'), null);
  assert.equal(toGrams(Infinity, 'g'), null);
  assert.equal(toGrams(100, 'kg'), null);
});
test('confidence gates abstain on any image issue or unknown size', () => {
  assert.equal(confidenceLevel(good), 'high');
  assert.equal(confidenceLevel({ ...good, weight_confidence: .9 }), 'medium');
  assert.equal(confidenceLevel({ ...good, weight_confidence: .79 }), 'low');
  assert.equal(confidenceLevel({ ...good, issues: ['tare_indicator'] }), 'low');
  assert.equal(confidenceLevel({ ...good, size_ml: null }), 'low');
  assert.equal(confidenceLevel({ ...good, product_id: null }), 'low');
});
test('saving requires explicit gross confirmation and positive finite mass', () => {
  const value = { attempt_id: id, product_id: id, gross_weight_g: 812, reason: '', gross_confirmed: true };
  assert.equal(saveInput.safeParse(value).success, true);
  for (const invalid of [{ ...value, gross_confirmed: false }, { ...value, gross_weight_g: 0 }, { ...value, gross_weight_g: NaN }, { ...value, gross_weight_g: -5 }]) assert.equal(saveInput.safeParse(invalid).success, false);
});
