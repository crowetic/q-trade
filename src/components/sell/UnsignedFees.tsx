import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import { readFeeJson, useFeeAnnouncements } from "../../hooks/useFeeAnnouncements";
import { formatTradeFee, tradeTicker } from "../../utils/tradeFees";
import { errorMessage } from "../../utils/tradeState";

export default function UnsignedFees({ qortAddress }: { qortAddress: string }) {
  const { rows, loading, error, refresh } = useFeeAnnouncements(qortAddress);
  const [open, setOpen] = useState(false);
  const [coins, setCoins] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [signing, setSigning] = useState(false);
  const inFlight = useRef(false);
  const scope = useMemo(() => ({ address: qortAddress }), [qortAddress]);
  const owner = useRef(scope);
  owner.current = scope;
  useEffect(() => { owner.current = scope; return () => { owner.current = null; }; }, [scope]);
  useEffect(() => { setOpen(false); setCoins({}); setNotice(null); }, [qortAddress]);

  useEffect(() => {
    if (!open || !rows.length) return;
    const controller = new AbortController();
    let next = 0;
    const resolveCoins = async () => {
      while (next < rows.length && !controller.signal.aborted) {
        const row = rows[next++];
        try {
          const info = await readFeeJson(`/crosschain/trade/${encodeURIComponent(row.atAddress)}`, controller.signal);
          const ticker = info && typeof info === "object" && "foreignBlockchain" in info && typeof info.foreignBlockchain === "string"
            ? tradeTicker(info.foreignBlockchain) : undefined;
          if (!controller.signal.aborted && ticker) setCoins(previous => ({ ...previous, [row.atAddress]: ticker }));
        } catch { /* Retain explicit atomic units if this trade cannot be resolved. */ }
      }
    };
    for (let worker = 0; worker < Math.min(4, rows.length); worker++) void resolveCoins();
    return () => controller.abort();
  }, [open, rows, qortAddress]);

  const sign = async () => {
    if (inFlight.current || loading || error || !rows.length) return;
    const address = scope;
    inFlight.current = true; setSigning(true); setNotice(null);
    try {
      const response = await qortalRequest({ action: "SIGN_FOREIGN_FEES" });
      if (response !== true) throw new Error(errorMessage(response));
      if (owner.current !== address) return;
      setNotice({ type: "success", message: "Fee announcements signed. Refreshing Core's pending list." });
      await refresh();
    } catch (failure) {
      if (owner.current === address) setNotice({ type: "error", message: errorMessage(failure) });
    } finally { inFlight.current = false; setSigning(false); }
  };

  if (!qortAddress) return null;
  return <>
    {rows.length > 0 && <Button variant="outlined" onClick={() => setOpen(true)}>Review fee announcements ({rows.length})</Button>}
    {error && <Button onClick={() => { setOpen(true); void refresh(); }}>Fee announcements unavailable — retry</Button>}
    {notice && <Alert severity={notice.type}>{notice.message}</Alert>}
    <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm">
      <DialogTitle>Fee announcements</DialogTitle>
      <DialogContent>
        <Typography variant="body2">These are the unlocking fees your sell offers announce to buyers. Signing announces the amounts; it does not pay a transaction fee.</Typography>
        <Typography variant="body2" sx={{ my: 1 }}>All pending offers for this account are listed, regardless of the selected coin. Your wallet rechecks the current list before approval.</Typography>
        {loading && <Typography role="status">Refreshing fee announcements…</Typography>}
        {error && <Alert severity="error">{error}</Alert>}
        {!loading && !error && rows.length === 0 && <Typography>No pending fee announcements.</Typography>}
        {rows.map(row => <Box key={row.atAddress} sx={{ my: 2, overflowWrap: "anywhere" }}>
          <Typography>{formatTradeFee(row.fee, coins[row.atAddress])}</Typography>
          <Typography variant="body2">Offer: {row.atAddress}</Typography>
        </Box>)}
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setOpen(false)}>Close</Button>
        <Button onClick={() => void refresh()} disabled={loading || signing}>Refresh</Button>
        <Button onClick={() => void sign()} disabled={loading || signing || !!error || !rows.length}>{signing ? "Signing…" : "Sign fee announcements"}</Button>
      </DialogActions>
    </Dialog>
  </>;
}
