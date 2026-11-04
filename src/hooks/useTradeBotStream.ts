import { useEffect, useState } from "react";
import { mergeBotStates, TradeBotState } from "../utils/tradeState";
import { subscribeJsonSocket } from "../utils/websocket";

const EMPTY: TradeBotState[] = [];

export function useTradeBotStream(account: string, coin: string) {
  const [snapshot, setSnapshot] = useState<{ scope: string; states: TradeBotState[] }>({ scope: "", states: [] });
  const scope = `${account}:${coin}`;
  useEffect(() => {
    if (!account || !coin) return;
    return subscribeJsonSocket<TradeBotState[]>(`${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/websockets/crosschain/tradebot?foreignBlockchain=${coin}`, (incoming, initial) => {
      if (!Array.isArray(incoming)) return;
      setSnapshot(previous => ({ scope, states: mergeBotStates(initial || previous.scope !== scope ? [] : previous.states, incoming, account) }));
    });
  }, [account, coin, scope]);
  return snapshot.scope === scope ? snapshot.states : EMPTY;
}
