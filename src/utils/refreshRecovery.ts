import { RecoveryRecord } from "./tradeState";

export async function refreshRecoveryRecords(rows: RecoveryRecord[], signal: AbortSignal, request = fetch): Promise<RecoveryRecord[]> {
  let cursor = 0;
  const result = [...rows];
  const currentNode = window.location.origin;
  const worker = async () => {
    while (cursor < rows.length && !signal.aborted) {
      const index = cursor++;
      const row = rows[index];
      // Gateway orders may have been sent to a different node; never trust its local tradebot as proof of refund.
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(abort, 20000);
      try {
        const response = await request(`/crosschain/trade/${encodeURIComponent(row.qortalAtAddress)}`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Status request returned HTTP ${response.status}`);
        const data = await response.json();
        if (!data || typeof data.mode !== "string") throw new Error("Invalid trade status response");
        result[index] = { ...row, tradeInfo: data, statusError: undefined, observedOnNode: currentNode };
      } catch {
        result[index] = { ...row, statusError: "Status unavailable; order record retained" };
      } finally {
        clearTimeout(timer); signal.removeEventListener("abort", abort);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, rows.length) }, worker));
  return result;
}
