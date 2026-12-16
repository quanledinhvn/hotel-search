import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nightsBetween } from '../src/domain/dates';

test('a stay starts on its check-in date', () => {
  assert.equal(nightsBetween('2027-03-10', '2027-03-12')[0], '2027-03-10');
});

test('a stay crosses month ends', () => {
  assert.ok(nightsBetween('2027-01-30', '2027-02-02').includes('2027-01-31'));
});

test('a check-out before the check-in has no nights', () => {
  assert.deepEqual(nightsBetween('2027-03-12', '2027-03-10'), []);
});
