import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPort } from '../server/config.ts';

test('PORT defaults to 3000 and accepts valid custom ports', () => {
  assert.equal(readPort(undefined), 3000);
  assert.equal(readPort('4317'), 4317);
  assert.equal(readPort('1'), 1);
  assert.equal(readPort('65535'), 65535);
});

test('PORT rejects empty, malformed, and out-of-range values', () => {
  for (const value of ['', ' ', '0', '-1', '65536', '3000.5', '3e3', '3000abc', ' 3000 ']) {
    assert.throws(() => readPort(value), /PORT must be an integer between 1 and 65535/);
  }
});
