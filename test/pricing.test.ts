import assert from 'node:assert/strict';
import { test } from 'node:test';
import { priceStay, type RatePeriod } from '../src/domain/pricing';

// Rates of the Double Standard at Hôtel des Arts.
const winter: RatePeriod = { startDate: '2027-01-01', endDate: '2027-03-31', pricePerNight: 100, currency: 'EUR' };
const spring: RatePeriod = { startDate: '2027-04-01', endDate: '2027-06-30', pricePerNight: 140, currency: 'EUR' };
const rates = Object.freeze([spring, winter]);

test('prices the Hôtel des Arts stay across unordered rate periods without mutating them', () => {
  assert.deepEqual(priceStay(rates, '2027-03-30', '2027-04-02'), { total: 340, currency: 'EUR' });
  assert.deepEqual(rates, [spring, winter]);
});

test('prices a single rate and ignores a rate starting on checkout', () => {
  assert.deepEqual(priceStay(rates, '2027-03-30', '2027-04-01'), { total: 200, currency: 'EUR' });
});

test('preserves cent precision across multiple nights', () => {
  const discounted = { ...winter, pricePerNight: 79.90 };
  assert.deepEqual(priceStay([discounted], '2027-03-10', '2027-03-13'), { total: 239.70, currency: 'EUR' });
});

test('rounds the child surcharge once after summing occupied nights', () => {
  const rate = { ...winter, pricePerNight: 100.02 };
  assert.deepEqual(priceStay([rate], '2027-03-10', '2027-03-12', { children: 1, maxAdults: 2 }), {
    total: 250.05,
    currency: 'EUR',
  });
});

test('a stay without rates has no price', () => {
  assert.equal(priceStay(rates, '2028-01-10', '2028-01-12'), null);
});

test('rejects missing nights at the middle or end of a stay', () => {
  const lateSpring = { ...spring, startDate: '2027-04-02' };
  assert.equal(priceStay([winter, lateSpring], '2027-03-30', '2027-04-03'), null);
  assert.equal(priceStay([winter], '2027-03-30', '2027-04-02'), null);
});

test('rejects overlapping rates even after the stay is fully covered', () => {
  const overlap = { ...spring, startDate: '2027-03-31' };
  assert.equal(priceStay([winter, overlap], '2027-03-30', '2027-04-01'), null);
});

test('rejects stays with rates in different currencies', () => {
  assert.equal(priceStay([winter, { ...spring, currency: 'USD' }], '2027-03-30', '2027-04-02'), null);
});
