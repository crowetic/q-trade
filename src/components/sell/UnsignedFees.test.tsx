import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const sockets=vi.hoisted(()=>({receive:null,dispose:vi.fn()}));
vi.mock("../../utils/websocket",()=>({subscribeJsonSocket:(_url,receive)=>{sockets.receive=receive;return sockets.dispose;}}));
import UnsignedFees from "./UnsignedFees";

const request=vi.fn();const fetchMock=vi.fn();
const row={atAddress:"AT-arr",timestamp:1,fee:10000};
const reply=(data,ok=true)=>({ok,json:async()=>data});
beforeEach(()=>{
  request.mockReset();fetchMock.mockReset();sockets.dispose.mockClear();
  fetchMock.mockImplementation(async url=>String(url).includes("/trade/")?reply({foreignBlockchain:"PIRATECHAIN"}):reply([row]));
  vi.stubGlobal("fetch",fetchMock);vi.stubGlobal("qortalRequest",request);
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

it("reviews ARRR amounts without automatically opening approval or signing",async()=>{
  render(<UnsignedFees qortAddress="alice" />);
  const review=await screen.findByText("Review fee announcements (1)");
  expect(screen.queryByRole("dialog")).toBeNull();expect(request).not.toHaveBeenCalled();
  fireEvent.click(review);
  expect(await screen.findByText("0.00010000 ARRR")).toBeTruthy();
  expect(screen.getByText(/it does not pay a transaction fee/)).toBeTruthy();
  expect(screen.getByText("Offer: AT-arr")).toBeTruthy();
  request.mockResolvedValue(true);
  fireEvent.click(screen.getByText("Sign fee announcements"));
  await waitFor(()=>expect(request).toHaveBeenCalledTimes(1));
  expect(await screen.findByText(/Fee announcements signed/)).toBeTruthy();
});
it("preserves pending fees and shows a returned signing error",async()=>{
  render(<UnsignedFees qortAddress="alice" />);
  fireEvent.click(await screen.findByText("Review fee announcements (1)"));
  await screen.findByText("0.00010000 ARRR");
  request.mockResolvedValue({error:"Declined by wallet"});
  fireEvent.click(screen.getByText("Sign fee announcements"));
  expect(await screen.findByText("Declined by wallet")).toBeTruthy();
  expect(screen.getByText("Offer: AT-arr")).toBeTruthy();
  expect(screen.queryByText(/Fee announcements signed/)).toBeNull();
});
it("uses explicit atomic units when the offer's coin is unavailable",async()=>{
  fetchMock.mockImplementation(async url=>String(url).includes("/trade/")?reply({},false):reply([row]));
  render(<UnsignedFees qortAddress="alice" />);
  fireEvent.click(await screen.findByText("Review fee announcements (1)"));
  expect(await screen.findByText("10000 atomic units (coin unavailable)")).toBeTruthy();
  expect(screen.queryByText(/10000 sats/)).toBeNull();
});
it("rejects malformed fee lists and offers retry without signing",async()=>{
  fetchMock.mockResolvedValue(reply([{...row,fee:null}]));
  render(<UnsignedFees qortAddress="alice" />);
  expect(await screen.findByText(/Fee announcements unavailable/)).toBeTruthy();
  expect(screen.queryByText("Review fee announcements (1)")).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
it("drops stale account replies and closes the previous review",async()=>{
  let resolveOld;
  fetchMock.mockImplementation(url=>String(url).endsWith("/alice")?new Promise(resolve=>{resolveOld=resolve;}):Promise.resolve(reply([])));
  const {rerender,unmount}=render(<UnsignedFees qortAddress="alice" />);
  await waitFor(()=>expect(resolveOld).toBeTypeOf("function"));
  rerender(<UnsignedFees qortAddress="bob" />);
  await act(async()=>resolveOld(reply([row])));
  expect(screen.queryByText("Review fee announcements (1)")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();unmount();expect(sockets.dispose).toHaveBeenCalledTimes(2);
});
it("prevents duplicate signing and ignores approval replies after an account change",async()=>{
  fetchMock.mockImplementation(async url=>String(url).includes("/trade/")?reply({foreignBlockchain:"PIRATECHAIN"}):reply(String(url).endsWith("/bob")?[]:[row]));
  let resolveSigning;
  request.mockImplementation(()=>new Promise(resolve=>{resolveSigning=resolve;}));
  const {rerender}=render(<UnsignedFees qortAddress="alice" />);
  fireEvent.click(await screen.findByText("Review fee announcements (1)"));
  await screen.findByText("0.00010000 ARRR");
  fireEvent.click(screen.getByText("Sign fee announcements"));
  fireEvent.click(screen.getByText("Signing…"));
  expect(request).toHaveBeenCalledTimes(1);
  rerender(<UnsignedFees qortAddress="bob" />);
  await act(async()=>resolveSigning(true));
  expect(screen.queryByText(/Fee announcements signed/)).toBeNull();
  expect(screen.queryByText("Review fee announcements (1)")).toBeNull();
});
