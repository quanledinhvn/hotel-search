import assert from 'node:assert/strict';
import { test } from 'node:test';
import { priceStay, type RatePeriod } from '../src/domain/pricing';

// Rates of the Double Standard at Hôtel des Arts.
const rates: RatePeriod[] = [
  { startDate: '2027-01-01', endDate: '2027-03-31', pricePerNight: 100, currency: 'EUR' },
  { startDate: '2027-04-01', endDate: '2027-06-30', pricePerNight: 140, currency: 'EUR' },
];

test('prices a stay at Hôtel des Arts (regression, booking #1042)', () => {
  assert.deepEqual(priceStay(rates, '2027-03-30', '2027-04-02'), { total: 400, currency: 'EUR' });
});

test('a stay without rates has no price', () => {
  assert.equal(priceStay(rates, '2028-01-10', '2028-01-12'), null);
});
