import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nightsBetween } from '../src/domain/dates';

test('a one-night stay includes check-in and excludes checkout', () => {
  assert.deepEqual(nightsBetween('2027-03-10', '2027-03-11'), ['2027-03-10']);
});

test('a stay crosses month ends', () => {
  assert.deepEqual(nightsBetween('2027-01-30', '2027-02-02'), ['2027-01-30', '2027-01-31', '2027-02-01']);
});

test('counts each calendar night once when clocks go back in Paris', () => {
  assert.deepEqual(nightsBetween('2027-10-30', '2027-11-02'), ['2027-10-30', '2027-10-31', '2027-11-01']);
});

test('checkout on or before check-in has no nights', () => {
  assert.deepEqual(nightsBetween('2027-03-10', '2027-03-10'), []);
  assert.deepEqual(nightsBetween('2027-03-12', '2027-03-10'), []);
});
