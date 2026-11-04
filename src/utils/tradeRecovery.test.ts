import { beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { openDatabase, readRecoveryRecords, requestValue, upsertRecovery, saveRecoveryRecords } from "./indexedDB";
import { activeBotStatus, mergeBotStates, reconcileTrade, RecoveryRecord, submissionOutcome, TradeBotState, nodeIdentity } from "./tradeState";
import { refreshRecoveryRecords } from "./refreshRecovery";
import { fromAtomic, sellTotal, toAtomic, totalWithFees } from "./amounts";

const record = (overrides = {}): RecoveryRecord => ({ recordId: "one", attemptId: "attempt-1", qortalAtAddress: "AT", qortAddress: "alice",
  status: "trade-ongoing", createdAt: 1, updatedAt: 1, ...overrides });
const bot = (tradeState: string, overrides = {}): TradeBotState => ({ creatorAddress: "alice", atAddress: "AT", tradeNativeAddress: "attempt-1", tradeState, foreignBlockchain:"PIRATECHAIN", foreignRefundConfirmed:true, ...overrides });
beforeEach(() => { vi.stubGlobal("indexedDB", new IDBFactory()); });

describe("durable recovery storage", () => {
  it("migrates old encrypted records without changing the old database", async () => {
    const request = indexedDB.open("tradeDB", 3);
    request.onupgradeneeded = () => request.result.createObjectStore("transactions", { keyPath: "qortalAtAddress" });
    const old = await requestValue(request);
    const tx = old.transaction("transactions", "readwrite");
    tx.objectStore("transactions").put({ ...record(), encryptedMessageToBase58: "encrypted-recovery" });
    await new Promise<void>(resolve => { tx.oncomplete = () => resolve(); });
    const db = await openDatabase();
    const rows = await readRecoveryRecords(db, "alice");
    expect(rows).toHaveLength(1); expect(rows[0].encryptedMessageToBase58).toBe("encrypted-recovery");
    expect(old.version).toBe(3);
    expect((await requestValue(old.transaction("transactions").objectStore("transactions").get("AT"))).recordId).toBe("one");
    old.close(); db.close();
    const again = await openDatabase(); expect(await readRecoveryRecords(again, "alice")).toHaveLength(1); again.close();
  });
  it("keeps separate accounts, nodes and attempts for the same offer", async () => {
    const db = await openDatabase();
    for (const [account, node, attempt] of [["alice","node-1","attempt-1"], ["alice","node-1","attempt-2"], ["bob","node-1","attempt-1"], ["alice","node-2","attempt-1"]])
      await upsertRecovery(db, { qortalAtAddresses: ["AT"], qortAddress: account, node, attemptId: attempt, status: "trade-ongoing" });
    expect(await readRecoveryRecords(db, "alice")).toHaveLength(3); expect(await readRecoveryRecords(db, "bob")).toHaveLength(1);
    db.close();
  });
  it("partial updates preserve encrypted metadata and creation time", async () => {
    const db = await openDatabase();
    const payload = { qortalAtAddresses: ["AT"], qortAddress: "alice", attemptId: "attempt" };
    const [first] = await upsertRecovery(db, { ...payload, encryptedMessageToBase58: "secret", status: "submitted" });
    await upsertRecovery(db, { ...payload, encryptedMessageToBase58: undefined, status: "refunding" });
    const [second] = await readRecoveryRecords(db, "alice");
    expect(second.encryptedMessageToBase58).toBe("secret"); expect(second.createdAt).toBe(first.createdAt); expect(second.status).toBe("refunding"); db.close();
  });
  it("a stale refresh cannot overwrite a newer submission or its recovery metadata", async () => {
    const db = await openDatabase();
    const payload={qortalAtAddresses:["AT"],qortAddress:"alice",attemptId:"one"};
    const [stale]=await upsertRecovery(db,{...payload,status:"submission-unknown"});
    await upsertRecovery(db,{...payload,status:"trade-ongoing",encryptedMessageToBase58:"new-secret"});
    await saveRecoveryRecords(db,[stale]);
    const [latest]=await readRecoveryRecords(db,"alice");
    expect(latest.status).toBe("trade-ongoing"); expect(latest.encryptedMessageToBase58).toBe("new-secret"); db.close();
  });
});

describe("trade status reconciliation", () => {
  it("removes active rows after a terminal update while retaining separate attempts", () => {
    let rows = mergeBotStates([], [bot("ALICE_REFUNDING_A"), bot("ALICE_WAITING_FOR_AT_LOCK", {tradeNativeAddress: "attempt-2"})], "alice");
    rows = mergeBotStates(rows, [bot("ALICE_REFUNDED")], "alice");
    expect(rows).toHaveLength(2);
    expect(rows.filter(row => activeBotStatus(row.tradeState)).map(row => row.tradeNativeAddress)).toEqual(["attempt-2"]);
  });
  it("retains a losing buyer without treating another buyer's QORT as success", () => {
    expect(reconcileTrade(record(), { mode: "REDEEMED", qortalPartnerReceivingAddress: "bob" }, []).status).toBe("refund-pending");
  });
  it("does not use the QORT refund state as proof of an ARRR refund", () => {
    expect(reconcileTrade(record(), { mode: "REFUNDED" }, []).status).toBe("refund-pending");
    expect(reconcileTrade(record(), { mode: "REFUNDED" }, [bot("ALICE_REFUNDING_A")]).status).toBe("refunding");
    expect(reconcileTrade(record(), { mode: "REFUNDED" }, [bot("ALICE_REFUNDED")]).status).toBe("refunded");
  });
  it("does not treat an unaudited legacy ARRR terminal as a confirmed refund",()=>{
    expect(reconcileTrade(record(),{mode:"REFUNDED"},[bot("ALICE_REFUNDED",{foreignRefundConfirmed:false})]).status).toBe("refund-pending");
    expect(activeBotStatus("ALICE_REFUNDED",false)).toBe("REFUNDING");
  });
  it("does not confuse two local attempts or another account's tradebot", () => {
    expect(reconcileTrade(record(), { mode: "TRADING" }, [bot("ALICE_REFUNDED"), bot("ALICE_WAITING_FOR_AT_LOCK", {tradeNativeAddress:"attempt-2"})]).status).toBe("recovery-required");
    expect(reconcileTrade(record(), {mode:"REFUNDED"}, [bot("ALICE_REFUNDED", {creatorAddress:"bob"})]).status).toBe("refund-pending");
  });
  it("binds a new intent to the newly appearing tradebot without taking an older attempt",()=>{
    const result=reconcileTrade(record({knownTradeAddresses:["old"]}),{mode:"TRADING"},[bot("ALICE_REFUNDED",{tradeNativeAddress:"old"}),bot("ALICE_REFUNDING_A",{tradeNativeAddress:"new"})]);
    expect(result.tradeNativeAddress).toBe("new"); expect(result.status).toBe("refunding");
  });
  it("does not claim a remote node's refund from a local tradebot",()=>{
    const result=reconcileTrade(record({submittedNode:"https://another-node.example"}),{mode:"REFUNDED"},[bot("ALICE_REFUNDED")]);
    expect(result.status).toBe("refund-pending");
  });
  it("recognizes the Hub's full node endpoint while keeping API keys out of stored records",async()=>{
    const endpoint=window.location.origin+"/crosschain/tradebot/respond?apiKey=fixture-secret";
    expect(nodeIdentity(endpoint)).toBe(window.location.origin);
    expect(reconcileTrade(record({submittedNode:endpoint}),{mode:"REFUNDED"},[bot("ALICE_REFUNDED")]).status).toBe("refunded");
    const db=await openDatabase();
    await upsertRecovery(db,{qortalAtAddresses:["AT"],qortAddress:"alice",attemptId:"one",node:endpoint,submittedNode:endpoint});
    const [row]=await readRecoveryRecords(db,"alice");expect(JSON.stringify(row)).not.toContain("fixture-secret");db.close();
  });
});

describe("bounded status refresh", () => {
  it("a failed request preserves its record and does not stop other orders", async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ok:true,json:async()=>({mode:"TRADING"})});
    const rows = await refreshRecoveryRecords([record(),record({recordId:"two",qortalAtAddress:"AT2"})],new AbortController().signal,request);
    expect(rows).toHaveLength(2); expect(rows[0].statusError).toMatch(/retained/); expect(rows[1].tradeInfo.mode).toBe("TRADING");
  });
  it("keeps unresolved records older than a day", async () => {
    const rows = await refreshRecoveryRecords([record()],new AbortController().signal,vi.fn().mockResolvedValue({ok:true,json:async()=>({mode:"OFFERING"})}));
    expect(rows).toHaveLength(1); expect(rows[0].createdAt).toBe(1);
  });
  it("settles timed out status reads and bounds concurrency", async () => {
    vi.useFakeTimers(); let active=0, maximum=0;
    const request = vi.fn((_url, options) => new Promise((_resolve,reject) => { active++; maximum=Math.max(maximum,active);
      options.signal.addEventListener("abort",()=>{active--;reject(new Error("aborted"));}); }));
    const task = refreshRecoveryRecords(Array.from({length:8},(_,i)=>record({recordId:String(i)})),new AbortController().signal,request as typeof fetch);
    await vi.advanceTimersByTimeAsync(40001);
    expect(await task).toHaveLength(8); expect(maximum).toBe(4); expect(active).toBe(0); vi.useRealTimers();
  });
});

describe("submission and exact amounts", () => {
  it("never presents a failed buy as successful", () => {
    expect(submissionOutcome({callResponse:false,extra:{atAddresses:["AT"]}}).failed).toBe(true);
    expect(submissionOutcome({callResponse:true,extra:{atAddresses:["AT"],status:"trade-failed"}}).failed).toBe(true);
    expect(submissionOutcome({callResponse:"ERROR",extra:{atAddresses:["AT"]}}).failed).toBe(true);
    expect(()=>submissionOutcome(undefined)).toThrow(); expect(()=>submissionOutcome({})).toThrow();
  });
  it("distinguishes submitted and queued outcomes", () => {
    expect(submissionOutcome({callResponse:true,extra:{atAddresses:["AT"]}}).status).toBe("trade-ongoing");
    expect(submissionOutcome({extra:{atAddresses:["AT"]}}).status).toBe("message-sent");
  });
  it("includes both ARRR fees and uses integer atomic amounts", () => {
    expect(totalWithFees(["1"],20000)).toBe("1.00020000");
    expect(toAtomic("0.00000001")).toBe(1n); expect(sellTotal("3", "0.1")).toBe("0.30000000");
    expect(toAtomic(0.00000001)).toBe(1n);
    expect(fromAtomic(toAtomic("123456.12345678"))).toBe("123456.12345678");
    expect(()=>sellTotal("0.00000001","0.00000001")).toThrow(); expect(()=>toAtomic("NaN")).toThrow();
  });
});
