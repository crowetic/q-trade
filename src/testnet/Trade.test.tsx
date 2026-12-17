import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Trade } from "./Trade";
import { genesis } from "./bridge";

const seller = "Q" + "S".repeat(33);
const signature = "2".repeat(88);
const receipt = "a".repeat(64);
const ticket = "qx1|" + "e".repeat(640);
const at = { phase: "Locked", role: "buyer", confirmed: true, at: "A".repeat(34),
  deadline: 300, height: 100, paid: "0", buyer: "Q".repeat(34), seller, amount: "0.1", xmr: "0.05" };

function setup(onTrade: (cmd: Record<string, string>) => unknown, recoveryOnly = false) {
  const calls = vi.fn(onTrade);
  vi.stubGlobal("qortalRequestWithTimeout", vi.fn(async cmd => {
    if (cmd.action === "GET_NODE_INFO") return { isTestNet: true, moneroNetwork: "stagenet",
      testnetGenesisSignature: genesis, buildVersion: "fixture" };
    if (cmd.action === "GET_NODE_STATUS") return { height: at.height, isSynchronizing: false, numberOfConnections: 2 };
    if (cmd.action === "TESTNET_XMR_TRADE") return calls(cmd);
    throw Error();
  }));
  const view = render(<Trade online recoveryOnly={recoveryOnly} />);
  return { calls, view };
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("keeps the deployment reference separate from messages and never auto-funds", async () => {
  let authorized = false;
  const { calls, view } = setup(cmd => {
    if (cmd.leg === "request") return { request: ticket };
    if (cmd.leg === "inspect") return authorized ? { ...at, phase: "Authorized", txId: receipt } : at;
    if (cmd.leg === "fund") return { receipt };
    if (cmd.leg === "claim") return { signature: "4".repeat(88) };
    throw Error();
  });
  expect(calls).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Seller’s/), { target: { value: seller } });
  fireEvent.click(screen.getByText("Sign request in Hub"));
  await screen.findByDisplayValue(ticket);
  expect(calls.mock.calls[0][0]).toEqual({ leg: "request", seller, qort: "0.1", xmr: "0.05", action: "TESTNET_XMR_TRADE" });
  fireEvent.change(screen.getByLabelText("Deployment signature"), { target: { value: signature } });
  fireEvent.click(screen.getByText("Inspect AT in Hub"));
  const fund = await screen.findByText(/Fund joint output/);
  expect(calls).toHaveBeenCalledTimes(2);
  fireEvent.click(fund);
  await screen.findByDisplayValue(receipt);
  view.rerender(<Trade online={false} />);
  expect(screen.queryByText(/Fund joint output/)).toBeNull();
  view.rerender(<Trade online />);
  authorized = true;
  fireEvent.click(screen.getByText("Inspect AT in Hub"));
  fireEvent.click(await screen.findByText(/Claim QORT/));
  await screen.findByText(/Message submitted/);
  expect(screen.getByDisplayValue(signature)).toBeTruthy();
  expect(calls.mock.calls.map(([c]) => c.leg)).toEqual(["request", "inspect", "fund", "inspect", "claim"]);
});

it("recovers the seller reference and requires the deposit ID to retry authorization", async () => {
  const { calls } = setup(cmd => {
    if (cmd.leg === "lookup") return { signature, receipt: null };
    if (cmd.leg === "inspect") return { ...at, role: "seller", lastMessage: "6".repeat(88) };
    if (cmd.leg === "authorize") return { signature: "6".repeat(88) };
    throw Error();
  });
  fireEvent.change(screen.getByLabelText(/Signed buyer/), { target: { value: ticket } });
  fireEvent.click(screen.getByText("Check saved references"));
  await screen.findByDisplayValue(signature);
  fireEvent.click(screen.getByText("Inspect AT in Hub"));
  const button = await screen.findByText(/Retry same authorization/);
  expect(screen.queryByText(/Cancel or refund/)).toBeNull();
  expect(screen.getByText(/Retry same cancellation/)).toBeTruthy();
  expect((button as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Funding transaction ID"), { target: { value: receipt } });
  fireEvent.click(button);
  await screen.findByText(/Message submitted/);
  expect(calls.mock.calls[2][0]).toEqual({ action: "TESTNET_XMR_TRADE", leg: "authorize", receipt, signature });
});

it("keeps old references recoverable without offering a new deployment or payment", async () => {
  setup(cmd => {
    if (cmd.leg === "lookup") return { signature, receipt: null };
    if (cmd.leg === "inspect") return at;
    throw Error();
  }, true);
  expect(screen.queryByText(/Sign request/)).toBeNull();
  expect(screen.queryByText(/Deploy AT/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/Signed buyer/), { target: { value: ticket } });
  fireEvent.click(screen.getByText("Check saved references"));
  await screen.findByDisplayValue(signature);
  fireEvent.click(screen.getByText("Inspect AT in Hub"));
  await screen.findByText("Locked");
  expect(screen.queryByText(/Fund joint output/)).toBeNull();
});
