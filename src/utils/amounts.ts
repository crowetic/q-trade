const SCALE = 100000000n;

export function toAtomic(value: string | number): bigint {
  const text = typeof value === "number" && Number.isFinite(value) ? value.toFixed(8) : String(value);
  if (typeof value === "number" && Number(text) !== value) throw new Error("Amount has more than eight decimal places");
  if (!/^\d+(\.\d{1,8})?$/.test(text)) throw new Error("Enter a positive amount with up to eight decimal places");
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * SCALE + BigInt(fraction.padEnd(8, "0"));
}

export function fromAtomic(value: bigint): string {
  return `${value / SCALE}.${(value % SCALE).toString().padStart(8, "0")}`;
}

export function sellTotal(amount: string, price: string): string {
  const product = toAtomic(amount) * toAtomic(price);
  if (product % SCALE !== 0n) throw new Error("The total must be representable with eight decimal places");
  return fromAtomic(product / SCALE);
}

export function totalWithFees(amounts: (string | number)[], feeAtomic: string | number): string {
  const fee = BigInt(feeAtomic);
  return fromAtomic(amounts.reduce((total, value) => total + toAtomic(value) + fee, 0n));
}
