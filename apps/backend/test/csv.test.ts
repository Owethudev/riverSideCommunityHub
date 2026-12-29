import assert from 'node:assert/strict';
import test from 'node:test';
import { csvValue } from '../src/services/csv.js';

test('ordinary CSV values preserve names, commas, quotes, line breaks and empty fields', () => {
  assert.equal(csvValue('Community Hall'), '"Community Hall"');
  assert.equal(csvValue('Hall, "A"'), '"Hall, ""A"""');
  assert.equal(csvValue('Member\nName'), '"Member\nName"');
  assert.equal(csvValue('0123456789'), '"0123456789"');
  assert.equal(csvValue('2030-09-10T10:00:00Z'), '"2030-09-10T10:00:00Z"');
  assert.equal(csvValue(null), '""');
});

test('formula-like and leading-control values are marked as text even after whitespace', () => {
  for (const value of [
    '=1+1',
    '+27000000000',
    '-fixture',
    '@fixture',
    '＝fixture',
    '＋fixture',
    '－fixture',
    '＠fixture',
    '  =1+1',
    '\tFixture',
    '\rFixture',
    '\nFixture',
    '\0Fixture',
    ' \tFixture',
  ]) {
    assert.equal(csvValue(value), `"'${value}"`);
  }
});

test('quote and delimiter escaping remains intact for a formula-like value', () => {
  assert.equal(csvValue('=1+1, "fixture"'), '"\'=1+1, ""fixture"""');
});
