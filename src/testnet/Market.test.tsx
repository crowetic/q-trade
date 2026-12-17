import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { genesis, market } from "./bridge";
import { Market } from "./Market";

const ref = "3".repeat(88);
const order = { market: 3, mode: 4, seller: "Q".repeat(34), signature: ref, at: "A".repeat(34),
  qort: "1", xmr: "0.05", deadline: 500, deployed: 21, height: 30 };

function setup(response: (request: Record<string, string>) => unknown) {
  const trade = vi.fn(response);
  vi.stubGlobal("qortalRequestWithTimeout", async cmd => {
    if (cmd.action === "GET_NODE_INFO") return { isTestNet: true, moneroNetwork: "stagenet",
      testnetGenesisSignature: genesis, buildVersion: "fixture" };
    if (cmd.action === "GET_NODE_STATUS") return { isSynchronizing: false, numberOfConnections: 3, height: 30 };
    if (cmd.action === "TESTNET_XMR_TRADE") return trade(cmd);
    throw Error();
  });
  return trade;
}

afterEach(() => { sessionStorage.clear(); cleanup(); vi.unstubAllGlobals(); });

it("follows a filtered empty page and sends only the selected deployment reference", async () => {
  const trade = setup(cmd => {
    if (cmd.leg === "orders") return cmd.offset ? { market: 3, orders: [order], next: null } : { market: 3, orders: [], next: 25 };
    return { signature: ref };
  });
  render(<Market online />);
  expect(trade).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Refresh sell orders"));
  fireEvent.click(await screen.findByText("More orders"));
  fireEvent.click(await screen.findByText("Bid for QORT"));
  await screen.findByText(/Submitted to Core/);
  expect(trade.mock.calls[2][0]).toEqual({ action: "TESTNET_XMR_TRADE", leg: "buyV3", signature: ref });
});

it("requires an explicit request for bot jobs and clears them when disconnected", async () => {
  const trade = setup(() => ({ account: order.seller, jobs: [{ ...order, role: "seller", stage: "Listed" }] }));
  const view = render(<Market online />);
  fireEvent.click(screen.getByText("My orders"));
  await screen.findByText("Cancel listing");
  expect(trade).toHaveBeenCalledTimes(1);
  view.rerender(<Market online={false} />);
  expect(screen.queryByText("Cancel listing")).toBeNull();
});

it("normalizes decimal terms and waits for Hub without repeating a submission", async () => {
  const trade = setup(() => { throw Error("Lost reply"); });
  render(<Market online />);
  fireEvent.change(screen.getByLabelText("Total XMR requested"), { target: { value: "0.0200" } });
  fireEvent.click(screen.getByText("Review listing in Hub"));
  await screen.findByText(/No confirmed result/);
  expect(trade).toHaveBeenCalledTimes(1);
  expect((screen.getByText("Review listing in Hub") as HTMLButtonElement).disabled).toBe(true);
  expect(trade.mock.calls[0][0]).toEqual({ action: "TESTNET_XMR_TRADE", leg: "sellV3", qort: "0.1", xmr: "0.02" });
});

it.each([{ market: 2 }, { market: 4 }, { mode: 0 }, { deadline: 180 }, { deployed: 29 }, { xmr: "0.01" }])("rejects stale or invalid listings %o", async invalid => {
  setup(() => ({ market: 3, orders: [{ ...order, ...invalid }] }));
  await expect(market({ leg: "orders", offset: 0 })).rejects.toThrow();
});

it("allows explicit retry of a pending cancellation only by deployment signature", async () => {
  const trade = setup(cmd => cmd.leg === "jobs"
    ? { account: order.seller, jobs: [{ ...order, role: "seller", stage: "Cancellation pending" }] }
    : { signature: ref });
  render(<Market online />);
  fireEvent.click(screen.getByText("My orders"));
  fireEvent.click(await screen.findByText("Retry same cancellation"));
  await screen.findByText(/Submitted to Core/);
  expect(trade.mock.calls[1][0]).toEqual({ action: "TESTNET_XMR_TRADE", leg: "cancel", signature: ref });
});

it("rejects even an empty book without reservation support", async () => {
  setup(() => ({ orders: [], next: null }));
  await expect(market({ leg: "orders", offset: 0 })).rejects.toThrow();
});
