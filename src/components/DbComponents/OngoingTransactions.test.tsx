import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ db: { transaction: () => ({ objectStore: () => ({ openCursor: () => {
  const request = { result: null, onsuccess: null }; queueMicrotask(() => request.onsuccess?.({ target: request })); return request;
} }) }) }, bots: [], read: vi.fn(), refresh: vi.fn(), save: vi.fn(), upsert: vi.fn() }));
vi.mock("../../contexts/indexedDBContext", () => ({ useIndexedDBContext: () => fixture.db }));
vi.mock("../../hooks/useTradeBotStream", () => ({ useTradeBotStream: () => fixture.bots }));
vi.mock("../../utils/indexedDB", () => ({ readRecoveryRecords: fixture.read, saveRecoveryRecords: fixture.save, upsertRecovery: fixture.upsert }));
vi.mock("../../utils/refreshRecovery", () => ({ refreshRecoveryRecords: fixture.refresh }));
import { useGetOngoingTransactions } from "./OngoingTransactions";

beforeEach(() => {
  fixture.read.mockImplementation(async (_db, account) => [{recordId:account,qortAddress:account,qortalAtAddress:"AT",status:"submitted",createdAt:1,updatedAt:1}]);
  fixture.save.mockImplementation(async (_db, rows) => rows);
  fixture.refresh.mockImplementation(async rows => rows);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("refreshes immediately when switching coins instead of waiting for the poll interval", async () => {
  const {result,rerender}=renderHook(props=>useGetOngoingTransactions(props),{initialProps:{qortAddress:"alice",selectedCoin:"PIRATECHAIN"}});
  await waitFor(()=>expect(result.current.onGoingTrades).toHaveLength(1));
  rerender({qortAddress:"alice",selectedCoin:"LITECOIN"});
  await waitFor(()=>expect(fixture.read).toHaveBeenCalledTimes(2));
  await waitFor(()=>expect(result.current.onGoingTrades).toHaveLength(1));
});
it("queued updates from an old account cannot restart a stale refresh", async () => {
  let resolveOld;
  const gate=new Promise(resolve=>{resolveOld=resolve;});
  fixture.refresh.mockImplementation(async rows => rows[0].qortAddress === "alice" ? gate : rows);
  const {result,rerender}=renderHook(props=>useGetOngoingTransactions(props),{initialProps:{qortAddress:"alice",selectedCoin:"PIRATECHAIN"}});
  await waitFor(()=>expect(fixture.refresh).toHaveBeenCalledTimes(1));
  act(()=>document.dispatchEvent(new Event("qtrade-recovery-updated")));
  rerender({qortAddress:"bob",selectedCoin:"PIRATECHAIN"});
  await waitFor(()=>expect(result.current.onGoingTrades[0]?.qortAddress).toBe("bob"));
  await act(async()=>resolveOld([{recordId:"alice",qortAddress:"alice",status:"submitted",createdAt:1,updatedAt:1}]));
  expect(result.current.onGoingTrades[0]?.qortAddress).toBe("bob");
  expect(fixture.read.mock.calls.filter(call=>call[1]==="alice")).toHaveLength(1);
});
