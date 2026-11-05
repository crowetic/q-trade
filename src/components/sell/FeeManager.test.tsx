import React, { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import gameContext from "../../contexts/gameContext";
import { tradeTicker } from "../../utils/tradeFees";
vi.mock("qapp-core", () => ({ usePublish: () => ({ resource: null }) }));
vi.mock("../../hooks/useRecommendedFees", () => ({ useRecommendedFees: () => ({ hideRecommendations: true, recommendedFeeDisplay: null }) }));
vi.mock("./CreateSell", () => ({ CustomInput: props => <input aria-label="Custom fee" value={props.value} onChange={props.onChange} />, CustomLabel: props => <label>{props.children}</label> }));
import { FeeManager } from "./FeeManager";

const request = vi.fn();
function Harness({ coin }: { coin: string }) {
  const [fee, setFee] = useState<number | null>(null);
  return <gameContext.Provider value={{...React.useContext(gameContext),selectedCoin:coin,isUsingGateway:false,getCoinLabel:(value=coin)=>tradeTicker(value)}}>
    <FeeManager selectedCoin={coin} fee={fee} setFee={setFee} />
  </gameContext.Provider>;
}
beforeEach(() => { request.mockReset(); vi.stubGlobal("qortalRequestWithTimeout", request); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(["BITCOIN","LITECOIN","DOGECOIN","DIGIBYTE","RAVENCOIN"])("shows %s unlocking and funding fees without publishing recommendations", async coin => {
  request.mockImplementation(async payload => payload.type === "feekb" ? "50000" : "10000");
  render(<Harness coin={coin} />);
  expect(await screen.findByText(`Unlocking fee: 0.00010000 ${tradeTicker(coin)}`)).toBeTruthy();
  expect(screen.getByText(new RegExp(`Funding fee rate: 0.00050000 ${tradeTicker(coin)}/kB`))).toBeTruthy();
  expect(request.mock.calls.every(([payload])=>payload.action === "GET_FOREIGN_FEE")).toBe(true);
});
it("shows unavailable and retries rather than hiding missing fees or displaying zero", async () => {
  request.mockResolvedValue({error:500,message:"offline"});
  render(<Harness coin="DIGIBYTE" />);
  expect(await screen.findByText("DGB unlocking fee: Unavailable")).toBeTruthy();
  request.mockResolvedValue("0");fireEvent.click(screen.getByText("Retry fee lookup"));
  expect(await screen.findByText("Unlocking fee: 0.00000000 DGB")).toBeTruthy();
});
it("ignores a delayed fee response after switching coins", async () => {
  const pending: ((value: string) => void)[]=[];
  request.mockImplementation(payload => payload.coin === "ltc" ? new Promise(resolve=>pending.push(resolve)) : Promise.resolve("50000"));
  const {rerender}=render(<Harness coin="LITECOIN" />);
  await waitFor(()=>expect(pending).toHaveLength(2));
  rerender(<Harness coin="DIGIBYTE" />);
  expect(await screen.findByText("Unlocking fee: 0.00050000 DGB")).toBeTruthy();
  await act(async()=>pending.forEach(resolve=>resolve("10000")));
  expect(screen.getByText("Unlocking fee: 0.00050000 DGB")).toBeTruthy();
  expect(screen.queryByText(/0.00010000/)).toBeNull();
});
it("does not change the funding fee after the unlocking-fee update failed", async () => {
  request.mockImplementation(async payload => payload.action === "GET_FOREIGN_FEE" ? "10000" : {error:"update failed"});
  render(<Harness coin="LITECOIN" />);
  fireEvent.click(await screen.findByText("Unlocking fee: 0.00010000 LTC"));
  fireEvent.change(screen.getByLabelText("Custom fee"),{target:{value:"20000"}});
  fireEvent.click(screen.getByText("Update fee"));
  expect(await screen.findByText("Unable to update unlocking fee")).toBeTruthy();
  const updates=request.mock.calls.filter(([payload])=>payload.action === "UPDATE_FOREIGN_FEE");
  expect(updates).toHaveLength(1);expect(updates[0][0].type).toBe("feerequired");
});
