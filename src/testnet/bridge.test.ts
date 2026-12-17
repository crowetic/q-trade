import { afterEach, expect, it, vi } from "vitest";
import { available, trade, genesis, readNode, readWallet, xmr } from "./bridge";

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

const signature = "3".repeat(88);
const receipt = "a".repeat(64);
const state = { height: 40, deadline: 240, at: "A".repeat(34), role: "buyer", phase: "Locked",
  amount: "0.1", xmr: "0.05", confirmed: true, paid: "0", seller: "Q".repeat(34), buyer: "Q"+"A".repeat(33) };

it("checks the network before and after an explicit trade request", async () => {
  const request = vi.fn().mockResolvedValueOnce(node).mockResolvedValueOnce(status).mockResolvedValueOnce(node)
    .mockResolvedValueOnce({ signature }).mockResolvedValueOnce({ ...node, isTestNet: false });
  vi.stubGlobal("qortalRequestWithTimeout", request);
  await expect(trade({ leg: "authorize", signature, receipt })).rejects.toThrow();
  expect(request.mock.calls[3]).toEqual([{ action: "TESTNET_XMR_TRADE", leg: "authorize", signature, receipt }, 600000]);
});

it.each([{ ...status, numberOfConnections: 0 }, { ...status, height: 1 }, { ...status, isSynchronizing: true }])(
  "cannot initiate settlement on an unready node", async value => {
    const request = vi.fn().mockResolvedValueOnce(node).mockResolvedValueOnce(value).mockResolvedValueOnce(node);
    vi.stubGlobal("qortalRequest", request);
    await expect(trade({ leg: "fund", signature })).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(3);
  });

it("checks references and caps before calling Hub", async () => {
  const request = vi.fn();
  vi.stubGlobal("qortalRequest", request);
  for (const xmr of ["0.01", "1.000000000001", "5e-2", "0.0100000000001"])
    await expect(trade({ leg: "request", seller: state.seller, qort: "1", xmr })).rejects.toThrow();
  await expect(trade({ leg: "authorize", signature, receipt: "0".repeat(64) })).rejects.toThrow();
  await expect(trade({ leg: "inspect", signature: receipt })).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});

it("limits actions by role, chain state and exact deadline margins", async () => {
  vi.stubGlobal("qortalRequest", vi.fn(({ action }) => Promise.resolve(
    action === "GET_NODE_INFO" ? node : action === "GET_NODE_STATUS" ? status : state)));
  const result = await trade({ leg: "inspect", signature });
  if (result.kind !== "inspect") throw Error();
  const buyer = result.state;
  const seller = { ...buyer, role: "seller" };
  expect(available(buyer)).toEqual({ fund: true, authorize: false, refund: false, claim: false, sweep: false });
  expect(available({ ...buyer, height: 120 }).fund).toBe(false);
  expect(available({ ...buyer, deposit: receipt }).fund).toBe(false);
  expect(available(seller)).toMatchObject({ authorize: true, refund: true, fund: false });
  expect(available({ ...seller, message: signature })).toMatchObject({ authorize: true, refund: true });
  expect(available({ ...buyer, phase: "Authorized", message: signature }).claim).toBe(true);
  expect(available({ ...seller, height: 180 }).authorize).toBe(false);
  expect(available({ ...seller, phase: "Authorized" }).refund).toBe(false);
  expect(available({ ...seller, phase: "Authorized", height: 240 }).refund).toBe(true);
  expect(available({ ...buyer, phase: "Authorized", height: 219 }).claim).toBe(true);
  expect(available({ ...buyer, phase: "Authorized", height: 220 }).claim).toBe(false);
  expect(available({ ...buyer, phase: "Refunded" }).sweep).toBe(true);
  expect(available({ ...buyer, phase: "Paid" }).sweep).toBe(false);
  expect(available({ ...seller, phase: "Paid" }).sweep).toBe(true);
  expect(Object.values(available({ ...seller, confirmed: false }))).not.toContain(true);
});
