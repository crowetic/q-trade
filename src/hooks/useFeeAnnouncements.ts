import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FeeAnnouncement, parseFeeAnnouncements } from "../utils/tradeFees";
import { errorMessage } from "../utils/tradeState";
import { subscribeJsonSocket } from "../utils/websocket";

export async function readFeeJson(url: string, signal: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) controller.abort();
  const timer = setTimeout(abort, 20000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error("Unable to load fee data from Core");
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

export function useFeeAnnouncements(address: string) {
  const scope = useMemo(() => ({ address }), [address]);
  const current = useRef(scope);
  current.current = scope;
  const sequence = useRef(0);
  const active = useRef<AbortController | null>(null);
  const [state, setState] = useState<{ scope: typeof scope; rows: FeeAnnouncement[]; loading: boolean; error: string }>();
  const refresh = useCallback(async () => {
    if (!address || current.current !== scope) return;
    const request = ++sequence.current;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setState(previous => ({ scope, rows: previous?.scope === scope ? previous.rows : [], loading: true, error: "" }));
    try {
      const rows = parseFeeAnnouncements(await readFeeJson(`/crosschain/unsignedfees/${encodeURIComponent(address)}`, controller.signal));
      if (!controller.signal.aborted && current.current === scope && request === sequence.current)
        setState({ scope, rows, loading: false, error: "" });
    } catch (error) {
      if (!controller.signal.aborted && current.current === scope && request === sequence.current)
        setState(previous => ({ scope, rows: previous?.scope === scope ? previous.rows : [], loading: false, error: errorMessage(error) }));
    }
  }, [address, scope]);

  useEffect(() => {
    if (!address) return;
    void refresh();
    const url = `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/websockets/crosschain/unsignedfees`;
    const dispose = subscribeJsonSocket<{ address: string; positive: boolean }>(url, data => {
      if (data.address === address) void refresh();
    });
    const interval = setInterval(() => void refresh(), 60000);
    return () => { dispose(); clearInterval(interval); active.current?.abort(); };
  }, [address, refresh]);
  const visible = state?.scope === scope ? state : { rows: [], loading: !!address, error: "" };
  return { ...visible, refresh };
}
