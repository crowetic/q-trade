import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { mergeOffers, subscribeJsonSocket } from "./websocket";
import { useTradeBotStream } from "../hooks/useTradeBotStream";

class FakeSocket {
  static OPEN = 1;
  static sockets: FakeSocket[] = [];
  readyState = 1;
  onopen?: () => void;
  onclose?: () => void;
  onerror?: () => void;
  onmessage?: (event: { data: string }) => void;
  send = vi.fn();
  constructor(public url: string) { FakeSocket.sockets.push(this); }
  close() { this.readyState = 3; this.onclose?.(); }
  message(data: unknown) { this.onmessage?.({data:JSON.stringify(data)}); }
}
beforeEach(() => { vi.useFakeTimers(); FakeSocket.sockets=[]; vi.stubGlobal("WebSocket",FakeSocket); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("cancels delayed reconnects and ignores messages after disposal", () => {
  const receive = vi.fn(); const stop = subscribeJsonSocket("ws://test",receive);
  const first=FakeSocket.sockets[0]; first.onopen(); first.close(); stop();
  vi.advanceTimersByTime(600000); first.message([1]);
  expect(FakeSocket.sockets).toHaveLength(1); expect(receive).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
});
it("pings only its live connection and resets snapshot on reconnect", () => {
  const receive=vi.fn(); const stop=subscribeJsonSocket("ws://test",receive);
  const first=FakeSocket.sockets[0]; first.onopen(); first.message([1]); first.message([2]);
  vi.advanceTimersByTime(295000); expect(first.send).toHaveBeenCalledWith("ping");
  first.close(); vi.advanceTimersByTime(1000);
  const second=FakeSocket.sockets[1]; second.onopen(); second.message([3]);
  expect(receive.mock.calls.map(call=>call[1])).toEqual([true,false,true]); stop(); expect(vi.getTimerCount()).toBe(0);
});
it("switching account/coin cannot restore an obsolete subscription", () => {
  const { result, rerender, unmount }=renderHook(({account,coin})=>useTradeBotStream(account,coin),{initialProps:{account:"alice",coin:"PIRATECHAIN"}});
  const first=FakeSocket.sockets[0];
  act(()=>first.message([{creatorAddress:"alice",atAddress:"AT",tradeNativeAddress:"one",tradeState:"ALICE_REFUNDING_A"}]));
  expect(result.current).toHaveLength(1);
  act(()=>first.close()); rerender({account:"bob",coin:"LITECOIN"});
  act(()=>{vi.advanceTimersByTime(5000);first.message([{creatorAddress:"alice",tradeNativeAddress:"stale"}]);});
  expect(result.current).toEqual([]); expect(FakeSocket.sockets).toHaveLength(2); unmount(); expect(vi.getTimerCount()).toBe(0);
});
it("removes a sold/cancelled offer instead of retaining its previous offering row", () => {
  const offer={qortalAtAddress:"AT",foreignBlockchain:"PIRATECHAIN",mode:"OFFERING"};
  expect(mergeOffers([offer],[{...offer,mode:"TRADING"}],"PIRATECHAIN")).toEqual([]);
  expect(mergeOffers([offer],[],"PIRATECHAIN",true)).toEqual([]);
});

it("keeps REST presence across socket updates and reconnects until replaced", () => {
  const offer = { qortalAtAddress: "AT", foreignBlockchain: "PIRATECHAIN", mode: "OFFERING" };
  const snapshot = { ...offer, tradePresenceExpiry: 123 };
  for (const initial of [false, true]) {
    expect(mergeOffers([snapshot], [offer], "PIRATECHAIN", initial)).toEqual([snapshot]);
    const expired = { ...offer, tradePresenceExpiry: 0 };
    expect(mergeOffers([snapshot], [expired], "PIRATECHAIN", initial)).toEqual([expired]);
  }
});
