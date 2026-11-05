import { useEffect, useState } from "react";
import { ArrrTradeFees, parseArrrTradeFees } from "../utils/tradeFees";

export function useArrrTradeFee(coin: string) {
  const [fee, setFee] = useState<ArrrTradeFees | null>(null);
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
        const quote = parseArrrTradeFees(await response.json());
        if (!quote) throw new Error("Invalid ARRR fee estimate");
        if (!stopped) setFee(quote);
      } catch { if (!stopped) setFee(null); }
      finally { clearTimeout(timer); if (!stopped) retry = setTimeout(load, 15000); }
    };
    setFee(null); load();
    return () => { stopped = true; clearTimeout(retry); active?.abort(); };
  }, [coin]);
  return coin === "PIRATECHAIN" ? fee : null;
}
