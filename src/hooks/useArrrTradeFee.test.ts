import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useArrrTradeFee } from "./useArrrTradeFee";

afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
it("gets both atomic fees from Core without depending on signed fees",async()=>{
  const request=vi.fn().mockResolvedValue({ok:true,json:async()=>({fundingFee:10000,refundFee:10000})});
  vi.stubGlobal("fetch",request);
  const {result,unmount}=renderHook(()=>useArrrTradeFee("PIRATECHAIN"));
  await waitFor(()=>expect(result.current).toEqual({fundingFee:10000,spendFee:10000,totalFee:20000}));
  expect(request).toHaveBeenCalledWith("/crosschain/arrr/tradefees",expect.anything());unmount();
});
it("rejects malformed fees and cancels retries when switching coin",async()=>{
  vi.useFakeTimers();const request=vi.fn().mockResolvedValue({ok:true,json:async()=>({fundingFee:-1,refundFee:"unknown"})});
  vi.stubGlobal("fetch",request);
  const {result,rerender,unmount}=renderHook(({coin})=>useArrrTradeFee(coin),{initialProps:{coin:"PIRATECHAIN"}});
  await act(async()=>{await vi.advanceTimersByTimeAsync(1);});expect(result.current).toBeNull();
  rerender({coin:"LITECOIN"});await act(async()=>{await vi.advanceTimersByTimeAsync(30000);});
  expect(request).toHaveBeenCalledTimes(1);unmount();expect(vi.getTimerCount()).toBe(0);
});
it("does not show a delayed ARRR quote after switching coins",async()=>{
  let resolveQuote;
  vi.stubGlobal("fetch",vi.fn(()=>new Promise(resolve=>{resolveQuote=resolve;})));
  const {result,rerender,unmount}=renderHook(({coin})=>useArrrTradeFee(coin),{initialProps:{coin:"PIRATECHAIN"}});
  rerender({coin:"LITECOIN"});
  await act(async()=>resolveQuote({ok:true,json:async()=>({fundingFee:10000,refundFee:10000})}));
  expect(result.current).toBeNull();unmount();
});
