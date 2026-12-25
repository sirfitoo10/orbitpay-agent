// OrbitPay agent client: buys paid API calls autonomously, gated by policy.
//
// On HTTP 402 the agent reads the invoice, runs it through the spending
// policy, and only then signs a Stellar payment. Policy refusal is a
// first-class outcome: the agent explains why and does not pay.
import { evaluatePolicy } from './policy.mjs';
import { payInvoice, EXPLORER_TX } from './stellar.mjs';

export class OrbitPayAgent {
  constructor({ secret, policy, ledger = [], pay = payInvoice, log = console.log }) {
    this.secret = secret;
    this.policy = policy;
    this.ledger = ledger; // [{ amountXlm, at, txHash, resource }]
    this.pay = pay;
    this.log = log;
  }

  /** GET a (possibly paid) resource. Returns { status, body, paid?, refused? }. */
  async buy(url) {
    const first = await fetch(url);
    if (first.status !== 402) {
      return { status: first.status, body: await first.json().catch(() => null) };
    }
    const invoiceBody = await first.json();
    const invoice = invoiceBody.accepts?.[0];
    if (!invoice) throw new Error('402 response without an accepts[] invoice');

    this.log(`  invoice: ${invoice.amount} ${invoice.asset} -> ${invoice.payTo} memo=${invoice.memo}`);
    const decision = evaluatePolicy(this.policy, this.ledger, {
      amountXlm: invoice.amount,
      payTo: invoice.payTo,
    });
    if (!decision.allowed) {
      this.log(`  POLICY REFUSAL: ${decision.reason}`);
      return { status: 402, refused: true, reason: decision.reason, invoice };
    }

    const txHash = await this.pay({
      secret: this.secret,
      payTo: invoice.payTo,
      amountXlm: invoice.amount,
      nonce: invoice.memo,
    });
    this.ledger.push({ amountXlm: Number(invoice.amount), at: Date.now(), txHash, resource: invoice.resource });
    this.log(`  paid ${invoice.amount} XLM tx=${txHash}`);
    this.log(`  explorer: ${EXPLORER_TX(txHash)}`);

    // Horizon indexing can lag a beat behind submit; retry verification briefly.
    for (let attempt = 0; attempt < 5; attempt++) {
      const retry = await fetch(url, { headers: { 'x-payment': txHash } });
      const body = await retry.json().catch(() => null);
      if (retry.status === 200) return { status: 200, body, txHash, invoice };
      if (attempt < 4) await new Promise((r) => setTimeout(r, 2000));
      else return { status: retry.status, body, txHash, invoice };
    }
  }
}
