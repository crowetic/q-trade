import { fromAtomic } from "./amounts";

const tickers: Record<string, string> = {
  BITCOIN: "BTC", LITECOIN: "LTC", DOGECOIN: "DOGE", DIGIBYTE: "DGB",
  RAVENCOIN: "RVN", PIRATECHAIN: "ARRR",
};
export const tradeTicker = (blockchain: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(tickers, blockchain) ? tickers[blockchain] : undefined;

export function parseAtomicFee(value: unknown): number | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    if ("error" in value) return null;
    value = "value" in value ? value.value : null;
  }
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !/^\d+$/.test(value.trim())) return null;
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
}

export function formatTradeFee(value: unknown, ticker?: string): string {
  const amount = parseAtomicFee(value);
  if (amount === null) return "Unavailable";
  return ticker ? `${fromAtomic(BigInt(amount))} ${ticker}` : `${amount} atomic units (coin unavailable)`;
}

export type ArrrTradeFees = { fundingFee: number; spendFee: number; totalFee: number };
export function parseArrrTradeFees(value: unknown): ArrrTradeFees | null {
  if (!value || typeof value !== "object" || "error" in value) return null;
  const fundingFee = parseAtomicFee("fundingFee" in value ? value.fundingFee : null);
  const spendFee = parseAtomicFee("refundFee" in value ? value.refundFee : null);
  if (fundingFee === null || spendFee === null || !Number.isSafeInteger(fundingFee + spendFee)) return null;
  return { fundingFee, spendFee, totalFee: fundingFee + spendFee };
}

export type FeeAnnouncement = { atAddress: string; fee: number; timestamp: number };
export function parseFeeAnnouncements(value: unknown): FeeAnnouncement[] {
  if (!Array.isArray(value) || value.length > 1024) throw new Error("Invalid fee announcements");
  const seen = new Set<string>();
  return value.map(row => {
    const fee = parseAtomicFee(row?.fee);
    if (typeof row?.atAddress !== "string" || !row.atAddress || row.atAddress.length > 64
      || seen.has(row.atAddress) || fee === null || fee > 0x7fffffff
      || !Number.isSafeInteger(row.timestamp) || row.timestamp <= 0) throw new Error("Invalid fee announcement");
    seen.add(row.atAddress);
    return { atAddress: row.atAddress, fee, timestamp: row.timestamp };
  });
}
