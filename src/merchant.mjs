// OrbitPay merchant: an HTTP API that charges per call using the x402 pattern,
// settled in XLM on Stellar.
//
// Flow:
//   1. Client requests a paid resource without payment proof.
//   2. Merchant replies 402 Payment Required with an invoice: price, Stellar
//      destination, and a one-time nonce the payment must carry as its memo.
//   3. Client pays on Stellar and retries with header `X-Payment: <txHash>`.
//   4. Merchant verifies the tx on Horizon (destination, amount, memo nonce,
//      freshness), rejects replays of the same tx hash, and serves the resource.
import http from 'node:http';
import { newNonce, verifyPaymentOnHorizon } from './stellar.mjs';

// Paid catalogue. Prices in XLM. The "deep-report" tier is deliberately priced
// above a typical agent auto-approve threshold to demonstrate policy refusal.
export const CATALOGUE = {
  '/api/insight': { priceXlm: '0.5', description: 'One AI market-insight call (demo data)' },
  '/api/deep-report': { priceXlm: '50', description: 'Deep research report (demo data)' },
};

export function createMerchant({ merchantPublicKey, verify = verifyPaymentOnHorizon } = {}) {
  if (!merchantPublicKey) throw new Error('merchantPublicKey is required');
  const pendingInvoices = new Map(); // nonce -> { path, priceXlm, issuedAt }
  const usedTxHashes = new Set(); // replay protection
  const sales = [];

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body, null, 2));
    };

    if (url.pathname === '/') {
      return send(200, {
        service: 'OrbitPay merchant (Stellar testnet)',
        paidEndpoints: CATALOGUE,
        payTo: merchantPublicKey,
        sales: sales.length,
      });
    }

    const item = CATALOGUE[url.pathname];
    if (!item) return send(404, { error: 'not found' });

    const txHash = req.headers['x-payment'];
    if (!txHash) {
      const nonce = newNonce();
      pendingInvoices.set(nonce, { path: url.pathname, priceXlm: item.priceXlm, issuedAt: Date.now() });
      return send(402, {
        x402Version: 1,
        error: 'Payment Required',
        accepts: [
          {
            scheme: 'exact',
            network: 'stellar-testnet',
            asset: 'XLM',
            amount: item.priceXlm,
            payTo: merchantPublicKey,
            memo: nonce,
            resource: url.pathname,
            description: item.description,
          },
        ],
      });
    }

    if (usedTxHashes.has(txHash)) {
      return send(409, { error: 'payment already redeemed (replay rejected)', txHash });
    }

    // The invoice is identified by the memo nonce inside the payment itself,
    // so verify against every outstanding invoice for this resource.
    const candidates = [...pendingInvoices.entries()].filter(([, inv]) => inv.path === url.pathname);
    if (candidates.length === 0) {
      return send(402, { error: 'no outstanding invoice for this resource; request without X-Payment first' });
    }
    let lastReason = 'no matching invoice';
    for (const [nonce, inv] of candidates) {
      const result = await verify(txHash, { payTo: merchantPublicKey, amountXlm: inv.priceXlm, nonce });
      if (result.ok) {
        pendingInvoices.delete(nonce);
        usedTxHashes.add(txHash);
        sales.push({ path: url.pathname, txHash, paidXlm: result.paidXlm, from: result.from, at: new Date().toISOString() });
        return send(200, {
          resource: url.pathname,
          paidXlm: result.paidXlm,
          txHash,
          data: demoPayload(url.pathname),
        });
      }
      lastReason = result.reason;
    }
    return send(402, { error: `payment verification failed: ${lastReason}`, txHash });
  });

  return { server, sales, usedTxHashes };
}

function demoPayload(path) {
  // Clearly-labelled demo data: the product being sold here is the payment
  // rail, not the payload. A real deployment would put an inference call,
  // dataset query, or any metered API behind the same 402 gate.
  if (path === '/api/insight') {
    return { insight: 'DEMO: agent-payment volume on Stellar is the metric to watch this cycle.', confidence: 0.62 };
  }
  return { report: 'DEMO deep report body.' };
}
