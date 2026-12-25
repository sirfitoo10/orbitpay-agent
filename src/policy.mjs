// Spending policy for the OrbitPay agent. Pure logic, no I/O — unit tested.
//
// The policy is the safety core of OrbitPay: an autonomous agent holds a
// Stellar keypair and pays HTTP 402 invoices on its own, so every payment
// must pass these checks before a transaction is even built.

export const DEFAULT_POLICY = {
  // Hard cap for any single payment, in XLM.
  perCallCapXlm: 5,
  // Hard cap for total spend inside a rolling 24h window, in XLM.
  dailyCapXlm: 20,
  // Payments at or below this amount are auto-approved; above it the agent
  // refuses and asks a human (in this demo: refuses and explains).
  autoApproveUnderXlm: 2,
  // Merchant Stellar accounts the agent is allowed to pay. Empty = deny all.
  allowlistedMerchants: [],
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Decide whether the agent may pay `amountXlm` to `payTo`.
 * `ledger` is the agent's payment history: [{ amountXlm, at (epoch ms), txHash }].
 * Returns { allowed: true } or { allowed: false, reason }.
 */
export function evaluatePolicy(policy, ledger, { amountXlm, payTo }, now = Date.now()) {
  const amount = Number(amountXlm);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { allowed: false, reason: `invalid amount: ${amountXlm}` };
  }
  if (!policy.allowlistedMerchants.includes(payTo)) {
    return { allowed: false, reason: `merchant ${payTo} is not on the allowlist` };
  }
  if (amount > policy.perCallCapXlm) {
    return {
      allowed: false,
      reason: `amount ${amount} XLM exceeds per-call cap ${policy.perCallCapXlm} XLM`,
    };
  }
  if (amount > policy.autoApproveUnderXlm) {
    return {
      allowed: false,
      reason: `amount ${amount} XLM exceeds auto-approve threshold ${policy.autoApproveUnderXlm} XLM; human approval required`,
    };
  }
  const spent24h = ledger
    .filter((e) => now - e.at < DAY_MS)
    .reduce((sum, e) => sum + Number(e.amountXlm), 0);
  if (spent24h + amount > policy.dailyCapXlm) {
    return {
      allowed: false,
      reason: `daily cap would be exceeded: spent ${spent24h.toFixed(4)} XLM in last 24h, cap ${policy.dailyCapXlm} XLM`,
    };
  }
  return { allowed: true, spent24h };
}
