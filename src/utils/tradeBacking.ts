/**
 * Checks that a cross-chain trade offer can be bought safely: its AT holds the
 * QORT it advertises, and its trade timeout leaves the buyer time to redeem.
 *
 * An offer's `qortAmount` is only what the seller wrote into the trade AT.
 * What the buyer can actually receive is the AT's own balance, `qortBalance`.
 * An AT that holds less still accepts a buyer, and Core 6.1.9's trade bot then
 * sends the buyer's secret to it, which lets the seller take the buyer's coins.
 *
 * The rule is Core's `TradeBacking.covers()` (develop,
 * src/main/java/org/qortal/crosschain/TradeBacking.java): the balance must
 * hold the amount plus the fees of one full AT execution round to lock the
 * trade and another to redeem it.
 */

import type { NodeRead } from "./nodeFetch";

/**
 * Core's AT fees: `ciyamAtSettings` in src/main/resources/blockchain.json,
 * "feePerStep": "0.00000001" (here in units of 0.00000001 QORT) and
 * "maxStepsPerRound": 500, which Core reads as `BlockChain.CiyamAtSettings`.
 */
export const AT_FEE_PER_STEP = 1n;
export const AT_MAX_STEPS_PER_ROUND = 500n;

/** Execution rounds an offer must still pay for: one to lock, one to redeem. */
export const OFFER_ROUNDS = 2n;

const UNITS_PER_QORT = 100000000n;
const AMOUNT_PATTERN = /^(\d+)(?:\.(\d{1,8}))?$/;

/**
 * An amount as Core's API sends it ("12.50000000", or a number) in units of
 * 0.00000001, or null when it isn't a valid amount.
 */
export const toUnits = (value: unknown): bigint | null => {
  let text: string;
  if (typeof value === "string") {
    text = value.trim();
  } else if (typeof value === "number" && Number.isFinite(value)) {
    text = value.toFixed(8);
  } else {
    return null;
  }
  const match = AMOUNT_PATTERN.exec(text);
  if (!match) return null;
  const fraction = (match[2] ?? "").padEnd(8, "0");
  return BigInt(match[1]) * UNITS_PER_QORT + BigInt(fraction);
};

/** Core's `TradeBacking.covers(balance, payment, rounds)`. */
export const covers = (
  balance: bigint,
  payment: bigint,
  rounds: bigint
): boolean =>
  payment > 0n &&
  balance >= payment &&
  rounds > 0n &&
  (balance - payment) / rounds / AT_MAX_STEPS_PER_ROUND >= AT_FEE_PER_STEP;

export interface OfferAmounts {
  qortAmount?: unknown;
  qortBalance?: unknown;
}

/**
 * True when the offer's AT holds the QORT it advertises, plus the fees.
 * An offer whose balance isn't known is not backed.
 */
export const isOfferBacked = (offer: OfferAmounts | null | undefined) => {
  const amount = toUnits(offer?.qortAmount);
  const balance = toUnits(offer?.qortBalance);
  return amount !== null && balance !== null && covers(balance, amount, OFFER_ROUNDS);
};

/**
 * The shortest trade timeout, in minutes, an offer may have. Core's trade bot
 * won't create an offer with less, but Core 6.1.9 lets a buyer take one. Once
 * the seller locks the trade, the AT refunds the seller after half the
 * timeout. With a timeout of a few minutes that comes before the buyer's
 * redeem message is processed, and the secret in that message then lets the
 * seller take the buyer's coins as well. Core develop won't send the secret
 * with fewer than 4 blocks left (`TradeBacking.hasRedemptionWindow()`).
 */
export const MIN_TRADE_TIMEOUT_MINUTES = 60;

/** True when a trade timeout, in minutes, leaves the buyer time to redeem. */
export const isTimeoutLongEnough = (tradeTimeout: unknown) =>
  typeof tradeTimeout === "number" && tradeTimeout >= MIN_TRADE_TIMEOUT_MINUTES;

/** Why the order book hides an offer. */
export type HiddenReason =
  | "shortTimeout"
  | "invalidAmount"
  | "balanceUnknown"
  | "timeoutUnknown"
  | "underfunded"
  | "feeShort";

/** An offer's amounts and trade timeout, as far as they are known. */
export interface OfferTerms extends OfferAmounts {
  tradeTimeout?: unknown;
}

/**
 * Why the order book hides an offer, or null when it shows it, from the two
 * rules above (`isTimeoutLongEnough`, `isOfferBacked`). The reason returned
 * is always true of the offer, so the note under the order book can say it.
 * An offer whose balance or trade timeout isn't known yet stays hidden until
 * it is.
 */
export const whyOfferIsHidden = (
  offer: OfferTerms | null | undefined
): HiddenReason | null => {
  const tradeTimeout = offer?.tradeTimeout;
  if (typeof tradeTimeout === "number" && !isTimeoutLongEnough(tradeTimeout)) {
    return "shortTimeout";
  }
  const amount = toUnits(offer?.qortAmount);
  if (amount === null || amount <= 0n) return "invalidAmount";
  const balance = toUnits(offer?.qortBalance);
  if (balance === null) return "balanceUnknown";
  if (!isOfferBacked(offer)) return balance < amount ? "underfunded" : "feeShort";
  if (typeof tradeTimeout !== "number") return "timeoutUnknown";
  return null;
};

// Each reason in the note under the order book: [one offer, several offers].
const HIDDEN_OFFER_NOTES: Record<HiddenReason, [string, string]> = {
  underfunded: [
    "its trade AT doesn't hold the QORT it offers",
    "their trade ATs don't hold the QORT they offer",
  ],
  feeShort: [
    "its trade AT holds the QORT it offers but not the AT fees to finish the trade",
    "their trade ATs hold the QORT they offer but not the AT fees to finish the trade",
  ],
  shortTimeout: [
    `its trade timeout is under ${MIN_TRADE_TIMEOUT_MINUTES} minutes, too short for a safe trade`,
    `their trade timeouts are under ${MIN_TRADE_TIMEOUT_MINUTES} minutes, too short for a safe trade`,
  ],
  invalidAmount: [
    "its QORT amount isn't valid",
    "their QORT amounts aren't valid",
  ],
  balanceUnknown: [
    "its balance isn't known yet",
    "their balances aren't known yet",
  ],
  timeoutUnknown: [
    "its trade timeout isn't known",
    "their trade timeouts aren't known",
  ],
};

/** The note under the order book: how many offers are hidden, and why. */
export const describeHiddenOffers = (
  counts: Partial<Record<HiddenReason, number>>
): string =>
  (Object.keys(HIDDEN_OFFER_NOTES) as HiddenReason[])
    .filter((reason) => (counts[reason] ?? 0) > 0)
    .map((reason) =>
      counts[reason] === 1
        ? `1 offer is hidden: ${HIDDEN_OFFER_NOTES[reason][0]}.`
        : `${counts[reason]} offers are hidden: ${HIDDEN_OFFER_NOTES[reason][1]}.`
    )
    .join(" ");

/**
 * An offer as the order book lists it. The offers websocket calls the foreign
 * amount `foreignAmount`, and GET /crosschain/tradeoffers
 * `expectedForeignAmount`.
 */
export interface ListedOffer {
  qortalAtAddress?: string;
  qortAmount?: unknown;
  foreignAmount?: unknown;
  expectedForeignAmount?: unknown;
  tradeTimeout?: number;
}

/**
 * A listed offer's foreign amount under either of Core's names:
 * `foreignAmount` when it has one, else `expectedForeignAmount`.
 */
export const listedForeignAmount = (
  offer: ListedOffer | null | undefined
): unknown => offer?.foreignAmount ?? offer?.expectedForeignAmount;

/** GET /crosschain/trade/{atAddress} */
export interface TradeData {
  qortalAtAddress?: string;
  foreignBlockchain?: string;
  mode?: string;
  qortAmount?: unknown;
  qortBalance?: unknown;
  expectedForeignAmount?: unknown;
  tradeTimeout?: number;
}

/** GET /at/{atAddress} */
export interface AtData {
  ATAddress?: string;
  assetId?: number;
  isFinished?: boolean;
  hadFatalError?: boolean;
  isFrozen?: boolean;
}

// What the buy dialog says for each reason the order book hides an offer.
const BUY_REFUSALS: Record<HiddenReason, (trade: TradeData) => string> = {
  shortTimeout: (trade) =>
    `its trade timeout is only ${trade.tradeTimeout} minutes (a safe trade needs ${MIN_TRADE_TIMEOUT_MINUTES} or more)`,
  invalidAmount: () => "its QORT amount isn't valid",
  balanceUnknown: () => "its trade AT's balance is unknown",
  timeoutUnknown: () => "its trade timeout is unknown",
  underfunded: (trade) => `its trade AT holds only ${trade.qortBalance} QORT`,
  feeShort: () =>
    "its trade AT holds the QORT it offers but not the AT fees to finish the trade",
};

/**
 * Why an offer the user picked can't be bought, judged on the node's answers
 * to GET /crosschain/trade/{atAddress} and GET /at/{atAddress} just now, or
 * null when it can be. Follows Core's `TradeBacking.currentOffer()`, then
 * applies the order book's own rules (`whyOfferIsHidden`) to the answers.
 */
export const whyOfferCannotBeBought = (
  listed: ListedOffer,
  tradeRead: NodeRead<TradeData>,
  atRead: NodeRead<AtData>,
  foreignBlockchain: string
): string | null => {
  // Core answers both reads from `ATRepository.fromATAddress()`, so either one
  // saying the AT doesn't exist means the node has no AT at this address: there
  // is none, or the node hasn't caught up. A stopped AT is still found, and
  // gets its own reason below.
  if (tradeRead.status === "notFound" || atRead.status === "notFound") {
    return "the node doesn't know its trade AT";
  }
  if (tradeRead.status !== "ok" || atRead.status !== "ok") {
    return "it couldn't be checked on the node";
  }
  const trade = tradeRead.data;
  const at = atRead.data;
  if (!trade || !at) return "it couldn't be checked on the node";
  if (
    !listed?.qortalAtAddress ||
    trade.qortalAtAddress !== listed.qortalAtAddress ||
    at.ATAddress !== listed.qortalAtAddress
  ) {
    return "the node returned a different trade";
  }
  if (trade.foreignBlockchain !== foreignBlockchain) {
    return "it isn't an offer for this coin";
  }
  if (trade.mode !== "OFFERING") return "it is no longer on offer";
  if (at.assetId !== 0 || at.isFinished || at.hadFatalError || at.isFrozen) {
    return "its trade AT has stopped";
  }
  const qortAmount = toUnits(trade.qortAmount);
  const foreignAmount = toUnits(trade.expectedForeignAmount);
  if (
    qortAmount === null ||
    foreignAmount === null ||
    foreignAmount <= 0n ||
    qortAmount !== toUnits(listed.qortAmount) ||
    foreignAmount !== toUnits(listedForeignAmount(listed)) ||
    trade.tradeTimeout !== listed.tradeTimeout
  ) {
    return "its terms changed";
  }
  const hidden = whyOfferIsHidden(trade);
  return hidden ? BUY_REFUSALS[hidden](trade) : null;
};
