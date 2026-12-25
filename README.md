# OrbitPay Agent

**x402-style pay-per-call payments for AI agents, settled in XLM on Stellar — gated by an enforceable spending policy.**

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) (Dec 2026).

## What it is

AI agents increasingly need to buy things on their own: an inference call, a dataset query, a metered API. The x402 pattern (HTTP `402 Payment Required` + on-chain settlement) is how that happens — but an agent holding a wallet with no limits is a liability. OrbitPay ports x402 to Stellar and adds the missing piece: a **spending policy the agent cannot exceed**.

Two components:

1. **Merchant API** (`src/merchant.mjs`) — an HTTP service that charges per call. Unpaid requests get `402` with an invoice (price, Stellar destination, one-time memo nonce). The client pays on Stellar and retries with the tx hash; the merchant verifies the payment on Horizon (destination, amount, memo nonce, freshness), rejects replays, and serves the resource.
2. **Agent client** (`src/agent.mjs` + `src/policy.mjs`) — holds a Stellar keypair and pays 402 invoices autonomously, but only inside its policy: per-call cap, rolling 24h cap, merchant allowlist, and an auto-approve threshold above which it refuses and asks a human. Refusal is a first-class, explained outcome — no transaction is ever built for a refused invoice.

## How to run

Requires Node.js ≥ 20. Testnet only; no real funds, no API keys.

```bash
npm install
npm run demo   # end-to-end demo on Stellar testnet
npm test       # unit tests (policy, payment verification, merchant flow)
```

`npm run demo` starts the merchant locally, funds fresh testnet accounts via Friendbot if needed (keys are cached in gitignored `.testnet-keys.json`), and runs three scenarios:

1. Agent buys `/api/insight` for 0.5 XLM — 402 → policy check → Stellar payment → resource served.
2. Agent tries `/api/deep-report` at 50 XLM — **policy refuses**, no transaction sent.
3. Replay attack with the first tx hash — merchant rejects with `409`.

## Verified on Stellar testnet

- Agent account: `GC6V4NCODWTF27WZ7E5QMUQT33QQVUIAL66EZWLGZM4IJZHJJCY4CHMB`
- Merchant account: `GAICYXEXTJD4BSXD4E72VMZUICF32JENBSIIOJHXCBEJDNPDTPBDAKDD`
- Pipeline proof payment (1 XLM): [`500e05e0…6a802`](https://stellar.expert/explorer/testnet/tx/500e05e0636cc7179d555f8e768d3b5afbce2fe36998fbcddaabd770ceb6a802)
- Demo paid call (0.5 XLM, memo `opay:7a932aaacee9`): [`b03f2435…24e4`](https://stellar.expert/explorer/testnet/tx/b03f24354d230c2917fba081063b91da3ac2b7ac0e4fa865188d34cd119e24e4)

## Honest scope

- The paid payloads are clearly-labelled demo data — the product is the payment rail and policy gate, not the content behind it. Any metered API (inference, data, compute) drops in behind the same 402 gate.
- Policy enforcement is currently client-side (agent process). The natural next step is moving the policy into a Soroban contract / smart-account signer so limits hold even if the agent process is compromised; that is designed but not yet implemented.
- Settlement asset is native XLM on testnet. The invoice format already carries `asset`/`network` fields for USDC/mainnet.

## Layout

```
src/policy.mjs    spending policy (pure logic, unit tested)
src/stellar.mjs   Stellar payment + Horizon verification
src/merchant.mjs  402 merchant API with replay protection
src/agent.mjs     policy-gated agent client
demo.mjs          one-command end-to-end demo
test/             node:test suite
```
