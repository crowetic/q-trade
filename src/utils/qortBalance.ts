/** Core can return a JSON BigDecimal wrapper or a plain numeric balance. */
export function parseQortBalance(response: unknown): number | null {
  let value = response;
  if (typeof response === "object" && response !== null && !Array.isArray(response)) {
    if ("error" in response) return null;
    value = "value" in response ? response.value : null;
  }
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string") {
    if (!/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value.trim())) return null;
  }
  const balance = Number(value);
  return Number.isFinite(balance) && balance >= 0 ? balance : null;
}
