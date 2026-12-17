// Public routing hint only. A remote Core can misreport its identity.
// Hub independently checks the local wallet context and obtains permission.
export const genesis = "HfwvR77ewwFjmfkwokaNRwnDCjbAeL1dzW4tSojsfY83eNZJ1gS7ERYJcckZ9azG8zZFhE6AdGwdTrLQiMh6ahVFi7Z9u4GPoztzDnEciEwC9RtZGZE8BqnDkXsp7A2DQ7RMEiX46uvANGHPCQ2jH2GysV87g1sCRA6FUJaiJPnPWpv";

function request(options: QortalRequestOptions, timeout = 10000) {
  if (typeof qortalRequestWithTimeout === "function") return qortalRequestWithTimeout(options, timeout);
  if (typeof qortalRequest === "function") return qortalRequest(options);
  throw Error("Open this app in Qortal Hub.");
}

function height(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw Error();
  return value;
}

export function xmr(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,20}$/.test(value)) throw Error();
  const digits = value.padStart(13, "0");
  return digits.slice(0, -12) + "." + digits.slice(-12);
}

async function identity() {
  const info = await request({ action: "GET_NODE_INFO" });
  if (info?.isTestNet !== true || info.moneroNetwork !== "stagenet" ||
      info.testnetGenesisSignature !== genesis || typeof info.buildVersion !== "string") throw Error();
  return info.buildVersion as string;
}

export async function readNode() {
  const build = await identity();
  const status = await request({ action: "GET_NODE_STATUS" });
  if (typeof status?.isSynchronizing !== "boolean" || await identity() !== build) throw Error();
  return { build, peers: height(status.numberOfConnections), block: height(status.height),
    syncing: status.isSynchronizing };
}

export async function readWallet(restoreHeight?: number) {
  const build = await identity();
  const options = { action: "GET_USER_WALLET_INFO", coin: "XMR",
    ...(restoreHeight === undefined ? {} : { initialize: true, restoreHeight: height(restoreHeight) }) };
  const wallet = await request(options, 120000);
  if (await identity() !== build || wallet?.network !== "stagenet" || wallet.error ||
      typeof wallet.initialized !== "boolean" || !Array.isArray(wallet.transactions)) throw Error();
  const daemon = height(wallet.daemonHeight);
  if (!wallet.initialized) return { initialized: false as const, daemon };
  if (!/^5[1-9A-HJ-NP-Za-km-z]{94}$/.test(wallet.address) || typeof wallet.address !== "string") throw Error();
  return { initialized: true as const, daemon, scanned: height(wallet.walletHeight),
    synced: wallet.synced === true && wallet.syncing === false,
    address: wallet.address as string, pending: !!wallet.pending,
    total: xmr(wallet.balanceAtomic), available: xmr(wallet.unlockedBalanceAtomic),
    transactions: wallet.transactions.slice(0, 8).map((tx: { txId: unknown, amountAtomic: unknown, incoming: unknown, confirmations: unknown }) => {
      if (typeof tx.txId !== "string" || !/^[a-f0-9]{64}$/.test(tx.txId) ||
          typeof tx.incoming !== "boolean") throw Error();
      return { id: tx.txId as string, incoming: tx.incoming as boolean,
        amount: xmr(tx.amountAtomic), confirmations: height(tx.confirmations) };
    }) };
}

type Command =
  | { leg: "request", seller: string, qort: string, xmr: string }
  | { leg: "lookup" | "deploy", ticket: string }
  | { leg: "inspect" | "fund" | "claim" | "refund" | "sweep", signature: string }
  | { leg: "authorize", signature: string, receipt: string };

function checked(value: unknown, pattern: RegExp) {
  if (typeof value !== "string" || !pattern.test(value)) throw Error("Invalid trade field");
  return value;
}

const address = /^Q[1-9A-HJ-NP-Za-km-z]{33}$/;
const ref = /^[1-9A-HJ-NP-Za-km-z]{86,88}$/;
const hash = /^(?!0{64}$)[0-9a-f]{64}$/;
const bid = /^qx1\|[0-9a-f.|]{550,696}$/;

function amounts(qort: unknown, xmr: unknown) {
  const q = checked(qort, /^(0|1)(\.\d{1,8})?$/);
  const x = checked(xmr, /^(0|1)(\.\d{1,12})?$/);
  if (+q <= 0 || +q > 1 || +x <= 0.01 || +x > 1) throw Error("Check amounts");
  return { qort: q, xmr: x };
}

function parseState(data: Record<string, unknown>) {
  const { phase, role, confirmed } = data;
  if ((phase !== "Locked" && phase !== "Authorized" && phase !== "Paid" && phase !== "Refunded") ||
      (role !== "buyer" && role !== "seller") || typeof confirmed !== "boolean") throw Error();
  const digits = checked(data.paid, /^\d{1,16}$/).padStart(9, "0");
  return {
    phase, role, confirmed, at: checked(data.at, /^A[1-9A-HJ-NP-Za-km-z]{33}$/),
    buyer: checked(data.buyer, address), seller: checked(data.seller, address),
    height: height(data.height), deadline: height(data.deadline), ...amounts(data.amount, data.xmr),
    paid: digits.slice(0, -8) + "." + digits.slice(-8),
    message: data.lastMessage == null ? "" : checked(data.lastMessage, ref),
    deposit: data.txId == null || data.txId === "0".repeat(64) ? "" : checked(data.txId, hash)
  };
}

export type Contract = ReturnType<typeof parseState>;

export async function myAddress() {
  const build = await identity();
  const account = await request({ action: "GET_USER_ACCOUNT" }, 120000);
  if (await identity() !== build || account?.error) throw Error();
  return checked(account?.address, address);
}

export async function trade(cmd: Command) {
  if (cmd.leg === "request") {
    checked(cmd.seller, address);
    amounts(cmd.qort, cmd.xmr);
  }
  if ("ticket" in cmd) checked(cmd.ticket, bid);
  if ("signature" in cmd) checked(cmd.signature, ref);
  if (cmd.leg === "authorize") checked(cmd.receipt, hash);
  const node = await readNode();
  if (node.syncing || node.block <= 1 || !node.peers) throw Error("Wait for synchronization");
  const options = { ...cmd, action: "TESTNET_XMR_TRADE" };
  const response = await request(options, 600000);
  if (await identity() !== node.build || !response || response.error) throw Error();
  switch (cmd.leg) {
    case "request": return { kind: "request" as const, ticket: checked(response.request, bid) };
    case "inspect": return { kind: "inspect" as const, state: parseState(response) };
    case "lookup": return { kind: "lookup" as const,
      signature: response.signature == null ? "" : checked(response.signature, ref),
      receipt: response.receipt == null ? "" : checked(response.receipt, hash) };
    case "fund": return { kind: "fund" as const, receipt: checked(response.receipt, hash) };
    case "sweep": return { kind: "sweep" as const, sweep: checked(response.sweep, hash),
      confirmed: response.confirmed === true };
    default: return { kind: cmd.leg, signature: checked(response.signature, ref) };
  }
}

export function available(s: Contract) {
  const left = s.deadline - s.height;
  const buyer = s.role === "buyer";
  const locked = s.phase === "Locked";
  const ready = s.phase === "Authorized";
  return {
    fund: s.confirmed && buyer && locked && !s.deposit && left > 120,
    authorize: s.confirmed && !buyer && locked && left > 60,
    claim: s.confirmed && buyer && ready && left > 20,
    refund: s.confirmed && !buyer && (locked || (ready && left <= 0)),
    sweep: s.confirmed && (buyer ? s.phase === "Refunded" : s.phase === "Paid")
  };
}

export type MarketCommand =
  | { leg: "sell", qort: string, xmr: string }
  | { leg: "buy" | "cancel", signature: string }
  | { leg: "jobs" }
  | { leg: "orders", offset: number };

function orderFields(item: Record<string, unknown>) {
  return {
    ...amounts(item.qort, item.xmr),
    at: checked(item.at, /^A[1-9A-HJ-NP-Za-km-z]{33}$/),
    signature: checked(item.signature, ref),
    seller: checked(item.seller, address),
    deadline: height(item.deadline)
  };
}

export type Order = ReturnType<typeof orderFields>;
export type Job = Order & { stage: string, role: "seller" | "buyer" };

export async function market(cmd: MarketCommand) {
  if ("signature" in cmd) checked(cmd.signature, ref);
  if (cmd.leg === "sell") amounts(cmd.qort, cmd.xmr);
  if (cmd.leg === "orders" && height(cmd.offset) > 1000000) throw Error();
  const node = await readNode();
  if (node.syncing || node.block <= 1 || !node.peers) throw Error();
  const leg = cmd.leg === "sell" || cmd.leg === "buy" ? cmd.leg + "V3" : cmd.leg;
  const args = { ...cmd, leg, action: "TESTNET_XMR_TRADE" };
  const data = await request(args, cmd.leg === "orders" ? 20000 : 600000);
  if (!data || data.error || await identity() !== node.build) throw Error();
  if (cmd.leg === "orders") {
    if (data.market !== 3 || !Array.isArray(data.orders) || data.orders.length > 25) throw Error();
    const next = data.next == null ? null : height(data.next);
    if (next !== null && next !== cmd.offset + 25) throw Error();
    const orders: Order[] = data.orders.map(item => {
      const row = orderFields(item);
      if (item.market !== 3 || item.mode !== 4 || height(item.deployed) < 1 ||
          height(item.height) - item.deployed < 2 || row.deadline - item.height <= 150) throw Error();
      return row;
    });
    return { kind: "orders" as const, orders, next };
  }
  if (cmd.leg === "jobs") {
    const account = checked(data.account, address);
    if (!Array.isArray(data.jobs)) throw Error();
    const jobs: Job[] = data.jobs.map(item => {
      const row = orderFields(item);
      if (item.role !== (row.seller === account ? "seller" : "buyer")) throw Error();
      return { ...row, role: item.role, stage: checked(item.stage, /^[^\r\n]{1,110}$/) };
    });
    return { kind: "jobs" as const, jobs, account };
  }
  return { kind: cmd.leg, signature: checked(data.signature, ref) };
}
