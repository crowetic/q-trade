import React, {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import gameContext from "../../contexts/gameContext";
import {
  Alert,
  Box,
  ButtonBase,
  Snackbar,
  SnackbarCloseReason,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import ChangeCircleIcon from "@mui/icons-material/ChangeCircle";
import { ReusableModal } from "../common/reusable-modal/ReusableModal";
import QuestionMarkIcon from "@mui/icons-material/QuestionMark";
import {
  CoinActionContainer,
  CoinActionRow,
  HeaderRow,
} from "../header/Header-styles";
import { CustomInput, CustomLabel } from "./CreateSell";
import { Spacer } from "../common/Spacer";
import { usePublish, Service, QortalGetMetadata } from "qapp-core";
import { SetLeftFeature } from "ag-grid-community";
import { formatTimestampForum } from "../../utils/formatTime";
import { useAtom } from "jotai/react";
import {
  isEnabledCustomLockingFeeAtom,
  selectedFeePublisherAtom,
} from "../../global/state";
import { useRecommendedFees } from "../../hooks/useRecommendedFees";
import { formatTradeFee, parseAtomicFee } from "../../utils/tradeFees";

type FeeEstimate = {
  height: number;
  time: number;
  low_fee_per_kb: number;
  medium_fee_per_kb: number;
  high_fee_per_kb: number;
};
export function isValidFeeEstimate(obj: any): obj is FeeEstimate {
  return (
    typeof obj === "object" &&
    obj !== null &&
    typeof obj.height === "number" &&
    typeof obj.time === "number" &&
    typeof obj.low_fee_per_kb === "number" &&
    typeof obj.medium_fee_per_kb === "number" &&
    typeof obj.high_fee_per_kb === "number"
  );
}

function calculateFeeFromRate(feePerKb, sizeInBytes) {
  const fee = (feePerKb / 1000) * sizeInBytes;
  return fee?.toFixed(0);
}

export function calculateRateFromFee(totalFee, sizeInBytes) {
  const fee = (totalFee / sizeInBytes) * 1000;
  return fee.toFixed(0);
}

export const FeeManager = ({ selectedCoin, setFee, fee }) => {
  const [feeLocation, setFeeLocation] = useState<QortalGetMetadata>({
    name: "",
    identifier: "",
    service: "JSON",
  });
  const { resource } = usePublish(3, "JSON", feeLocation);
  const [selectedFeePublisher, setSelectedFeePublisher] = useAtom(
    selectedFeePublisherAtom
  );
  const [isEnabledCustomLockingFee, setIsEnabledCustomLockingFee] = useAtom(
    isEnabledCustomLockingFeeAtom
  );

  const [editFee, setEditFee] = useState("");
  const [openModal, setOpenModal] = useState(false);
  const [recommendedFee, setRecommendedFee] = useState("medium_fee_per_kb");

  const { hideRecommendations, recommendedFeeDisplay } = useRecommendedFees({
    selectedCoin,
    recommendedFee,
  });

  const [openAlert, setOpenAlert] = useState(false);
  const [info, setInfo] = useState<any>(null);
  const { getCoinLabel, isUsingGateway } = useContext(gameContext);
  const [feeRate, setFeeRate] = useState<number | null>(null);
  const [loadedCoin, setLoadedCoin] = useState<string | null>(null);
  const [loadingFee, setLoadingFee] = useState(true);
  const [feeError, setFeeError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [updating, setUpdating] = useState(false);
  const updateInFlight = useRef(false);
  const selectedScope = useMemo(() => ({ coin: selectedCoin }), [selectedCoin]);
  const currentCoin = useRef(selectedScope);
  currentCoin.current = selectedScope;
  useEffect(() => { currentCoin.current = selectedScope; return () => { currentCoin.current = null; }; }, [selectedScope]);
  const ticker = getCoinLabel(selectedCoin) || "coin";
  const handleCloseAlert = (
    event?: React.SyntheticEvent | Event,
    reason?: SnackbarCloseReason
  ) => {
    if (reason === "clickaway") {
      return;
    }

    setOpenAlert(false);
    setInfo(null);
  };
  const coin = useMemo(() => {
    const coinLabel = getCoinLabel(selectedCoin);
    if (typeof coinLabel !== "string") return null;
    return coinLabel?.toLowerCase();
  }, [selectedCoin, getCoinLabel]);

  const feeTimestamp = useMemo(() => {
    if (
      !resource?.qortalMetadata?.identifier?.includes(`${coin.toUpperCase()}`)
    )
      return;
    return resource?.data?.time || null;
  }, [resource, coin]);
  useEffect(() => {
    let stopped = false;
    setFee(null); setLoadedCoin(null); setFeeRate(null); setLoadingFee(true); setFeeError(""); setOpenModal(false);
    if (!coin) { setLoadingFee(false); setFeeError("Unsupported coin"); return; }
    const read = async (type: string) => parseAtomicFee(await qortalRequestWithTimeout({ action: "GET_FOREIGN_FEE", coin, type }, 20000));
    void Promise.allSettled([read("feerequired"), read("feekb")]).then(([unlocking, funding]) => {
      if (stopped) return;
      const amount = unlocking.status === "fulfilled" ? unlocking.value : null;
      setFee(amount); setLoadedCoin(coin); setLoadingFee(false);
      setFeeRate(funding.status === "fulfilled" ? funding.value : null);
      if (amount === null) setFeeError("Unlocking fee unavailable. Retry when your node is reachable.");
    });
    return () => { stopped = true; };
  }, [coin, setFee, refresh]);

  useEffect(() => {
    if (hideRecommendations) {
      setRecommendedFee("custom");
    }
  }, [hideRecommendations]);

  const updateFee = async () => {
    if (updateInFlight.current || isUsingGateway) return;
    const requestCoin = selectedScope;
    updateInFlight.current = true; setUpdating(true);
    const typeRequest = "feerequired";
    const typeRequestLocking = "feekb";

    try {
      let feeToSave = editFee;
      if (recommendedFee !== "custom") {
        feeToSave = calculateFeeFromRate(recommendedFeeDisplay, 300);
      }
      const atomicFee = parseAtomicFee(feeToSave);
      if (atomicFee === null) throw new Error("Enter a non-negative fee in atomic units");
      if (+fee === +feeToSave) {
        return;
      }
      const response = await qortalRequestWithTimeout(
        {
          action: "UPDATE_FOREIGN_FEE",
          coin: coin,
          type: typeRequest,
          value: atomicFee,
        },
        1800000
      );

      if (currentCoin.current !== requestCoin) return;
      const updated = parseAtomicFee(response);
      if (updated === null) throw new Error("Unable to update unlocking fee");
      setFee(updated);
      if (!isEnabledCustomLockingFee) {
        const rate = await qortalRequestWithTimeout(
          {
            action: "UPDATE_FOREIGN_FEE",
            coin: coin,
            type: typeRequestLocking,
            value: calculateRateFromFee(feeToSave, 300),
          },
          1800000
        );
        if (currentCoin.current === requestCoin) {
          const updatedRate = parseAtomicFee(rate);
          if (updatedRate === null) throw new Error("Unlocking fee updated, but the funding fee rate could not be confirmed");
          setFeeRate(updatedRate);
        }
      }

      if (currentCoin.current !== requestCoin) return;
      if (updated !== null) {
        setOpenAlert(true);
        setInfo({
          type: "success",
          message: "Fee updated!",
        });
        setOpenModal(false);
      } else throw new Error("Unable to update fee");
    } catch (error) {
      if (currentCoin.current !== requestCoin) return;
      setOpenAlert(true);
      setInfo({
        type: "error",
        message: error?.message || "Unable to update fee",
      });
    } finally { updateInFlight.current = false; setUpdating(false); }
  };

  const handleChange = (
    event: React.MouseEvent<HTMLElement>,
    newAlignment: string
  ) => {
    if (newAlignment) {
      setRecommendedFee(newAlignment);
    }
  };

  const visibleFee = loadedCoin === coin ? parseAtomicFee(fee) : null;
  return (
    <>
      {visibleFee === null ? <Box>
        <Typography variant="body2">{ticker} unlocking fee: {loadingFee ? "Loading…" : "Unavailable"}</Typography>
        {!loadingFee && <ButtonBase onClick={() => setRefresh(value => value + 1)}>Retry fee lookup</ButtonBase>}
      </Box> : <>
      <ButtonBase
        onClick={() => {
          setOpenModal(true);
          setEditFee(fee);
        }}
        sx={{
          minHeight: "42px",
          border: "1px solid gray",
          color: "white",
          display: "flex",
          alignItems: "center",
          padding: "5px 5px",
          gap: "10px",
          borderRadius: "5px",
          "&:hover": {
            border: "1px solid white", // Border color on hover
          },
        }}
      >
        <Typography>Unlocking fee: {formatTradeFee(visibleFee, getCoinLabel() || undefined)}</Typography>

        <ChangeCircleIcon
          sx={{
            color: "white",
          }}
        />
      </ButtonBase>
      <Typography variant="caption" sx={{ width: "100%" }}>Funding fee rate: {formatTradeFee(feeRate, ticker)}{feeRate !== null ? "/kB" : ""}. Actual funding fees depend on transaction size.</Typography>
      </>}
      {openModal && (
        <ReusableModal
          onClickClose={() => {
            setOpenModal(false);
            setEditFee(fee);
          }}
          open={openModal}
          backdrop
          styles={{
            width: "450px",
            maxWidth: "95vw",
            padding: "15px",
          }}
        >
          <CoinActionContainer>
            <CoinActionRow>
              <HeaderRow>
                <Typography
                  variant="h4"
                  sx={{
                    color: "white",
                  }}
                >
                  Update unlocking fee for {selectedCoin}
                </Typography>
              </HeaderRow>
            </CoinActionRow>
            <CoinActionRow>
              <Box
                sx={{
                  width: "100%",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                }}
              >
                <Typography>Current unlocking fee: {formatTradeFee(visibleFee, getCoinLabel() || undefined)}</Typography>
                <Typography variant="body2">This is the redeem/refund reserve per trade. Funding transaction fees are separate.</Typography>
                {isUsingGateway && <Typography variant="body2">Connect to your own node to change fee settings.</Typography>}
                {feeError && <Alert severity="error">{feeError}</Alert>}
              </Box>
            </CoinActionRow>
            <CoinActionRow>
              <HeaderRow>
                <Box
                  sx={{
                    width: "100%",
                  }}
                >
                  <Box
                    sx={{
                      width: "100%",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                    }}
                  >
                    <CustomLabel
                      sx={{
                        fontSize: "16px",
                      }}
                      htmlFor="standard-adornment-name"
                    >
                      Fee selection (atomic units of {ticker})
                    </CustomLabel>

                    <Spacer height="10px" />
                    <ToggleButtonGroup
                      color="primary"
                      value={recommendedFee}
                      exclusive
                      onChange={handleChange}
                      aria-label="Platform"
                    >
                      {!hideRecommendations && (
                        <>
                          <ToggleButton value="low_fee_per_kb">
                            Low
                          </ToggleButton>
                          <ToggleButton value="medium_fee_per_kb">
                            Medium
                          </ToggleButton>
                          <ToggleButton value="high_fee_per_kb">
                            High
                          </ToggleButton>
                        </>
                      )}

                      <ToggleButton value="custom">Custom</ToggleButton>
                    </ToggleButtonGroup>
                  </Box>
                  {recommendedFeeDisplay && (
                    <>
                      <Spacer height="15px" />
                      <Box
                        sx={{
                          width: "100%",
                          display: "flex",
                          justifyContent: "center",
                        }}
                      >
                        <Typography
                          sx={{
                            color: "white",
                            fontSize: "18px",
                          }}
                        >
                          <span
                            style={{
                              fontWeight: "bold",
                            }}
                          >
                            {" "}
                            New fee:
                          </span>{" "}
                          {calculateFeeFromRate(
                            recommendedFeeDisplay,
                            300
                          )}{" "}
                          atomic units ({ticker})
                        </Typography>
                      </Box>
                      <Spacer height="10px" />
                      <Box
                        sx={{
                          display: "flex",
                          alignItems: "center",
                          gap: "20px",
                        }}
                      >
                        <QuestionMarkIcon
                          sx={{
                            color: "white",
                          }}
                        />

                        <Typography
                          sx={{
                            color: "white",
                          }}
                        >
                          This recommended fee is derived from{" "}
                          {recommendedFeeDisplay} atomic units per kB, for a transaction that
                          is approximately 300 bytes in size.
                        </Typography>
                      </Box>
                      <Spacer height="10px" />
                    </>
                  )}
                </Box>
              </HeaderRow>
            </CoinActionRow>
            {recommendedFee === "custom" && (
              <CoinActionRow>
                <HeaderRow>
                  <Box>
                    <CustomLabel htmlFor="standard-adornment-name">
                      Custom unlocking fee (atomic units)
                    </CustomLabel>
                    <Spacer height="5px" />
                    <CustomInput
                      id="standard-adornment-name"
                      type="number"
                      value={editFee}
                      onChange={(e) => setEditFee(e.target.value)}
                      autoComplete="off"
                    />
                  </Box>
                </HeaderRow>
              </CoinActionRow>
            )}

            <ButtonBase
              onClick={updateFee}
              disabled={updating || !!isUsingGateway || (recommendedFee === "custom" && parseAtomicFee(editFee) === null)}
              sx={{
                minHeight: "42px",
                border: "1px solid gray",
                color: "white",
                display: "flex",
                alignItems: "center",
                padding: "5px 20px",
                gap: "10px",
                borderRadius: "5px",
                "&:hover": {
                  border: "1px solid white", // Border color on hover
                },
              }}
            >
              <ChangeCircleIcon
                sx={{
                  color: "white",
                }}
              />
              <Typography>Update fee</Typography>
            </ButtonBase>
            {!hideRecommendations && feeTimestamp && (
              <CustomLabel
                sx={{
                  textAlign: "center",
                }}
              >
                *Recommended fees last updated:{" "}
                {formatTimestampForum(feeTimestamp)}
              </CustomLabel>
            )}
          </CoinActionContainer>
        </ReusableModal>
      )}
      <Snackbar
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        open={openAlert}
        onClose={handleCloseAlert}
        autoHideDuration={6000}
      >
        <Alert
          onClose={handleCloseAlert}
          severity={info?.type}
          variant="filled"
          sx={{ width: "100%" }}
        >
          {info?.message}
        </Alert>
      </Snackbar>
    </>
  );
};
