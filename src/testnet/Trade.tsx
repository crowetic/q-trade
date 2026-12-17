import { useEffect, useRef, useState } from "react";
import { available, Contract, myAddress, trade } from "./bridge";

type Command = Parameters<typeof trade>[0];

export function Trade({ online, recoveryOnly = false }: { online: boolean, recoveryOnly?: boolean }) {
  const [seller, setSeller] = useState("");
  const [qort, setQort] = useState("0.1");
  const [xmr, setXmr] = useState("0.05");
  const [ticket, setTicket] = useState("");
  const [signature, setSignature] = useState("");
  const [receipt, setReceipt] = useState("");
  const [contract, setContract] = useState<Contract>();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    if (!online) setContract(undefined);
  }, [online]);

  function select(value: string, deposit = "") {
    setSignature(value);
    setReceipt(deposit);
    setContract(undefined);
  }

  async function run(cmd: Command | { leg: "address" }) {
    if (!online || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setContract(undefined);
    setNotice("Check the details in Hub before approving. A scan can take several minutes.");
    try {
      if (cmd.leg === "address") {
        setNotice("Share your seller address with the buyer · " + await myAddress());
        return;
      }
      const result = await trade(cmd);
      switch (result.kind) {
        case "request":
          setTicket(result.ticket);
          select("");
          setNotice("Save the entire signed request and send it to the seller. Wait for their deployment signature.");
          break;
        case "lookup":
          if (result.signature) select(result.signature, result.receipt);
          setNotice(result.signature ? "Local reference found. Inspect it before proceeding." :
            "No deployment saved here. Ask your partner for the signature and check the chain before retrying.");
          break;
        case "deploy":
          select(result.signature);
          setNotice("Save and send the deployment signature to the buyer. Inspect after inclusion.");
          break;
        case "inspect":
          setContract(result.state);
          if (result.state.role === "buyer" && result.state.deposit) setReceipt(result.state.deposit);
          setNotice(result.state.confirmed ? "" : "Wait for three Qortal confirmations and inspect again.");
          break;
        case "fund":
          setReceipt(result.receipt);
          setNotice("Send the funding transaction ID to the seller. Do not pay a second time.");
          break;
        case "sweep":
          setNotice((result.confirmed ? "Sweep confirmed · " : "Sweep submitted. Check your wallet · ") + result.sweep);
          break;
        default:
          setNotice("Message submitted. Inspect again after confirmation. Message signature · " + result.signature);
      }
    } catch {
      setNotice("No result from Hub. Check approvals, account, wallet sync, confirmations and deadline. A transaction may have been sent. Check saved references and inspect before retrying.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const actions = contract && available(contract);
  return <section className="trade">
    <div className="row"><h2>Existing trade</h2><b>Qortal AT</b></div>
    <p>Use a compatible local trading Core with the open AT chain file and a synced stagenet wallet. Connected only verifies the network. Keep the same account and Hub profile.
      Save the request, deployment signature and deposit ID. A missing partner or a chain reversal can strand funds.</p>
    {!online && <p role="alert">Wait for an idle wallet and a connected, synced trading node.</p>}
    <fieldset disabled={!online || busy}>
      {!recoveryOnly && <>
      <h3>1 · Agree on a trade</h3>
      <button className="secondary" onClick={() => run({ leg: "address" })}>Show my QORT seller address</button>
      <details>
        <summary>Buy test QORT with stagenet XMR</summary>
        <form onSubmit={e => { e.preventDefault(); void run({ leg: "request", seller, qort, xmr }); }}>
          <label>Seller’s Qortal address<input required maxLength={34} value={seller}
            onChange={e => setSeller(e.target.value.trim())} /></label>
          <div className="row">
            <label>Receive QORT<input required type="number" min="0.00000001" max="1" step="0.00000001"
              value={qort} onChange={e => setQort(e.target.value)} /></label>
            <label>Send XMR<input required type="number" min="0.010000000001" max="1" step="0.000000000001"
              value={xmr} onChange={e => setXmr(e.target.value)} /></label>
          </div>
          <button disabled={!!ticket || !!signature}>Sign request in Hub</button>
        </form>
      </details>
      </>}
      <label>Signed buyer request<textarea rows={4} maxLength={700} placeholder="qx1|…" value={ticket}
        onChange={e => { setTicket(e.target.value.trim()); select(""); setNotice(""); }} /></label>
      {recoveryOnly ? <p>Use the original request to recover a saved reference, or enter the deployment signature directly.</p> :
        <p>Seller locks the agreed QORT plus 0.1 QORT for execution. Leave extra QORT on both sides for fees.</p>}
      <div className="buttons">
        {!recoveryOnly && <button disabled={!ticket || !!signature} onClick={() => run({ leg: "deploy", ticket })}>Seller · Deploy AT</button>}
        <button className="secondary" disabled={!ticket} onClick={() => run({ leg: "lookup", ticket })}>Check saved references</button>
      </div>
      <h3>Check the contract</h3>
      <label>Deployment signature<textarea rows={2} maxLength={88} value={signature}
        onChange={e => { select(e.target.value.trim()); setNotice(""); }} /></label>
      <button disabled={!signature} onClick={() => run({ leg: "inspect", signature })}>Inspect AT in Hub</button>
      {contract && <>
        <dl>
          <div><dt>My role</dt><dd>{contract.role}</dd></div>
          <div><dt>Phase at block {contract.height}</dt><dd>{contract.phase}</dd></div>
          <div><dt>Deadline</dt><dd>{contract.deadline}</dd></div>
          <div><dt>Terms</dt><dd>{contract.qort} QORT · {contract.xmr} XMR</dd></div>
          <div><dt>Paid to buyer</dt><dd>{contract.paid} QORT</dd></div>
        </dl>
        <p>AT · <code>{contract.at}</code><br/>Buyer · <code>{contract.buyer}</code><br/>
          Seller · <code>{contract.seller}</code></p>
        {contract.message && <p>Last local message · <code>{contract.message}</code><br/>Check inclusion before retrying. A saved signature alone does not prove delivery. Only retry the exact message you approved. Hub blocks conflicting early actions.</p>}
        {contract.deposit && <p>Deposit · <code>{contract.deposit}</code></p>}
      </>}
      <h3>Settle or recover</h3>
      <p>Inspect again after each step. The buyer sends the deposit ID to the seller.
        Hub checks ten XMR confirmations before authorization and claim. Funding and sweep fees are capped at 0.01 XMR each.</p>
      {(receipt || actions?.authorize) && <label>Funding transaction ID
        <textarea rows={2} maxLength={64} value={receipt} readOnly={!actions?.authorize}
          onChange={e => setReceipt(e.target.value.trim())} /></label>}
      <div className="buttons">
        {!recoveryOnly && actions?.fund && <button onClick={() => run({ leg: "fund", signature })}>Buyer · Fund joint output</button>}
        {actions?.authorize && <button disabled={!receipt} onClick={() => run({ leg: "authorize", signature, receipt })}>
          {contract.message ? "Seller · Retry same authorization" : "Seller · Verify and authorize"}</button>}
        {actions?.claim && <button onClick={() => run({ leg: "claim", signature })}>{contract.message ? "Buyer · Retry same claim" : "Buyer · Claim QORT"}</button>}
        {actions?.sweep && <button onClick={() => run({ leg: "sweep", signature })}>Sweep funded XMR to my wallet</button>}
        {actions?.refund && <button className="secondary" onClick={() => run({ leg: "refund", signature })}>
          {contract.phase === "Locked" && contract.message && contract.deadline > contract.height
            ? "Seller · Retry same cancellation" : "Seller · Cancel or refund"}</button>}
      </div>
    </fieldset>
    {notice && <p role="status">{notice}</p>}
  </section>;
}
