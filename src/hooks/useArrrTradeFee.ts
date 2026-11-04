import { useEffect, useState } from "react";

export function useArrrTradeFee(coin: string) {
  const [fee, setFee] = useState<number | null>(null);
  useEffect(() => {
    if (coin !== "PIRATECHAIN") return;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;
    let active: AbortController;
    const load = async () => {
      active = new AbortController();
      const timer = setTimeout(() => active.abort(), 20000);
      try {
        const response = await fetch("/crosschain/arrr/tradefees", { signal: active.signal });
        if (!response.ok) throw new Error("Unable to estimate ARRR trade fees");
        const data = await response.json();
        if (![data.fundingFee, data.refundFee].every(value => Number.isSafeInteger(value) && value >= 0)) throw new Error("Invalid ARRR fee estimate");
        const total = data.fundingFee + data.refundFee;
        if (!Number.isSafeInteger(total)) throw new Error("Invalid ARRR fee total");
        if (!stopped) setFee(total);
      } catch { if (!stopped) setFee(null); }
      finally { clearTimeout(timer); if (!stopped) retry = setTimeout(load, 15000); }
    };
    setFee(null); load();
    return () => { stopped = true; clearTimeout(retry); active?.abort(); };
  }, [coin]);
  return fee;
}
