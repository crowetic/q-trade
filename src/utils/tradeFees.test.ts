import { describe, expect, it } from "vitest";
import { formatTradeFee, parseArrrTradeFees, parseAtomicFee, parseFeeAnnouncements, tradeTicker } from "./tradeFees";

describe("foreign fee amounts", () => {
  it.each(["BITCOIN", "LITECOIN", "DOGECOIN", "DIGIBYTE", "RAVENCOIN", "PIRATECHAIN"])("formats %s in its own coin units", coin => {
    expect(formatTradeFee(12345, tradeTicker(coin))).toBe(`0.00012345 ${tradeTicker(coin)}`);
    expect(formatTradeFee(0, tradeTicker(coin))).toBe(`0.00000000 ${tradeTicker(coin)}`);
  });
  it("does not invent zero fees from missing or error responses", () => {
    for (const value of [null, undefined, "", " ", false, {}, [], -1, 1.5, Infinity, "unknown", {error:1,value:500}, Number.MAX_SAFE_INTEGER + 1]) {
      expect(parseAtomicFee(value)).toBeNull(); expect(formatTradeFee(value, "DGB")).toBe("Unavailable");
    }
    expect(parseAtomicFee({value:"10000"})).toBe(10000);
    expect(formatTradeFee(123)).toBe("123 atomic units (coin unavailable)");
  });
  it("keeps ARRR funding and the one-time HTLC spend reserve separate", () => {
    expect(parseArrrTradeFees({fundingFee:10000,refundFee:10000})).toEqual({fundingFee:10000,spendFee:10000,totalFee:20000});
    expect(parseArrrTradeFees({fundingFee:0,refundFee:0})).toEqual({fundingFee:0,spendFee:0,totalFee:0});
    expect(parseArrrTradeFees({fundingFee:Number.MAX_SAFE_INTEGER,refundFee:1})).toBeNull();
    expect(parseArrrTradeFees({error:1,fundingFee:1,refundFee:1})).toBeNull();
    expect(parseArrrTradeFees({fundingFee:null,refundFee:1})).toBeNull();
  });
  it("rejects malformed and duplicate fee announcements before showing signing", () => {
    const row={atAddress:"AT-one",fee:10000,timestamp:1};
    expect(parseFeeAnnouncements([row])).toEqual([row]);
    for (const rows of [{error:1}, [row,row], [{...row,fee:-1}], [{...row,timestamp:0}], [{...row,fee:0x80000000}]])
      expect(()=>parseFeeAnnouncements(rows)).toThrow();
  });
});
