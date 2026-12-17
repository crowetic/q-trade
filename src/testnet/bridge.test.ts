import { afterEach, expect, it, vi } from "vitest";
import { genesis, readNode, readWallet, xmr } from "./bridge";

const node = { isTestNet: true, moneroNetwork: "stagenet", testnetGenesisSignature: genesis, buildVersion: "fixture" };
const status = { height: 1544, numberOfConnections: 3, isSynchronizing: false };
const wallet = { network: "stagenet", initialized: true, daemonHeight: 100, walletHeight: 99,
  syncing: true, synced: false, address: "5" + "A".repeat(94), transactions: [], pending: null,
  balanceAtomic: "9007199254740993", unlockedBalanceAtomic: "1" };

afterEach(() => vi.unstubAllGlobals());

it.each([{ isTestNet: false }, { isTestNet: "true" }, { moneroNetwork: "mainnet" },
  { testnetGenesisSignature: undefined }, { testnetGenesisSignature: "wrong" }])("blocks mismatched networks %o", async wrong => {
  const request = vi.fn().mockResolvedValue({ ...node, ...wrong });
  vi.stubGlobal("qortalRequestWithTimeout", request);
  await expect(readWallet()).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toEqual({ action: "GET_NODE_INFO" });
});

it("does not request a wallet to read node status", async () => {
  const request = vi.fn().mockResolvedValueOnce(node).mockResolvedValueOnce(status).mockResolvedValueOnce(node);
  vi.stubGlobal("qortalRequest", request);
  expect(await readNode()).toEqual({ build: "fixture", block: 1544, peers: 3, syncing: false });
  expect(request.mock.calls.map(([arg]) => arg.action)).toEqual(["GET_NODE_INFO", "GET_NODE_STATUS", "GET_NODE_INFO"]);
});

it("discards wallet responses after a chain switch", async () => {
  vi.stubGlobal("qortalRequest", vi.fn().mockResolvedValueOnce(node).mockResolvedValueOnce(wallet)
    .mockResolvedValueOnce({ ...node, isTestNet: false }));
  await expect(readWallet()).rejects.toThrow();
});

it("initializes only on explicit request and retains atomic units", async () => {
  const request = vi.fn(({ action }) => Promise.resolve(action === "GET_NODE_INFO" ? node : wallet));
  vi.stubGlobal("qortalRequest", request);
  expect(await readWallet()).toMatchObject({ total: "9007.199254740993", available: "0.000000000001", synced: false });
  expect(request.mock.calls[1][0]).toEqual({ action: "GET_USER_WALLET_INFO", coin: "XMR" });
  await readWallet(0);
  expect(request.mock.calls[4][0]).toEqual({ action: "GET_USER_WALLET_INFO", coin: "XMR", initialize: true, restoreHeight: 0 });
  await expect(readWallet(-1)).rejects.toThrow();
  expect(() => xmr(1)).toThrow();
  expect(() => xmr("1.0")).toThrow();
});

it("rejects a non-stagenet wallet even on the right Core", async () => {
  vi.stubGlobal("qortalRequest", vi.fn().mockResolvedValueOnce(node)
    .mockResolvedValueOnce({ ...wallet, network: "mainnet" }).mockResolvedValueOnce(node));
  await expect(readWallet()).rejects.toThrow();
});
