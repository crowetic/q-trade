/**
 * Reads Core's API from the node serving the app, then from the public node,
 * with a time limit on each request.
 */

/**
 * The public node the order book falls back to, and the only one it uses on a
 * gateway. Its HTTP base and its websocket URLs are both built from this host.
 */
export const PUBLIC_NODE_HOST = "appnode.qortal.org";
export const PUBLIC_NODE = `https://${PUBLIC_NODE_HOST}`;

/**
 * Where to read Core's API, in order. The relative base is the node serving
 * the app; under the dev server it doesn't reach a node, hence the public node
 * after it.
 */
export const nodeBases = (isUsingGateway: boolean) =>
  isUsingGateway ? [PUBLIC_NODE] : ["", PUBLIC_NODE];

/**
 * What a read gave: the node's answer, a node saying the address doesn't
 * exist, or no usable answer from any node.
 */
export type NodeRead<T> =
  | { status: "ok"; data: T }
  | { status: "notFound" }
  | { status: "failed" };

/**
 * Core's `ApiError.ADDRESS_UNKNOWN(124, 404)`, in
 * src/main/java/org/qortal/api/ApiError.java. `CrossChainResource.getTrade()`
 * (GET /crosschain/trade/{ataddress}) throws it when
 * `ATRepository.fromATAddress()` finds no AT at the address.
 */
const ADDRESS_UNKNOWN = 124;

/**
 * GETs a Core API path from each node in turn, giving each `timeoutMs` to send
 * its whole answer, and returns the first JSON answer. A node that says the AT
 * doesn't exist ends the search as "notFound": GET /crosschain/trade/
 * {atAddress} answers 404 with ADDRESS_UNKNOWN, and GET /at/{atAddress} an
 * empty 204 (`AtResource.getByAddress()` returns the null that
 * `ATRepository.fromATAddress()` gives). Anything else (no answer in time, a
 * network error, another status, an empty or non-JSON body on another path)
 * moves on to the next node, and the read "failed" when none is left.
 */
export const readFromNode = async <T>(
  path: string,
  { isUsingGateway, timeoutMs }: { isUsingGateway: boolean; timeoutMs: number }
): Promise<NodeRead<T>> => {
  for (const base of nodeBases(isUsingGateway)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${base}${path}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (response.status === 204 && path.startsWith("/at/")) {
        return { status: "notFound" };
      }
      const body = await response.json();
      if (response.ok) return { status: "ok", data: body as T };
      if (response.status === 404 && body?.error === ADDRESS_UNKNOWN) {
        return { status: "notFound" };
      }
    } catch (error) {
      // No answer in time, a network error, or a body that isn't JSON.
    } finally {
      clearTimeout(timer);
    }
  }
  return { status: "failed" };
};
