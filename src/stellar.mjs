// Stellar testnet helpers: pay an x402 invoice and verify a payment on Horizon.
import {
  Keypair,
  Horizon,
  TransactionBuilder,
  Networks,
  Operation,
  Asset,
  Memo,
  BASE_FEE,
} from '@stellar/stellar-sdk';
import { randomBytes } from 'node:crypto';

export const HORIZON_TESTNET = 'https://horizon-testnet.stellar.org';
export const EXPLORER_TX = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

export function horizon() {
  return new Horizon.Server(HORIZON_TESTNET);
}

/** Invoice nonce carried in the payment memo (Stellar text memo max 28 bytes). */
export function newNonce() {
  return `opay:${randomBytes(6).toString('hex')}`;
}

/** Send `amountXlm` XLM from `secret` to `payTo` with memo `nonce`. Returns tx hash. */
export async function payInvoice({ secret, payTo, amountXlm, nonce }) {
  const server = horizon();
  const agent = Keypair.fromSecret(secret);
  const account = await server.loadAccount(agent.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: payTo,
        asset: Asset.native(),
        amount: String(amountXlm),
      }),
    )
    .addMemo(Memo.text(nonce))
    .setTimeout(120)
    .build();
  tx.sign(agent);
  const res = await server.submitTransaction(tx);
  return res.hash;
}

/**
 * Pure check of a Horizon transaction + its operations against an invoice.
 * Exported separately so it can be unit tested without network access.
 * Returns { ok: true } or { ok: false, reason }.
 */
export function checkPayment(tx, operations, { payTo, amountXlm, nonce, maxAgeSeconds = 900 }, now = Date.now()) {
  if (!tx || tx.successful !== true) return { ok: false, reason: 'transaction not successful' };
  if (tx.memo !== nonce) return { ok: false, reason: `memo mismatch: got ${tx.memo ?? '(none)'}` };
  const ageSeconds = (now - new Date(tx.created_at).getTime()) / 1000;
  if (ageSeconds > maxAgeSeconds) return { ok: false, reason: `payment too old (${Math.round(ageSeconds)}s)` };
  const payment = (operations ?? []).find(
    (op) => op.type === 'payment' && op.asset_type === 'native' && op.to === payTo,
  );
  if (!payment) return { ok: false, reason: 'no native XLM payment to merchant in transaction' };
  if (Number(payment.amount) < Number(amountXlm)) {
    return { ok: false, reason: `underpaid: ${payment.amount} < ${amountXlm} XLM` };
  }
  return { ok: true, paidXlm: payment.amount, from: payment.from };
}

/** Fetch a transaction from Horizon and check it against an invoice. */
export async function verifyPaymentOnHorizon(txHash, invoice) {
  const server = horizon();
  let tx;
  try {
    tx = await server.transactions().transaction(txHash).call();
  } catch {
    return { ok: false, reason: 'transaction not found on Horizon' };
  }
  const ops = await server.operations().forTransaction(txHash).call();
  return checkPayment(tx, ops.records, invoice);
}
