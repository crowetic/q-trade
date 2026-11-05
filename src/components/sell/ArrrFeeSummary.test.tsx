import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ArrrFeeSummary } from "./ArrrFeeSummary";
afterEach(cleanup);
it("shows the fees already included in the ARRR buy total without a second refund charge", () => {
  render(<ArrrFeeSummary quote={{fundingFee:10000,spendFee:10000,totalFee:20000}} />);
  expect(screen.getByText("Estimated buyer fees per offer: 0.00020000 ARRR")).toBeTruthy();
  expect(screen.getByText(/Funding: 0.00010000 ARRR.*Redeem\/refund reserve: 0.00010000 ARRR/)).toBeTruthy();
  expect(screen.getByText(/Both are included in the buy total/)).toBeTruthy();
});
it("shows unavailable instead of zero while the Core quote is missing", () => {
  render(<ArrrFeeSummary quote={null} />);
  expect(screen.getByText(/Estimated buyer fees per offer: Unavailable/)).toBeTruthy();
  expect(screen.queryByText(/0.00000000 ARRR/)).toBeNull();
});
