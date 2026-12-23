import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  covers,
  describeHiddenOffers,
  isOfferBacked,
  isTimeoutLongEnough,
  listedForeignAmount,
  MIN_TRADE_TIMEOUT_MINUTES,
  toUnits,
  whyOfferCannotBeBought,
  whyOfferIsHidden,
} from "../src/utils/tradeBacking.ts";

// LTC offers from Core's /crosschain/tradeoffers on 2026-12-14. Each fake AT
// holds 0.00999959 QORT while it advertises thousands.
const FAKE_LTC_OFFERS = [
  ["ALLay21TwPUkdRuJgpXyBcPqoiWYK26rAN", "6930.00000000"],
  ["AQLaTu7gev5EQBE1TmxCYnWGLSbesXfZ9y", "19825.00000000"],
  ["AQrLiVLPfZy9AHNgvsdUVFBDWi6zSW8YKD", "9500.00000000"],
  ["ASfGRkAQzZUQppokxW6PUvPoer6zk1w9LH", "13342.00000000"],
  ["AZVfKYrVdp3SUFCYxxXicQ2E1L1SJDpw7e", "500.00000000"],
  ["AahNg5XfRyoG1MnZGG2CeF2WzS8gXsJQJk", "8300.00000000"],
].map(([qortalAtAddress, qortAmount]) => ({
  qortalAtAddress,
  qortAmount,
  qortBalance: "0.00999959",
  tradeTimeout: 120,
}));

// An offer made the usual way: the AT holds the amount plus 0.001 QORT, less
// its first execution.
const BACKED_LTC_OFFER = {
  qortalAtAddress: "ALbXYvoDJ9ZgC22dmLA2R4cEV7we7C6745",
  qortAmount: "20.00000000",
  qortBalance: "20.00099959",
  expectedForeignAmount: "1.86283180",
  tradeTimeout: 60,
  mode: "OFFERING",
  foreignBlockchain: "LITECOIN",
};

// An old offer whose AT has spent part of the amount on execution fees, so
// it holds less than it offers.
const FEES_SPENT_LTC_OFFER = {
  qortalAtAddress: "AcneeYEa5BBXHry3vCk1jS3HiuXxxZeiHu",
  qortAmount: "130.00000000",
  qortBalance: "129.50963453",
};

describe("toUnits", () => {
  it("reads Core's amount strings exactly", () => {
    assert.equal(toUnits("0.00999959"), 999959n);
    assert.equal(toUnits("6930.00000000"), 693000000000n);
    assert.equal(toUnits("12.5"), 1250000000n);
    assert.equal(toUnits("92233720368.54775807"), 9223372036854775807n);
  });

  it("reads numbers", () => {
    assert.equal(toUnits(20), 2000000000n);
    assert.equal(toUnits(0.1), 10000000n);
  });

  it("rejects what isn't an amount", () => {
    for (const value of [undefined, null, "", "abc", "-1", "1.123456789", "1e5", NaN, Infinity, -2, {}]) {
      assert.equal(toUnits(value), null, String(value));
    }
  });
});

describe("covers", () => {
  it("needs the amount plus the fees of each round", () => {
    // A round is at most 500 steps at 0.00000001 QORT each.
    assert.equal(covers(100001000n, 100000000n, 2n), true);
    assert.equal(covers(100000999n, 100000000n, 2n), false);
    assert.equal(covers(100000500n, 100000000n, 1n), true);
    assert.equal(covers(100000499n, 100000000n, 1n), false);
    assert.equal(covers(100000000n, 100000000n, 2n), false);
    assert.equal(covers(99999999n, 100000000n, 2n), false);
  });

  it("refuses a zero payment or zero rounds", () => {
    assert.equal(covers(100000n, 0n, 2n), false);
    assert.equal(covers(100000000n, 1n, 0n), false);
  });
});

describe("isOfferBacked", () => {
  it("hides the fake LTC offers", () => {
    for (const offer of FAKE_LTC_OFFERS) {
      assert.equal(isOfferBacked(offer), false, offer.qortalAtAddress);
    }
  });

  it("keeps an offer whose AT holds the amount", () => {
    assert.equal(isOfferBacked(BACKED_LTC_OFFER), true);
  });

  it("hides an offer whose AT spent part of the amount on fees", () => {
    assert.equal(isOfferBacked(FEES_SPENT_LTC_OFFER), false);
  });

  it("needs the fees of two AT rounds on top of the amount", () => {
    // 2 rounds of 500 steps at 0.00000001 QORT: 0.00001 QORT. Written out,
    // so a change to the fee constants fails here.
    assert.equal(isOfferBacked({ qortAmount: "1.00000000", qortBalance: "1.00001000" }), true);
    assert.equal(isOfferBacked({ qortAmount: "1.00000000", qortBalance: "1.00000999" }), false);
    assert.equal(isOfferBacked({ qortAmount: "1.00000000", qortBalance: "1.00000000" }), false);
  });

  it("hides an offer whose balance is unknown", () => {
    // The offers websocket sends no qortBalance.
    assert.equal(isOfferBacked({ qortAmount: "20.00000000" }), false);
    assert.equal(isOfferBacked(null), false);
  });
});

describe("isTimeoutLongEnough", () => {
  it("needs a trade timeout of 60 minutes or more", () => {
    assert.equal(MIN_TRADE_TIMEOUT_MINUTES, 60);
    // Live offers on 2026-12-14 use 60, 120, 1440 or 10080 minutes.
    for (const minutes of [60, 120, 1440, 10080]) {
      assert.equal(isTimeoutLongEnough(minutes), true, String(minutes));
    }
    for (const minutes of [59, 30, 5, 1, 0, -60, NaN]) {
      assert.equal(isTimeoutLongEnough(minutes), false, String(minutes));
    }
  });

  it("refuses a timeout that isn't a number", () => {
    for (const value of [undefined, null, "120", {}]) {
      assert.equal(isTimeoutLongEnough(value), false, String(value));
    }
  });
});

describe("whyOfferIsHidden", () => {
  it("shows a backed offer with a long enough timeout", () => {
    assert.equal(whyOfferIsHidden(BACKED_LTC_OFFER), null);
    assert.equal(whyOfferIsHidden({ ...BACKED_LTC_OFFER, tradeTimeout: 10080 }), null);
  });

  it("hides a backed offer whose timeout is too short", () => {
    assert.equal(whyOfferIsHidden({ ...BACKED_LTC_OFFER, tradeTimeout: 59 }), "shortTimeout");
    assert.equal(whyOfferIsHidden({ ...BACKED_LTC_OFFER, tradeTimeout: 5 }), "shortTimeout");
    // A short timeout is known from the websocket, before the balance is.
    assert.equal(
      whyOfferIsHidden({ ...BACKED_LTC_OFFER, qortBalance: undefined, tradeTimeout: 5 }),
      "shortTimeout"
    );
  });

  it("hides an offer until its balance and its timeout are known", () => {
    assert.equal(
      whyOfferIsHidden({ ...BACKED_LTC_OFFER, qortBalance: undefined }),
      "balanceUnknown"
    );
    assert.equal(
      whyOfferIsHidden({ ...BACKED_LTC_OFFER, tradeTimeout: undefined }),
      "timeoutUnknown"
    );
  });

  it("hides an offer whose amount isn't valid", () => {
    for (const qortAmount of [undefined, "0.00000000", "abc"]) {
      assert.equal(
        whyOfferIsHidden({ ...BACKED_LTC_OFFER, qortAmount }),
        "invalidAmount",
        String(qortAmount)
      );
    }
    assert.equal(whyOfferIsHidden(null), "invalidAmount");
  });

  it("tells an AT that holds less than it offers from one short only of the fees", () => {
    for (const offer of FAKE_LTC_OFFERS) {
      assert.equal(whyOfferIsHidden(offer), "underfunded", offer.qortalAtAddress);
      // Known to be short even before its timeout is known.
      assert.equal(
        whyOfferIsHidden({ ...offer, tradeTimeout: undefined }),
        "underfunded",
        offer.qortalAtAddress
      );
    }
    assert.equal(
      whyOfferIsHidden({ ...FEES_SPENT_LTC_OFFER, tradeTimeout: 120 }),
      "underfunded"
    );
    // Holds the amount, but not the 0.00001 QORT the two AT rounds need.
    for (const qortBalance of ["1.00000000", "1.00000999"]) {
      assert.equal(
        whyOfferIsHidden({ qortAmount: "1.00000000", qortBalance, tradeTimeout: 60 }),
        "feeShort",
        qortBalance
      );
    }
    assert.equal(
      whyOfferIsHidden({ qortAmount: "1.00000000", qortBalance: "1.00001000", tradeTimeout: 60 }),
      null
    );
  });
});

describe("describeHiddenOffers", () => {
  it("says nothing when no offer is hidden", () => {
    assert.equal(describeHiddenOffers({}), "");
    assert.equal(describeHiddenOffers({ underfunded: 0 }), "");
  });

  it("gives one sentence per reason, true for every offer it counts", () => {
    assert.equal(
      describeHiddenOffers({ underfunded: 6 }),
      "6 offers are hidden: their trade ATs don't hold the QORT they offer."
    );
    assert.equal(
      describeHiddenOffers({ balanceUnknown: 1, shortTimeout: 2, feeShort: 1 }),
      "1 offer is hidden: its trade AT holds the QORT it offers but not the AT fees to finish the trade. " +
        "2 offers are hidden: their trade timeouts are under 60 minutes, too short for a safe trade. " +
        "1 offer is hidden: its balance isn't known yet."
    );
    assert.equal(
      describeHiddenOffers({ timeoutUnknown: 1, invalidAmount: 2 }),
      "2 offers are hidden: their QORT amounts aren't valid. " +
        "1 offer is hidden: its trade timeout isn't known."
    );
  });
});

describe("whyOfferCannotBeBought", () => {
  const listed = {
    qortalAtAddress: BACKED_LTC_OFFER.qortalAtAddress,
    qortAmount: "20.00000000",
    foreignAmount: "1.86283180",
    tradeTimeout: 60,
  };
  const at = {
    ATAddress: BACKED_LTC_OFFER.qortalAtAddress,
    assetId: 0,
    isFinished: false,
    hadFatalError: false,
    isFrozen: false,
  };
  // The node's answers, as readFromNode gives them.
  const ok = <T>(data: T) => ({ status: "ok" as const, data });
  const NOT_FOUND = { status: "notFound" as const };
  const FAILED = { status: "failed" as const };
  const check = (trade: object, atData: object = at, coin = "LITECOIN") =>
    whyOfferCannotBeBought(listed, ok(trade), ok(atData), coin);

  it("lets a backed offer through", () => {
    assert.equal(check(BACKED_LTC_OFFER), null);
  });

  it("refuses an AT that doesn't hold the amount", () => {
    assert.equal(
      check({ ...BACKED_LTC_OFFER, qortBalance: "0.00999959" }),
      "its trade AT holds only 0.00999959 QORT"
    );
    assert.equal(
      check({ ...BACKED_LTC_OFFER, qortBalance: undefined }),
      "its trade AT's balance is unknown"
    );
  });

  it("refuses an AT that holds the amount but not the AT fees", () => {
    assert.equal(
      check({ ...BACKED_LTC_OFFER, qortBalance: "20.00000999" }),
      "its trade AT holds the QORT it offers but not the AT fees to finish the trade"
    );
  });

  it("says so when the node doesn't know the AT", () => {
    for (const [trade, atRead] of [
      [NOT_FOUND, ok(at)],
      [ok(BACKED_LTC_OFFER), NOT_FOUND],
      [NOT_FOUND, FAILED],
    ] as const) {
      assert.equal(
        whyOfferCannotBeBought(listed, trade, atRead, "LITECOIN"),
        "the node doesn't know its trade AT"
      );
    }
  });

  it("refuses when the node doesn't answer", () => {
    assert.equal(
      whyOfferCannotBeBought(listed, FAILED, ok(at), "LITECOIN"),
      "it couldn't be checked on the node"
    );
    assert.equal(
      whyOfferCannotBeBought(listed, ok(BACKED_LTC_OFFER), FAILED, "LITECOIN"),
      "it couldn't be checked on the node"
    );
    assert.equal(
      whyOfferCannotBeBought(listed, ok(null), ok(at), "LITECOIN"),
      "it couldn't be checked on the node"
    );
    assert.equal(
      check({ ...BACKED_LTC_OFFER, qortalAtAddress: "AOther" }),
      "the node returned a different trade"
    );
  });

  it("refuses an offer whose trade timeout is too short", () => {
    assert.equal(
      whyOfferCannotBeBought(
        { ...listed, tradeTimeout: 5 },
        ok({ ...BACKED_LTC_OFFER, tradeTimeout: 5 }),
        ok(at),
        "LITECOIN"
      ),
      "its trade timeout is only 5 minutes (a safe trade needs 60 or more)"
    );
    assert.equal(
      whyOfferCannotBeBought(
        { ...listed, tradeTimeout: undefined },
        ok({ ...BACKED_LTC_OFFER, tradeTimeout: undefined }),
        ok(at),
        "LITECOIN"
      ),
      "its trade timeout is unknown"
    );
  });

  it("refuses an offer that someone took", () => {
    assert.equal(check({ ...BACKED_LTC_OFFER, mode: "TRADING" }), "it is no longer on offer");
  });

  it("refuses an offer for another coin", () => {
    assert.equal(check(BACKED_LTC_OFFER, at, "DOGECOIN"), "it isn't an offer for this coin");
  });

  it("refuses an AT that has stopped", () => {
    for (const flag of ["isFinished", "hadFatalError", "isFrozen"]) {
      assert.equal(
        check(BACKED_LTC_OFFER, { ...at, [flag]: true }),
        "its trade AT has stopped",
        flag
      );
    }
    assert.equal(check(BACKED_LTC_OFFER, { ...at, assetId: 1 }), "its trade AT has stopped");
  });

  it("refuses an offer whose terms differ from the list", () => {
    for (const change of [
      { qortAmount: "21.00000000" },
      { expectedForeignAmount: "1.86283181" },
      { expectedForeignAmount: "0.00000000" },
      { tradeTimeout: 120 },
    ]) {
      assert.equal(
        check({ ...BACKED_LTC_OFFER, ...change }),
        "its terms changed",
        JSON.stringify(change)
      );
    }
  });

  it("prefers foreignAmount to expectedForeignAmount", () => {
    assert.equal(
      listedForeignAmount({ foreignAmount: "1.86283180", expectedForeignAmount: "9" }),
      "1.86283180"
    );
    assert.equal(listedForeignAmount({ expectedForeignAmount: "1.86283180" }), "1.86283180");
    // ?? keeps a foreignAmount that is there but empty, where || would swap it.
    assert.equal(listedForeignAmount({ foreignAmount: "", expectedForeignAmount: "9" }), "");
    assert.equal(listedForeignAmount({}), undefined);
    assert.equal(listedForeignAmount(null), undefined);
  });

  it("reads the listed foreign amount under either of Core's names", () => {
    // GET /crosschain/tradeoffers sends expectedForeignAmount only.
    const { foreignAmount, ...restListed } = listed;
    const fromRest = { ...restListed, expectedForeignAmount: foreignAmount };
    assert.equal(
      whyOfferCannotBeBought(fromRest, ok(BACKED_LTC_OFFER), ok(at), "LITECOIN"),
      null
    );
    assert.equal(
      whyOfferCannotBeBought(
        { ...fromRest, expectedForeignAmount: "1.86283181" },
        ok(BACKED_LTC_OFFER),
        ok(at),
        "LITECOIN"
      ),
      "its terms changed"
    );
  });

  it("refuses an empty foreignAmount instead of reading expectedForeignAmount", () => {
    // The refusal is what matters here; its reason is approximate. An amount
    // that can't be read can't be compared with the node's, so it is refused
    // as if it had changed. Core sends every amount as a string such as
    // "1.86283180" (its AmountTypeAdapter), so only a malformed row gets here.
    assert.equal(
      whyOfferCannotBeBought(
        { ...listed, foreignAmount: "", expectedForeignAmount: listed.foreignAmount },
        ok(BACKED_LTC_OFFER),
        ok(at),
        "LITECOIN"
      ),
      "its terms changed"
    );
  });

  it("counts a timeout the listed offer didn't have as a change of terms", () => {
    assert.equal(
      whyOfferCannotBeBought(
        { ...listed, tradeTimeout: undefined },
        ok(BACKED_LTC_OFFER),
        ok(at),
        "LITECOIN"
      ),
      "its terms changed"
    );
  });
});
