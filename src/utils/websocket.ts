/**
 * Parses data messages from Qortal WebSockets.
 *
 * The cross-chain sockets use text frames for their keepalive response
 * (`pong`), while trade updates are JSON. Control frames must not reach the
 * JSON parser.
 */
export const parseWebSocketJson = <T>(data: unknown): T | null => {
  if (data === "pong") {
    return null;
  }

  if (typeof data !== "string") {
    console.warn("Ignoring non-text WebSocket message.");
    return null;
  }

  try {
    return JSON.parse(data) as T;
  } catch {
    console.warn("Ignoring unexpected non-JSON WebSocket message.");
    return null;
  }
};

/** Own the socket and all timers together; disposed connections cannot reconnect or publish. */
export function subscribeJsonSocket<T>(url: string, receive: (data: T, initial: boolean) => void) {
  let stopped = false;
  let socket: WebSocket;
  let reconnect: ReturnType<typeof setTimeout>;
  let ping: ReturnType<typeof setInterval>;
  let delay = 1000;
  const connect = () => {
    if (stopped) return;
    const connection = new WebSocket(url);
    socket = connection;
    let initial = true;
    connection.onopen = () => {
      if (stopped) return;
      delay = 1000;
      ping = setInterval(() => { if (connection.readyState === WebSocket.OPEN) connection.send("ping"); }, 295000);
    };
    connection.onmessage = event => {
      if (stopped || connection !== socket) return;
      const data = parseWebSocketJson<T>(event.data);
      if (data === null) return;
      receive(data, initial); initial = false;
    };
    connection.onclose = () => {
      clearInterval(ping);
      if (!stopped) { reconnect = setTimeout(connect, delay); delay = Math.min(delay * 2, 30000); }
    };
    connection.onerror = () => connection.close();
  };
  connect();
  return () => { stopped = true; clearTimeout(reconnect); clearInterval(ping); socket?.close(1000, "forced"); };
}

export function mergeOffers<T extends { qortalAtAddress: string; foreignBlockchain: string; mode: string; tradePresenceExpiry?: number }>(previous: T[], updates: T[], coin: string, initial = false): T[] {
  const prior = new Map(previous.map(row => [row.qortalAtAddress, row]));
  const rows = initial ? new Map<string, T>() : new Map(prior);
  for (const row of updates) {
    if (row.foreignBlockchain !== coin) continue;
    const address = row.qortalAtAddress;
    if (row.mode !== "OFFERING") {
      rows.delete(address);
      prior.delete(address);
      continue;
    }
    // Socket summaries can omit the REST presence expiry, even on reconnect.
    const existing = rows.get(address) ?? prior.get(address);
    const expiry = existing?.foreignBlockchain === coin ? existing.tradePresenceExpiry : undefined;
    rows.set(address, row.tradePresenceExpiry == null && expiry != null
      ? { ...row, tradePresenceExpiry: expiry }
      : row);
  }
  return [...rows.values()];
}
