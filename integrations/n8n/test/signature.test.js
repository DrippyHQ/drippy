// Run with `npm test` (builds first). Checks the webhook signature check against Drippy's format.
const { test } = require('node:test');
const assert = require('node:assert');
const { createHmac } = require('node:crypto');
const { verifyDrippySignature } = require('../dist/nodes/DrippyTrigger/signature.js');

const secret = 'whsec_test';
const body = JSON.stringify({ event: 'task.created', task: { title: 'Hi' } });
const sign = (t, b = body, s = secret) => `t=${t},v1=${createHmac('sha256', s).update(`${t}.${b}`).digest('hex')}`;
const now = 1_800_000_000_000;
const t = now / 1000;

test('accepts a fresh, correct signature', () => assert.ok(verifyDrippySignature(secret, body, sign(t), now)));
test('refuses a changed body', () => assert.ok(!verifyDrippySignature(secret, body + ' ', sign(t), now)));
test('refuses the wrong secret', () => assert.ok(!verifyDrippySignature(secret, body, sign(t, body, 'other'), now)));
test('refuses an old timestamp', () => assert.ok(!verifyDrippySignature(secret, body, sign(t - 301), now)));
test('refuses a missing or garbled header', () => {
  assert.ok(!verifyDrippySignature(secret, body, undefined, now));
  assert.ok(!verifyDrippySignature(secret, body, 'nonsense', now));
});
