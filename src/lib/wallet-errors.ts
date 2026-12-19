import { getBridgeError, isPolicyDenied } from "@cherrydotfun/miniapp-sdk";

export function walletErrorMessage(error: unknown): string {
  if (isPolicyDenied(error)) {
    const bridge = getBridgeError(error);
    const code = bridge?.policyCode;
    const policy = bridge?.policy;
    if (code === "TX_LIMIT") {
      const limit = policy?.perTxLimitUsd;
      return limit
        ? `Cherry stopped this payment because it is above the $${limit} per-transaction limit. Choose a smaller entry.`
        : "Cherry stopped this payment because it is above the per-transaction limit. Choose a smaller entry.";
    }
    if (code === "DAILY_LIMIT") {
      return "Daily limit reached for this wallet in CallDuel. Try again tomorrow.";
    }
    if (code === "FORBIDDEN_INSTRUCTION") {
      return "Cherry refused this transaction because it asks for something this app cannot request.";
    }
    if (code === "APP_PAUSED") {
      return "Cherry has paused wallet requests for CallDuel. Try again later.";
    }
    if (code === "SIMULATION_FAILED") {
      return "This transaction would fail on-chain. Go back and start the payment again.";
    }
    if (code === "PRICE_UNAVAILABLE") {
      return "Cherry could not price this payment. Try again shortly.";
    }
    return bridge?.reason || "Cherry stopped this payment.";
  }
  const bridge = getBridgeError(error);
  if (bridge?.code === "USER_REJECTED") return "You declined the payment. Nothing was sent.";
  if (bridge?.code === "PRECHECK_UNAVAILABLE") return "Cherry could not check this payment. Try again shortly.";
  if (bridge?.code === "WALLET_CHANGED" || bridge?.code === "NOT_A_SIGNER") {
    return "The paying wallet changed. Review the payment again for the new wallet.";
  }
  if (error instanceof Error && /failed to get balance|Access forbidden/i.test(error.message)) {
    return "The Solana balance check failed. Try the payment again shortly.";
  }
  if (error instanceof Error && error.message) return error.message;
  return "The payment did not go through.";
}
