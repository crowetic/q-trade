import { Market } from "./Market";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { readNode, readWallet } from "./bridge";
import { Trade } from "./Trade";
import "./testnet.css";

export function Testnet() {
  const [node, setNode] = useState<Awaited<ReturnType<typeof readNode>>>();
  const [wallet, setWallet] = useState<Awaited<ReturnType<typeof readWallet>>>();
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [start, setStart] = useState("0");
  const generation = useRef(0);
  const polling = useRef(false);

  async function check() {
    if (polling.current || document.hidden) return;
    polling.current = true;
    const current = generation.current;
    try {
      const info = await readNode();
      if (generation.current === current) setNode(info);
    } catch {
      generation.current++;
      setNode(undefined);
      setWallet(undefined);
    } finally {
      polling.current = false;
      setChecking(false);
    }
  }

  useEffect(() => {
    function reset() {
      generation.current++;
      setWallet(undefined);
      setNode(undefined);
      if (!document.hidden) void check();
    }
    void check();
    const timer = setInterval(check, 15000);
    document.addEventListener("visibilitychange", reset);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", reset);
    };
  }, []);

  async function inspect(height?: number) {
    if (!node || busy) return;
    const current = generation.current;
    setBusy(true);
    setFailed(false);
    setWallet(undefined);
    try {
      const status = await readWallet(height);
      if (generation.current === current) setWallet(status);
    } catch {
      setFailed(true);
      void check();
    } finally {
      setBusy(false);
    }
  }

  return <main>
    <header><strong>Q-Trade</strong><span className="tag">Testnet only</span></header>
    <section className="hero">
      <small>QORT &nbsp; / &nbsp; XMR</small>
      <h1>Trading testnet</h1>
      <p>Check your node and Monero stagenet wallet. Use a separate test account.
        Funded testing is on hold pending recovery checks.</p>
    </section>
    <section>
      <div className="row"><h2>Qortal Core</h2>
        <b>{node ? node.peers === 0 ? "No peers" : node.syncing ? "Synchronizing" : "Connected" :
          checking ? "Checking…" : "Unavailable"}</b></div>
      {node ? <>
        <dl><div><dt>Block height</dt><dd>{node.block.toLocaleString()}</dd></div>
          <div><dt>Peers</dt><dd>{node.peers}</dd></div>
          <div><dt>Build</dt><dd>{node.build}</dd></div></dl>
      </> : !checking && <>
        <p>Open this app in the testnet Hub with the matching trading Core on port 63391.
          Wallet access stays off until the network matches.</p>
        <button onClick={check}>Check again</button>
      </>}
    </section>
    <section>
      <div className="row"><h2>Monero wallet</h2><b>Stagenet</b></div>
      <p>Hub handles the wallet locally. Q-Trade requests the receive address, balances and recent activity.
        Refresh to see the latest scan.</p>
      {wallet && !wallet.initialized && <form onSubmit={event => {
        event.preventDefault();
        void inspect(Number(start));
      }}>
        <label>Restore height <input type="number" min="0" max={wallet.daemon} step="1" required
          value={start} onChange={event => setStart(event.target.value)} /></label>
        <p>Use 0 for a full scan. A later height can miss earlier transfers. Daemon height {wallet.daemon}.</p>
        <button type="submit">Approve scan in Hub</button>
      </form>}
      {wallet?.initialized && <>
        <p className="scan">{wallet.synced ? "Synced" : "Partial balances"} · {wallet.scanned} / {wallet.daemon} blocks</p>
        <dl><div><dt>Total XMR</dt><dd>{wallet.total}</dd></div>
          <div><dt>Unlocked XMR</dt><dd>{wallet.available}</dd></div></dl>
        <h3>Stagenet receive address</h3><code>{wallet.address}</code>
        {wallet.pending && <p role="alert">A payment is pending. Check Hub before trying again.</p>}
        <h3>Recent activity</h3>
        {!wallet.transactions.length && <p>No transactions in this scan.</p>}
        {wallet.transactions.map(tx => <details key={tx.id}>
          <summary>{tx.incoming ? "+" : "−"}{tx.amount} XMR · {tx.confirmations} confirmations</summary>
          <code>{tx.id}</code>
        </details>)}
      </>}
      {failed && node && <p role="alert">Wallet unavailable. Check Hub permissions and the stagenet connection.</p>}
      <div className="buttons"><button disabled={!node || busy} onClick={() => inspect()}>
        {busy ? "Waiting for Hub…" : wallet ? "Refresh wallet" : "Check wallet in Hub"}</button>
      {wallet && <button className="secondary" onClick={() => setWallet(undefined)}>Hide wallet</button>}</div>
    </section>
    <Market online={!!node && !node.syncing && node.peers > 0 && node.block > 1 && !busy} />
    <details><summary>Recover an existing matched trade</summary>
      <Trade recoveryOnly online={!!node && !node.syncing && node.peers > 0 && node.block > 1 && !busy} />
    </details>
    <footer>Trading testnet · Disposable funds only</footer>
  </main>;
}

createRoot(document.getElementById("root")!).render(<Testnet />);
