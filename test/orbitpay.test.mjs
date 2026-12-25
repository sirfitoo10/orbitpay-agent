import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePolicy, DEFAULT_POLICY } from '../src/policy.mjs';
import { checkPayment, newNonce } from '../src/stellar.mjs';
import { createMerchant } from '../src/merchant.mjs';

const MERCHANT = 'GAICYXEXTJD4BSXD4E72VMZUICF32JENBSIIOJHXCBEJDNPDTPBDAKDD';
const policy = { ...DEFAULT_POLICY, allowlistedMerchants: [MERCHANT] };

test('policy allows a small payment to an allowlisted merchant', () => {
  const d = evaluatePolicy(policy, [], { amountXlm: '0.5', payTo: MERCHANT });
  assert.equal(d.allowed, true);
});

test('policy refuses non-allowlisted merchant', () => {
  const d = evaluatePolicy(policy, [], { amountXlm: '0.5', payTo: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF' });
  assert.equal(d.allowed, false);
  assert.match(d.reason, /allowlist/);
});

test('policy refuses amount above per-call cap', () => {
  const d = evaluatePolicy(policy, [], { amountXlm: '50', payTo: MERCHANT });
  assert.equal(d.allowed, false);
  assert.match(d.reason, /per-call cap/);
});

test('policy refuses amount above auto-approve threshold', () => {
  const d = evaluatePolicy(policy, [], { amountXlm: '3', payTo: MERCHANT });
  assert.equal(d.allowed, false);
  assert.match(d.reason, /auto-approve/);
});

test('policy refuses when daily cap would be exceeded', () => {
  const now = Date.now();
  const ledger = [{ amountXlm: 19.8, at: now - 1000, txHash: 'x' }];
  const d = evaluatePolicy(policy, ledger, { amountXlm: '0.5', payTo: MERCHANT }, now);
  assert.equal(d.allowed, false);
  assert.match(d.reason, /daily cap/);
});

test('policy ignores ledger entries older than 24h', () => {
  const now = Date.now();
  const ledger = [{ amountXlm: 19.8, at: now - 25 * 60 * 60 * 1000, txHash: 'x' }];
  const d = evaluatePolicy(policy, ledger, { amountXlm: '0.5', payTo: MERCHANT }, now);
  assert.equal(d.allowed, true);
});

const invoice = { payTo: MERCHANT, amountXlm: '0.5', nonce: 'opay:abc123' };
const goodTx = { successful: true, memo: 'opay:abc123', created_at: new Date().toISOString() };
const goodOps = [{ type: 'payment', asset_type: 'native', to: MERCHANT, amount: '0.5000000', from: 'GAGENT' }];

test('checkPayment accepts a correct payment', () => {
  assert.equal(checkPayment(goodTx, goodOps, invoice).ok, true);
});

test('checkPayment rejects memo mismatch, underpayment, wrong destination, stale tx', () => {
  assert.equal(checkPayment({ ...goodTx, memo: 'opay:other' }, goodOps, invoice).ok, false);
  assert.equal(checkPayment(goodTx, [{ ...goodOps[0], amount: '0.1' }], invoice).ok, false);
  assert.equal(checkPayment(goodTx, [{ ...goodOps[0], to: 'GOTHER' }], invoice).ok, false);
  const stale = { ...goodTx, created_at: new Date(Date.now() - 3600_000).toISOString() };
  assert.equal(checkPayment(stale, goodOps, invoice).ok, false);
});

test('nonce fits Stellar text memo limit', () => {
  assert.ok(Buffer.byteLength(newNonce()) <= 28);
});

test('merchant issues 402 invoice, serves after verified payment, rejects replay', async () => {
  const { server } = createMerchant({
    merchantPublicKey: MERCHANT,
    verify: async () => ({ ok: true, paidXlm: '0.5000000', from: 'GAGENT' }),
  });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const first = await fetch(`${base}/api/insight`);
    assert.equal(first.status, 402);
    const inv = (await first.json()).accepts[0];
    assert.equal(inv.payTo, MERCHANT);
    assert.equal(inv.amount, '0.5');
    assert.ok(inv.memo.startsWith('opay:'));

    const paid = await fetch(`${base}/api/insight`, { headers: { 'x-payment': 'deadbeef' } });
    assert.equal(paid.status, 200);

    const replay = await fetch(`${base}/api/insight`, { headers: { 'x-payment': 'deadbeef' } });
    assert.equal(replay.status, 409);
  } finally {
    server.close();
  }
});
