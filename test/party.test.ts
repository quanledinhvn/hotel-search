import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyParty } from '../src/domain/party';

test('classifies infants, paying children and adult-age children at each age boundary', () => {
  assert.deepEqual(classifyParty(1, [0, 1, 2, 11, 12]), { adults: 2, children: 2, occupancy: 4 });
});
