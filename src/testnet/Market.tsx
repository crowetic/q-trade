import { useEffect, useRef, useState } from "react";
import { Job, market, MarketCommand, Order } from "./bridge";

function canonical(value: string) {
  return value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
}

export function Market({ online }: { online: boolean }) {
  const [qort, setQort] = useState("0.1");
  const [xmr, setXmr] = useState("0.05");
  const [orders, setOrders] = useState<Order[]>();
  const [jobs, setJobs] = useState<Job[]>();
  const [account, setAccount] = useState("");
  const [more, setMore] = useState<number | null>(null);
  // No account or transaction data is kept in the Q-App. Retain a
  // reconciliation reminder across visibility changes and tab reloads.
  const [checkSales, setCheckSales] = useState(() => {
    try { return sessionStorage.getItem("checkXmrListing") === "1"; } catch { return false; }
  });
  function reconcile(value: boolean) {
    setCheckSales(value);
    try { sessionStorage.setItem("checkXmrListing", value ? "1" : "0"); } catch { /* in-memory reminder */ }
  }
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const generation = useRef(0);
  const active = useRef(false);

  useEffect(() => {
    if (!online) {
      generation.current++;
      setJobs(undefined);
      setAccount("");
      setOrders(undefined);
      setMore(null);
      setNotice("");
    }
  }, [online]);

  async function run(cmd: MarketCommand) {
    if (!online || active.current || (cmd.leg === "sell" && checkSales)) return;
    if (cmd.leg === "sell") reconcile(true);
    active.current = true;
    const id = generation.current;
    setPending(true);
    setNotice("");
    try {
      const result = await market(cmd);
      if (generation.current !== id) return;
      if (result.kind === "orders" && cmd.leg === "orders") {
        setOrders(previous => {
          const all = cmd.offset ? [...(previous ?? []), ...result.orders] : result.orders;
          return [...new Map(all.map(row => [row.signature, row])).values()];
        });
        setMore(result.next);
      } else if (result.kind === "jobs") {
        reconcile(false);
        setAccount(result.account);
        setJobs(result.jobs);
      } else if ("signature" in result) {
        setNotice("Submitted to Core. Check My orders before retrying. Transaction · " + result.signature);
        setOrders(undefined);
        setMore(null);
        setJobs(undefined);
      }
    } catch {
      if (generation.current === id) {
        if (cmd.leg === "orders") {
          setOrders(undefined);
          setMore(null);
          setNotice("Market unavailable. Check that Hub and Core support public XMR orders.");
        } else {
          setNotice("No confirmed result. Check approvals, wallet sync and My orders before retrying.");
        }
      }
    } finally {
      active.current = false;
      setPending(false);
    }
  }

  return <section className="trade">
    <div className="row"><h2>QORT sell orders</h2><b>Monero stagenet</b></div>
    <p role="alert">XMR funding is paused. Listings lock test QORT and bids cost a Qortal transaction fee.
      A bid alone does not guarantee selection.</p>
    <fieldset disabled={!online || pending}>
      <div className="buttons">
        <button onClick={() => run({ leg: "orders", offset: 0 })}>Refresh sell orders</button>
        <button className="secondary" onClick={() => run({ leg: "jobs" })}>My orders</button>
      </div>
      {checkSales && <p role="alert">Check My orders in the original Hub account before listing again.
        A previous approval may already have locked QORT.</p>}
      {orders && !orders.length && <p>{more === null ? "No confirmed offers available." : "No open offers in these results. Check the next page."}</p>}
      {orders?.map(order => <article key={order.signature}>
        <div className="row"><h3>{order.qort} QORT for {order.xmr} XMR</h3>
          {account === order.seller ? <b>Your listing</b> : <button onClick={() => run({ leg: "buy", signature: order.signature })}>Bid for QORT</button>}
        </div>
        <p>Seller · <code>{order.seller}</code><br/>AT · <code>{order.at}</code><br/>Expires at block {order.deadline}</p>
      </article>)}
      {more !== null && <button className="secondary" onClick={() => run({ leg: "orders", offset: more })}>More orders</button>}
      <details>
        <summary>Sell test QORT</summary>
        <p>Keep Hub unlocked for buyer selection. Selection only reserves this order.
          The AT returns the remaining test QORT at expiry even if Hub is offline, provided the seller has not activated settlement. Allow 0.1 extra QORT for execution and 0.06 for fees.</p>
        <form onSubmit={event => {
          event.preventDefault();
          void run({ leg: "sell", qort: canonical(qort), xmr: canonical(xmr) });
        }}>
          <div className="row">
            <label>QORT to sell<input required type="number" min="0.00000001" max="1" step="0.00000001"
              value={qort} onChange={e => setQort(e.target.value)} /></label>
            <label>Total XMR requested<input required type="number" min="0.010000000001" max="1" step="0.000000000001"
              value={xmr} onChange={e => setXmr(e.target.value)} /></label>
          </div>
          <button disabled={checkSales}>Review listing in Hub</button>
        </form>
      </details>
      {jobs && <>
        <h3>My orders</h3>
        <p>Hub tracks these orders in this profile. Refresh with My orders to see the latest bot status.</p>
        {!jobs.length && <p>No saved orders for this account.</p>}
        {jobs.map(job => <article key={job.signature}>
          <div className="row"><b>{job.role} · {job.qort} QORT for {job.xmr} XMR</b><span>{job.stage}</span></div>
          <p>AT · <code>{job.at}</code><br/>Deadline · {job.deadline}<br/>Deployment · <code>{job.signature}</code></p>
          {job.role === "seller" && ["Listed", "Cancellation pending", "Waiting for selection or expiry"].includes(job.stage) &&
            <button className="secondary" onClick={() => run({ leg: "cancel", signature: job.signature })}>
              {job.stage === "Cancellation pending" ? "Retry same cancellation" : "Cancel listing"}</button>}
        </article>)}
      </>}
    </fieldset>
    {pending && <p role="status">Waiting for Hub…</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
