import { describe, expect, it } from "vitest";
import { parseQortBalance } from "./qortBalance";

describe("QORT balance responses", () => {
  it.each([
    ["123.45678901", 123.45678901],
    [123.45678901, 123.45678901],
    [{ value: "123.45678901" }, 123.45678901],
    [{ value: 123.45678901 }, 123.45678901],
    [0, 0], ["0.00000000", 0], [{ value: "0.00000000" }, 0],
    ["0E-8", 0], [{ value: "1E-8" }, 0.00000001],
    [" 12.50000000\n", 12.5],
  ])("normalizes %j to %s QORT", (response, expected) => {
    expect(parseQortBalance(response)).toBe(expected);
  });

  it.each([
    null, undefined, true, false, "", " ", [], [1], {}, { value: null },
    { value: false }, { value: {} }, { value: "" }, { balance: 5 },
    { error: 120, message: "invalid address" }, { error: 500, value: "5" },
    "NaN", NaN, Infinity, "Infinity", "1e999", -1, "-1", "0x10", "<html>Error</html>",
  ])("rejects invalid response %j without inventing a zero balance", response => {
    expect(parseQortBalance(response)).toBeNull();
  });
});
