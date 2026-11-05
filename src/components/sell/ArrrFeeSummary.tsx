import { Box, Typography } from "@mui/material";
import { ArrrTradeFees, formatTradeFee } from "../../utils/tradeFees";

export function ArrrFeeSummary({ quote }: { quote: ArrrTradeFees | null }) {
  return (
    <Box aria-label="ARRR trade fees" sx={{ width: "100%" }}>
      <Typography>Estimated buyer fees per offer: {quote ? formatTradeFee(quote.totalFee, "ARRR") : "Unavailable"}</Typography>
      {quote ? <>
        <Typography variant="body2">Funding: {formatTradeFee(quote.fundingFee, "ARRR")} · Redeem/refund reserve: {formatTradeFee(quote.spendFee, "ARRR")}</Typography>
        <Typography variant="caption">Both are included in the buy total. The reserve covers either redemption or refund.</Typography>
      </> : <Typography variant="body2">Waiting for a fee quote from Core. Buying remains unavailable until it arrives.</Typography>}
    </Box>
  );
}
