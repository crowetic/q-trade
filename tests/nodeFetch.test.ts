import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { nodeBases, PUBLIC_NODE, readFromNode } from "../src/utils/nodeFetch.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// What a node does with a request: answer, never answer ("hang"), send the
// headers and then stall the body ("hangBody"), or fail at the network level.
type Answer = Response | "hang" | "hangBody" | "networkError";

// Stands in for fetch(), the way a browser behaves: a request aborted through
// its signal rejects, and so does reading the body of an aborted response.
// Returns the URLs asked, in order.
const serve = (answers: Record<string, Answer>) => {
  const asked: string[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    asked.push(url);
    const signal = init?.signal;
    const aborted = () => new DOMException("The operation was aborted.", "AbortError");
    const answer = answers[url] ?? "networkError";
    if (answer === "hang") {
      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(aborted()));
      });
    }
    if (answer === "hangBody") {
      const body = new ReadableStream({
        start(controller) {
          signal?.addEventListener("abort", () => controller.error(aborted()));
        },
      });
      return new Response(body, { status: 200 });
    }
    if (answer === "networkError") throw new TypeError("Failed to fetch");
    return answer;
  }) as typeof fetch;
  return asked;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const TRADE = "/crosschain/trade/AXTo5eajMkciHwNoxat7kCT399Qiq2f7Yv";
const AT = "/at/AXTo5eajMkciHwNoxat7kCT399Qiq2f7Yv";
const LOCAL = { isUsingGateway: false, timeoutMs: 50 };

describe("nodeBases", () => {
  it("names the public node once", () => {
    assert.equal(PUBLIC_NODE, "https://appnode.qortal.org");
  });

  it("tries the node serving the app, then the public node", () => {
    assert.deepEqual(nodeBases(false), ["", PUBLIC_NODE]);
  });

  it("uses only the public node on a gateway", () => {
    assert.deepEqual(nodeBases(true), [PUBLIC_NODE]);
  });
});

describe("readFromNode", () => {
  it("returns the answer of the node serving the app", async () => {
    const asked = serve({ [TRADE]: json({ mode: "OFFERING" }) });
    assert.deepEqual(await readFromNode(TRADE, LOCAL), {
      status: "ok",
      data: { mode: "OFFERING" },
    });
    assert.deepEqual(asked, [TRADE]);
  });

  it("moves on to the public node when the first doesn't answer in time", async () => {
    const asked = serve({
      [TRADE]: "hang",
      [PUBLIC_NODE + TRADE]: json({ mode: "OFFERING" }),
    });
    assert.deepEqual(await readFromNode(TRADE, LOCAL), {
      status: "ok",
      data: { mode: "OFFERING" },
    });
    assert.deepEqual(asked, [TRADE, PUBLIC_NODE + TRADE]);
  });

  it("fails once no node has answered in time", async () => {
    serve({ [TRADE]: "hang", [PUBLIC_NODE + TRADE]: "hang" });
    const started = Date.now();
    assert.deepEqual(await readFromNode(TRADE, LOCAL), { status: "failed" });
    const took = Date.now() - started;
    assert.ok(took >= 90 && took < 2000, `took ${took} ms`);
  });

  it("gives a node that stalls in the middle of its answer the same time limit", async () => {
    serve({
      [TRADE]: "hangBody",
      [PUBLIC_NODE + TRADE]: json({ mode: "OFFERING" }),
    });
    assert.deepEqual(await readFromNode(TRADE, LOCAL), {
      status: "ok",
      data: { mode: "OFFERING" },
    });
  });

  it("reports an AT the node doesn't know, without asking another node", async () => {
    // What Core 6.1.9 answers for an address that isn't an AT on its chain.
    let asked = serve({ [AT]: new Response(null, { status: 204 }) });
    assert.deepEqual(await readFromNode(AT, LOCAL), { status: "notFound" });
    assert.deepEqual(asked, [AT]);

    asked = serve({
      [TRADE]: json({ error: 124, message: "account address unknown" }, 404),
    });
    assert.deepEqual(await readFromNode(TRADE, LOCAL), { status: "notFound" });
    assert.deepEqual(asked, [TRADE]);
  });

  it("moves on after an empty answer to any path but /at/", async () => {
    // Only GET /at/{atAddress} answers an unknown AT with an empty 204.
    const OFFERS = "/crosschain/tradeoffers?foreignBlockchain=LITECOIN";
    const asked = serve({
      [OFFERS]: new Response(null, { status: 204 }),
      [PUBLIC_NODE + OFFERS]: json([{ qortalAtAddress: "AXTo5eajMkciHwNoxat7kCT399Qiq2f7Yv" }]),
    });
    assert.deepEqual(await readFromNode(OFFERS, LOCAL), {
      status: "ok",
      data: [{ qortalAtAddress: "AXTo5eajMkciHwNoxat7kCT399Qiq2f7Yv" }],
    });
    assert.deepEqual(asked, [OFFERS, PUBLIC_NODE + OFFERS]);

    serve({
      [TRADE]: new Response(null, { status: 204 }),
      [PUBLIC_NODE + TRADE]: new Response(null, { status: 204 }),
    });
    assert.deepEqual(await readFromNode(TRADE, LOCAL), { status: "failed" });
  });

  it("moves on after any other error, and fails when none is left", async () => {
    const asked = serve({
      // The dev server answers with its HTML page.
      [TRADE]: new Response("<!doctype html>", { status: 200 }),
      [PUBLIC_NODE + TRADE]: json({ error: 125, message: "invalid criteria" }, 400),
    });
    assert.deepEqual(await readFromNode(TRADE, LOCAL), { status: "failed" });
    assert.deepEqual(asked, [TRADE, PUBLIC_NODE + TRADE]);

    serve({
      [TRADE]: new Response("Not Found", { status: 404 }),
      [PUBLIC_NODE + TRADE]: json({ error: 1, message: "unknown" }, 500),
    });
    assert.deepEqual(await readFromNode(TRADE, LOCAL), { status: "failed" });

    serve({});
    assert.deepEqual(await readFromNode(TRADE, LOCAL), { status: "failed" });
  });

  it("asks only the public node on a gateway", async () => {
    const asked = serve({ [PUBLIC_NODE + TRADE]: json({ mode: "OFFERING" }) });
    const read = await readFromNode(TRADE, { isUsingGateway: true, timeoutMs: 50 });
    assert.equal(read.status, "ok");
    assert.deepEqual(asked, [PUBLIC_NODE + TRADE]);
  });
});
