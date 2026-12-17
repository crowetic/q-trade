import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import { genesis } from "../../src/testnet/bridge";

it("loads the compiled testnet entry with no trading or background wallet calls", async () => {
  const html = readFileSync("dist-testnet/index.html", "utf8");
  expect(html).toContain("Q-Trade · Testnet");
  expect(html).not.toContain("./assets/");
  const entry = resolve("dist-testnet/tradefiles", html.match(/src="\.\/tradefiles\/([^"]+\.js)"/)[1]);
  for (const file of readdirSync("dist-testnet/tradefiles").filter(name => name.endsWith(".js")))
    expect(readFileSync(resolve("dist-testnet/tradefiles", file), "utf8")).not.toMatch(/SEND_COIN|CREATE_TRADE|TRADE_BOT|PIRATECHAIN|PRIVATE_KEY/);
  const request = vi.fn(async ({ action }) => {
    if (action === "GET_NODE_INFO") return { isTestNet: true, moneroNetwork: "stagenet",
      testnetGenesisSignature: genesis, buildVersion: "test-build" };
    if (action === "GET_NODE_STATUS") return { numberOfConnections: 2, height: 345, isSynchronizing: false };
    if (action === "GET_USER_WALLET_INFO") return { network: "stagenet", initialized: false, daemonHeight: 100, transactions: [] };
    throw Error("Unexpected request");
  });
  vi.stubGlobal("qortalRequestWithTimeout", request);
  document.body.innerHTML = '<div id="root"></div>';
  await import(/* @vite-ignore */ entry);
  await vi.waitFor(() => expect(document.body.textContent).toContain("test-build"));
  expect(request.mock.calls.map(([arg]) => arg.action)).toEqual(["GET_NODE_INFO", "GET_NODE_STATUS", "GET_NODE_INFO"]);
  document.querySelector("button").click();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Restore height"));
  expect(request.mock.calls[4][0]).toEqual({ action: "GET_USER_WALLET_INFO", coin: "XMR" });
  vi.unstubAllGlobals();
});
