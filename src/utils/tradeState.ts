/** Store only a node origin, never an endpoint query containing an API key. */
export function nodeIdentity(node: unknown): string {
  const value = node as { url?: string; domain?: string; port?: string };
  const text = typeof node === "string" ? node : value?.url || (value?.domain ? `${value.domain}${value.port ? ":" + value.port : ""}` : window.location.origin);
  if (/^https?:\/\//i.test(text) || text.startsWith("/")) {
    try { return new URL(text, window.location.origin).origin; } catch { return "unknown-node"; }
  }
  return text.split(/[?#]/)[0].replace(/\/$/, "");
}

export interface TradeBotState {
  creatorAddress: string;
  atAddress: string;
  tradeNativeAddress: string;
  tradeState: string;
  foreignBlockchain?: string;
  foreignRefundConfirmed?: boolean;
  [key: string]: unknown;
}

export const activeBotStatus = (state: string, confirmed?: boolean): string | null => state === "ALICE_REFUNDED" && confirmed === false ? "REFUNDING" : ({
  BOB_WAITING_FOR_AT_CONFIRM: "PENDING", BOB_WAITING_FOR_MESSAGE: "LISTED",
  BOB_WAITING_FOR_AT_REDEEM: "TRADING", ALICE_WAITING_FOR_FUNDING: "BUYING",
  ALICE_WAITING_FOR_AT_LOCK: "BUYING", ALICE_REFUNDING_A: "REFUNDING",
}[state] ?? null);

export function mergeBotStates(previous: TradeBotState[], incoming: TradeBotState[], account: string) {
  const states = new Map(previous.filter(row => row.creatorAddress === account).map(row => [row.tradeNativeAddress, row]));
  for (const row of incoming) {
    if (row.creatorAddress === account && row.tradeNativeAddress) states.set(row.tradeNativeAddress, row);
  }
  return [...states.values()];
}

export interface RecoveryRecord {
  recordId: string;
  attemptId: string;
  qortalAtAddress: string;
  qortAddress: string;
  node?: unknown;
  status: string;
  createdAt: number;
  updatedAt: number;
  tradeInfo?: Record<string, unknown>;
  tradeNativeAddress?: string;
  foreignBlockchain?: string;
  [key: string]: unknown;
}

export function reconcileTrade(record: RecoveryRecord, info: Record<string, unknown>, bots: TradeBotState[]) {
  if (record.status === "other-account") return { ...record, tradeInfo: info };
  const sameNode = !record.submittedNode || nodeIdentity(record.submittedNode) === nodeIdentity(window.location.origin);
  let attempts = (sameNode ? bots : []).filter(bot => bot.creatorAddress === record.qortAddress && bot.atAddress === record.qortalAtAddress
    && bot.tradeState.startsWith("ALICE_") && (!record.tradeNativeAddress || bot.tradeNativeAddress === record.tradeNativeAddress));
  const known = record.knownTradeAddresses;
  if (!record.tradeNativeAddress && Array.isArray(known)) {
    const created = attempts.filter(bot => !known.includes(bot.tradeNativeAddress));
    if (created.length === 1) { record = { ...record, tradeNativeAddress: created[0].tradeNativeAddress }; attempts = created; }
  }
  const isPirate = record.foreignBlockchain === "PIRATECHAIN" || info.foreignBlockchain === "PIRATECHAIN" || attempts.some(bot => bot.foreignBlockchain === "PIRATECHAIN");
  const mine = info.qortalPartnerReceivingAddress === record.qortAddress;
  const taken = !!info.qortalPartnerReceivingAddress && !mine;
  let status = record.status;
  if (attempts.some(bot => bot.tradeState === "ALICE_REFUNDING_A")) status = "refunding";
  else if (attempts.length && attempts.every(bot => bot.tradeState === "ALICE_REFUNDED"))
    status = !isPirate || attempts.every(bot => bot.foreignRefundConfirmed === true) ? "refunded" : "refund-pending";
  else if (attempts.length > 1 && !record.tradeNativeAddress) status = "recovery-required";
  else if (status === "refunded") status = !isPirate || record.foreignRefundConfirmed === true ? "refunded" : "refund-pending";
  else if (info.mode === "REDEEMED" && mine) status = "completed";
  else if (attempts.some(bot => bot.tradeState === "ALICE_WAITING_FOR_AT_LOCK" || bot.tradeState === "ALICE_WAITING_FOR_FUNDING")) status = "submitted";
  else if ((taken || info.mode === "REFUNDED" || info.mode === "CANCELLED") && !["refunded", "trade-failed"].includes(status)) status = "refund-pending";
  else if (info.mode === "TRADING" && mine) status = "trading";
  return { ...record, tradeInfo: info, status, foreignRefundConfirmed: status === "refunded", statusError: undefined };
}

export function submissionOutcome(response: unknown) {
  const res = response as { error?: unknown; callResponse?: unknown; extra?: { atAddresses?: string[]; status?: string; message?: string } };
  if (!res || res.error) throw new Error(String(res?.error || "No response received. Check pending orders before retrying."));
  if (!Array.isArray(res.extra?.atAddresses) || !res.extra.atAddresses.length)
    throw new Error("Unrecognized order response. Check pending orders before retrying.");
  const call = res.callResponse as { error?: unknown };
  const failed = res.callResponse === false || res.callResponse === "ERROR" || !!call?.error || res.extra.status === "trade-failed";
  return { failed, status: failed ? "trade-failed" : res.extra.status || (res.callResponse === true ? "trade-ongoing" : "message-sent"),
    message: res.extra.message || (failed ? "Order submission failed" : "Order submitted; awaiting settlement") };
}

export const errorMessage = (value: unknown) => {
  const error = value as { error?: unknown; message?: unknown };
  return String(error?.error || error?.message || "Request failed. Check order status before retrying.");
};
