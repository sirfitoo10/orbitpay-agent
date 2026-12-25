// OrbitPay end-to-end demo on Stellar testnet. One command: `npm run demo`.
//
//   1. Starts the merchant API locally.
//   2. Agent buys /api/insight (0.5 XLM): 402 -> policy OK -> pays -> resource.
//   3. Agent tries /api/deep-report (50 XLM): policy REFUSES, no payment sent.
//   4. Replay attack: reusing the first tx hash is rejected by the merchant.
//   5. Prints the agent payment ledger with explorer links.
//
// Keys: reads .testnet-keys.json (gitignored) if present, else generates fresh
// testnet keypairs and funds them via Friendbot. Testnet only — no real funds.
import fs from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { createMerchant } from './src/merchant.mjs';
import { OrbitPayAgent } from './src/agent.mjs';
import { DEFAULT_POLICY } from './src/policy.mjs';
import { EXPLORER_TX, horizon } from './src/stellar.mjs';

const KEYS_FILE = new URL('./.testnet-keys.json', import.meta.url);

async function loadOrCreateKeys() {
  if (fs.existsSync(KEYS_FILE)) {
    const k = JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8'));
    return { agent: Keypair.fromSecret(k.agent), merchant: Keypair.fromSecret(k.merchant) };
  }
  const agent = Keypair.random();
  const merchant = Keypair.random();
  fs.writeFileSync(KEYS_FILE, JSON.stringify({ agent: agent.secret(), merchant: merchant.secret() }), { mode: 0o600 });
  return { agent, merchant };
}

async function ensureFunded(kp) {
  try {
    await horizon().loadAccount(kp.publicKey());
  } catch {
    const r = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
    if (!r.ok) throw new Error(`Friendbot funding failed for ${kp.publicKey()}: ${r.status}`);
  }
}

const { agent: agentKp, merchant: merchantKp } = await loadOrCreateKeys();
await ensureFunded(agentKp);
await ensureFunded(merchantKp);
console.log('OrbitPay Agent — Stellar testnet demo');
console.log(`agent account:    ${agentKp.publicKey()}`);
console.log(`merchant account: ${merchantKp.publicKey()}`);

const { server } = createMerchant({ merchantPublicKey: merchantKp.publicKey() });
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
console.log(`merchant API:     ${base}\n`);

const agent = new OrbitPayAgent({
  secret: agentKp.secret(),
  policy: { ...DEFAULT_POLICY, allowlistedMerchants: [merchantKp.publicKey()] },
});

console.log('[1] Agent buys /api/insight (0.5 XLM)');
const bought = await agent.buy(`${base}/api/insight`);
console.log(`  result: HTTP ${bought.status}`, JSON.stringify(bought.body?.data ?? bought.body));

console.log('\n[2] Agent tries /api/deep-report (50 XLM, above policy caps)');
const refused = await agent.buy(`${base}/api/deep-report`);
console.log(`  result: ${refused.refused ? 'REFUSED by policy, no transaction sent' : `HTTP ${refused.status}`}`);

console.log('\n[3] Replay attack: reuse the first payment tx hash');
const replay = await fetch(`${base}/api/insight`, { headers: { 'x-payment': bought.txHash } });
console.log(`  result: HTTP ${replay.status}`, JSON.stringify(await replay.json()));

console.log('\nAgent payment ledger:');
for (const e of agent.ledger) {
  console.log(`  ${e.amountXlm} XLM  ${e.resource}  ${EXPLORER_TX(e.txHash)}`);
}

server.close();
const ok = bought.status === 200 && refused.refused === true && replay.status === 409;
console.log(ok ? '\nDEMO OK: paid call, policy refusal, and replay rejection all verified.' : '\nDEMO FAILED');
process.exit(ok ? 0 : 1);
