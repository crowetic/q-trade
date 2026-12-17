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
