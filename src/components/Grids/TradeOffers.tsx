import { submissionOutcome, errorMessage, nodeIdentity } from "../../utils/tradeState";
import { newAttemptId } from "../../utils/indexedDB";
import { toAtomic, totalWithFees } from "../../utils/amounts";
import { formatTradeFee, parseAtomicFee } from "../../utils/tradeFees";
import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AgGridReact } from "ag-grid-react";
import {
  ColDef,
  RowClassParams,
  RowNode,
  RowStyle,
  SizeColumnsToContentStrategy,
} from "ag-grid-community";
import "ag-grid-community/styles/ag-grid.css";
import "ag-grid-community/styles/ag-theme-alpine.css";
import InfoOutlineIcon from "@mui/icons-material/InfoOutlined";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormLabel,
  IconButton,
  Radio,
  RadioGroup,
  Snackbar,
  SnackbarCloseReason,
  Tooltip,
  Typography,
  useTheme,
} from "@mui/material";
import gameContext from "../../contexts/gameContext";
import { subscribeToEvent, unsubscribeFromEvent } from "../../utils/events";
import { subscribeJsonSocket, mergeOffers } from "../../utils/websocket";
import { useModal } from "../common/useModal";
import FileSaver from "file-saver";
import { Spacer } from "../common/Spacer";
import { FallingLines, Hourglass } from "react-loader-spinner";
import ErrorIcon from "@mui/icons-material/Error";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import { CountdownCircleTimer } from "react-countdown-circle-timer";
import {
  BuyContainer,
  BuyContainerDivider,
  BuyOrderBtn,
  MainContainer,
} from "./Table-styles";

export const baseLocalHost = window.location.host;
// export const baseLocalHost = "devnet-nodes.qortal.link:11111";
// export const baseLocalHost = "127.0.0.1:12391";

import CloseIcon from "@mui/icons-material/Close";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import moment from "moment";
import { RequestQueueWithPromise } from "qapp-core";
import { useUpdateFee } from "../../hooks/useUpdateFee";
import { useSetAtom } from "jotai/react";
import { stuckTradesAtom } from "../../global/state";

import {
  describeHiddenOffers,
  listedForeignAmount,
  toUnits,
  whyOfferCannotBeBought,
  whyOfferIsHidden,
} from "../../utils/tradeBacking";
import type {
  AtData,
  HiddenReason,
  ListedOffer,
  TradeData,
} from "../../utils/tradeBacking";
import { PUBLIC_NODE_HOST, readFromNode } from "../../utils/nodeFetch";
const copyToClipboard = (text: string) => {
  navigator.clipboard.writeText(text);
};

// Qortal returns balances as strings, and the trade offers websocket omits
// fields the REST endpoint provides. Only treat a value as a real number when
// it is present and parses cleanly -- Number(null) === 0 would otherwise look
// like a genuine zero balance.
const toFiniteNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

// The websocket feed sends `foreignAmount`; the REST endpoint sends
// `expectedForeignAmount`. Resolve whichever is present.
//
// It feeds the grid, the dialogs and the selected total that is compared with
// the coin balance, so it is lenient: it takes the first name that holds a
// number, including two older names that Core marks deprecated and fills with
// the same amount: `expectedBitcoin` (in
// src/main/java/org/qortal/data/crosschain/CrossChainTradeData.java) and
// `btcAmount` (in src/main/java/org/qortal/api/model/CrossChainOfferSummary.java).
// It is deliberately not listedForeignAmount(), which the check before a buy
// uses: that one never passes over a foreignAmount that is there, so a bad one
// refuses the buy instead of being swapped for another field.
const getForeignAmount = (offer: ListedOffer & { expectedBitcoin?: unknown; btcAmount?: unknown }): number | null => {
  return (
    toFiniteNumber(offer?.foreignAmount) ??
    toFiniteNumber(offer?.expectedForeignAmount) ??
    toFiniteNumber(offer?.expectedBitcoin) ??
    toFiniteNumber(offer?.btcAmount)
  );
};

const getQortAmount = (offer: ListedOffer): number | null => {
  return toFiniteNumber(offer?.qortAmount);
};

// An offer as the buy dialog names it: its amounts, or its trade AT's
// address when an amount doesn't parse.
const describeOffer = (offer: ListedOffer, coinLabel: string) => {
  const qortAmount = getQortAmount(offer);
  const foreignAmount = getForeignAmount(offer);
  return qortAmount === null || foreignAmount === null
    ? `Trade AT ${offer?.qortalAtAddress}`
    : `${qortAmount} QORT for ${foreignAmount} ${coinLabel}`;
};

// How long each node gets to answer: a read of one trade or AT, and the
// offers snapshot (a few hundred offers).
const READ_TIMEOUT_MS = 5000;
const SNAPSHOT_TIMEOUT_MS = 15000;

interface RowData {
  amountQORT: number;
  priceUSD: number;
  totalUSD: number;
  seller: string;
}

export const saveFileToDisk = async (data) => {
  const dataString = JSON.stringify(data);
  const blob = new Blob([dataString], { type: "application/json" });
  const fileName = "traderecord_" + Date.now() + "_" + ".json";

  await FileSaver.saveAs(blob, fileName);
};

export const autoSizeStrategy: SizeColumnsToContentStrategy = {
  type: "fitCellContents",
};

 const requestQueueGetNames = new RequestQueueWithPromise(4);


export const TradeOffers: React.FC<any> = ({
  foreignCoinBalance,
  arrrTradeFee,
  fee,
  setFee
}: any) => {
  const [offers, setOffers] = useState<any[]>([]);
  const [signedUnlockingFees, setSignedUnlockingFees] = useState(null);
  const [qortalNames, setQortalNames] = useState({});
  const setStuckTrades = useSetAtom(stuckTradesAtom)
  const selectedCoinRef = useRef(null)
  const {
    fetchOngoingTransactions,
    onGoingTrades,
    updateTransactionInDB,
    isUsingGateway,
    getCoinLabel,
    selectedCoin,
    userInfo,
    tradeBotStates,
  } = useContext(gameContext);
  const buyInFlight = useRef(false);
  const submissionScope = useRef({ key: "" });
  const scopeKey = `${userInfo?.address}:${selectedCoin}`;
  if (submissionScope.current.key !== scopeKey) submissionScope.current = { key: scopeKey };
  useEffect(() => { setSelectedOffers([]); setIsShowBuyInProgress(null); gridRef.current?.api?.deselectAll(); }, [selectedCoin, userInfo?.address]);
  const isRemoveOrdersWithoutUnlockingFees = useRef(false);
  const [isRemoveOrders, setIsRemoveOrders] = useState('remove');
  const updateFee = useUpdateFee({setFee, selectedCoin})
  const listOfOngoingTradesAts = useMemo(() => {
    return (
      onGoingTrades
        ?.filter((item) => !["trade-failed", "completed", "refunded"].includes(item?.status))
        ?.map((trade) => trade?.qortalAtAddress) || []
    );
  }, [onGoingTrades]);
  const {
    isShow: isShowInfo,
    onCancel: onCancelInfo,
    onOk: onOkInfo,
    show: showInfo,
    message: messageInfo,
  } = useModal();

  const {
    isShow: isShowTradesUnknownFee,
    onCancel: onCancelTradesUnknownFee,
    onOk: onOkTradesUnknownFee,
    show: showTradesUnknownFee,
    message: messageTradesUnknownFee,
  } = useModal();

  const {
    isShow: isShowAskToUpdateFee,
    onCancel: onCancelAskToUpdateFee,
    onOk: onOkAskToUpdateFee,
    show: showAskToUpdateFee,
    message: messageAskToUpdateFee,
  } = useModal();
  
  // qortBalance per AT address, from the REST tradeoffers endpoint, lookups of
  // new offers and the check before a buy (the websocket feed does not include
  // it).
  const [offerBalances, setOfferBalances] = useState<Record<string, string>>({});

  // Show an offer only when its trade AT is known to hold the QORT it offers,
  // plus the AT fees to lock and redeem the trade (Core's TradeBacking rule),
  // and its trade timeout is at least 60 minutes. The offers websocket sends
  // no qortBalance, so an offer stays hidden until its balance is known: a
  // fake offer's AT holds a fraction of what it advertises. Hidden offers are
  // counted by reason for the note under the grid.
  const { offersWithinQortBalance, hiddenOffers } = useMemo(() => {
    const shown: typeof offers = [];
    const hidden: Partial<Record<HiddenReason, number>> = {};
    for (const item of offers) {
      const reason = whyOfferIsHidden({
        qortAmount: item?.qortAmount,
        qortBalance: offerBalances[item?.qortalAtAddress] ?? item?.qortBalance,
        tradeTimeout: item?.tradeTimeout,
      });
      if (reason) hidden[reason] = (hidden[reason] ?? 0) + 1;
      else shown.push(item);
    }
    return { offersWithinQortBalance: shown, hiddenOffers: hidden };
  }, [offers, offerBalances]);

  const hiddenOffersNote = describeHiddenOffers(hiddenOffers);

  const offersWithoutOngoing = useMemo(() => {
    return offersWithinQortBalance.filter(
      (item) => !listOfOngoingTradesAts.includes(item.qortalAtAddress)
    );
  }, [listOfOngoingTradesAts, offersWithinQortBalance]);

  // Drop any selections that are no longer visible (e.g. balance changed)
  useEffect(() => {
    setSelectedOffers((prev: ListedOffer[]) => {
      const next = prev.filter((offer) =>
        offersWithinQortBalance.some(
          (item) => item.qortalAtAddress === offer.qortalAtAddress
        )
      );
      return next.length === prev.length ? prev : next;
    });
  }, [offersWithinQortBalance]);
  const [isShowBuyInProgress, setIsShowBuyInProgress] = useState(null);
  const [selectedOffer, setSelectedOffer] = useState<any>(null);
  const [selectedOffers, setSelectedOffers] = useState<any>([]);
  const [record, setRecord] = useState(null);
  const tradePresenceTxns = useRef<any[]>([]);
  const offeringTrades = useRef<any[]>([]);
  const blockedTradesList = useRef([]);
  const gridRef = useRef<any>(null);
  const [openShowOfferDetails, setOpenShowOfferDetails] = useState(null);
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<any>(null);
  const [isLoadingTrades, setIsLoadingTrades] = useState(true)
  const BuyButton = () => {
    return <BuyOrderBtn disabled={selectedOffers?.length === 0 || isShowBuyInProgress?.status === "buying"} sx={{
      transition: '0.3s background-color',
      '&:hover': {
        backgroundColor: '#1b5e20',
      },
    }} onClick={buyOrder}>BUY</BuyOrderBtn>;
  };

  const intervalGetSignedUnlockingFees = useRef<number | null>(null);

  const signedUnlockingFeesRef = useRef(signedUnlockingFees);
  const feeRef = useRef(fee);




  const defaultColDef = {
    resizable: true, // Make columns resizable by default
    sortable: true, // Make columns sortable by default
    suppressMovable: true, // Prevent columns from being movable
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const val = event.target.value
    isRemoveOrdersWithoutUnlockingFees.current = val === 'remove' ? true : false
    setIsRemoveOrders(val);
  };

  const isFetchingName = useRef({})

  const getName = async (address) => {
    try {
      if(isFetchingName.current[address]) return
      isFetchingName.current[address] = true
     const response = await requestQueueGetNames.enqueue(
        () => {
          return fetch("/names/primary/" + address);
        }
      );
      const nameData = await response.json();
      if (nameData?.name) {
        setQortalNames((prev) => {
          return {
            ...prev,
            [address]: nameData.name,
          };
        });
      } else {
        setQortalNames((prev) => {
          return {
            ...prev,
            [address]: null,
          };
        });
      }
    } catch (error) {
      // error
    }
  };

  useEffect(()=> {
selectedCoinRef.current = selectedCoin
if(gridRef.current){
   gridRef.current?.api?.refreshCells({ force: true });
}

  }, [selectedCoin])

  const rowTooltip = (params) => {
    let selectable = true;
    const hasSignedFee = signedUnlockingFees?.find(
      (item) => item?.atAddress === params.data.qortalAtAddress
    );
    if (!hasSignedFee) selectable = true;
    if (hasSignedFee && hasSignedFee?.fee > feeRef.current && selectedCoin !== "PIRATECHAIN")
      selectable = false;
    if(!selectable)return  'Your unlocking fee is to low to buy this order, Increase your fee to purchase'

    return ''
  };

const columnDefs: ColDef[] = useMemo(() => {
  const baseColumns: ColDef[] = [
    {
      headerName: "QORT AMOUNT",
      field: "qortAmount",
      flex: 1,
      minWidth: 150,
      resizable: true,
      tooltipValueGetter: rowTooltip
    },
    {
      headerName: `${getCoinLabel()}/QORT`,
        valueGetter: (params) => {
          const amount = getQortAmount(params.data);
          const total = getForeignAmount(params.data);
          if (!amount || !total) return null;
          return total / amount;
        },
      sortable: true,
      sort: "asc",
      flex: 1,
      minWidth: 150,
      resizable: true,
      tooltipValueGetter: rowTooltip
    },
    {
      headerName: `Total ${getCoinLabel()} Value`,
        valueGetter: (params) => getForeignAmount(params.data),
      flex: 1,
      minWidth: 150,
      resizable: true,
      tooltipValueGetter: rowTooltip
    },
  ];

  // Show the seller's published requirement, including ARRR announcements.
  baseColumns.push({
      headerName: `Published unlocking fee (${getCoinLabel()})`,
      flex: 1,
      minWidth: 150,
      resizable: true,
      tooltipValueGetter: rowTooltip,
      valueGetter: (params) => {
        if (params?.data?.qortalAtAddress) {
          const hasSignedFee = signedUnlockingFees?.find(
            (item) => item?.atAddress === params.data.qortalAtAddress
          );
          if (!hasSignedFee) return signedUnlockingFees === null ? "Unavailable" : "Not announced";
          return formatTradeFee(hasSignedFee.fee, getCoinLabel() || undefined);
        } else return "Unknown";
      },
    });

  // Final column (Seller)
  baseColumns.push({
    headerName: "Seller",
    field: "qortalCreator",
    flex: 1,
    minWidth: 300,
    resizable: true,
    tooltipValueGetter: rowTooltip,
    valueGetter: (params) => {
      if (params?.data?.qortalCreator) {
        if (qortalNames[params?.data?.qortalCreator]) {
          return qortalNames[params?.data?.qortalCreator];
        } else if (qortalNames[params?.data?.qortalCreator] === undefined) {
          getName(params?.data?.qortalCreator);
          return params?.data?.qortalCreator;
        } else {
          return params?.data?.qortalCreator;
        }
      }
    },
  });

  return baseColumns;
}, [qortalNames, getCoinLabel, signedUnlockingFees, selectedCoinRef.current]);

  const selectionColumnDef = {
    width: 100,
    maxWidth: 100,
    pinned: "left" as const,
    resizable: false,
    tooltipValueGetter: rowTooltip,
    cellRenderer: (params) => (
      <SelectWithInfoCell
        {...params}
        selectTradeForDetails={() => {
          const hasSignedFee = signedUnlockingFees?.find(
            (item) => item?.atAddress === params?.node?.data?.qortalAtAddress
          );
          const fee = hasSignedFee?.fee ?? null;
          setOpenShowOfferDetails({ ...(params?.node?.data || {}), fee });
        }}
      />
    ),
  };


  // const onRowClicked = (event: any) => {
  //   if(listOfOngoingTradesAts.includes(event.data.qortalAtAddress)) return
  //   setSelectedOffer(event.data)

  // };

  const getNewBlockedTrades = async () => {
    const unconfirmedTransactionsList = async () => {
      const unconfirmedTransactionslUrl = `/transactions/unconfirmed?txType=MESSAGE&limit=0&reverse=true`;

      var addBlockedTrades = JSON.parse(
        localStorage.getItem("failedTrades") || "[]"
      );

      await fetch(unconfirmedTransactionslUrl)
        .then((response) => {
          return response.json();
        })
        .then((data) => {
          data.map((item: any) => {
            const unconfirmedNessageTimeDiff = Date.now() - item.timestamp;
            const timeOneHour = 60 * 60 * 1000;
            if (Number(unconfirmedNessageTimeDiff) > Number(timeOneHour)) {
              const addBlocked = {
                timestamp: item.timestamp,
                recipient: item.recipient,
              };
              addBlockedTrades.push(addBlocked);
            }
          });
          localStorage.setItem(
            "failedTrades",
            JSON.stringify(addBlockedTrades)
          );
          blockedTradesList.current = JSON.parse(
            localStorage.getItem("failedTrades") || "[]"
          );
        });
    };

    await unconfirmedTransactionsList();

    const filterUnconfirmedTransactionsList = async () => {
      let cleanBlockedTrades = blockedTradesList.current.reduce(
        (newArray, cut: any) => {
          if (
            cut &&
            !newArray.some((obj: any) => obj.recipient === cut.recipient)
          ) {
            newArray.push(cut);
          }
          return newArray;
        },
        [] as any[]
      );
      localStorage.setItem("failedTrades", JSON.stringify(cleanBlockedTrades));
      blockedTradesList.current = JSON.parse(
        localStorage.getItem("failedTrades") || "[]"
      );
    };

    await filterUnconfirmedTransactionsList();
    processOffersWithPresence();
  };

  const executeGetNewBlockTrades = useCallback(() => {
    getNewBlockedTrades();
  }, []);

  useEffect(() => {
    subscribeToEvent("execute-get-new-block-trades", executeGetNewBlockTrades);

    return () => {
      unsubscribeFromEvent(
        "execute-get-new-block-trades",
        executeGetNewBlockTrades
      );
    };
  }, []);

  const processOffersWithPresence = useCallback(() => {
    if (offeringTrades.current === null) return;
    async function asyncForEach(array: any, callback: any) {
      for (let index = 0; index < array.length; index++) {
        await callback(array[index], index, array);
      }
    }

    const filterOffersUsingTradePresence = (offeringTrade: any) => {
      return offeringTrade.tradePresenceExpiry > Date.now();
    };

    const filterForStuckDrades = (offeringTrade: any) => {
      return (!offeringTrade?.tradePresenceExpiry || offeringTrade.tradePresenceExpiry < Date.now());
    };

    const startOfferPresenceMapping = async () => {
      if (tradePresenceTxns.current) {
        for (const tradePresence of tradePresenceTxns.current) {
          const offerIndex = offeringTrades.current.findIndex(
            (offeringTrade) =>
              offeringTrade.qortalCreatorTradeAddress ===
              tradePresence.tradeAddress
          );
          if (offerIndex !== -1) {
            offeringTrades.current[offerIndex].tradePresenceExpiry =
              tradePresence.timestamp;
          }
        }
      }
      offeringTrades.current = Object.values(
  offeringTrades.current.reduce((acc, trade) => {
    const key = trade.qortalAtAddress;
    if (!acc[key] || trade.timestamp > acc[key].timestamp) {
      acc[key] = trade;
    }
    return acc;
  }, {} as Record<string, typeof offeringTrades.current[number]>)
);
      let filteredOffers =
        offeringTrades.current?.filter((offeringTrade) =>
          filterOffersUsingTradePresence(offeringTrade)
        ) || [];

      const stuckTrades = offeringTrades.current?.filter((offeringTrade) =>
        filterForStuckDrades(offeringTrade)
      ) || [];
      setStuckTrades(stuckTrades?.sort((a, b) => b.timestamp - a.timestamp))
      let tradesPresenceCleaned: any[] = filteredOffers;

      blockedTradesList.current.forEach((item: any) => {
        const toDelete = item.recipient;
        tradesPresenceCleaned =
          tradesPresenceCleaned?.filter((el) => {
            return el.qortalCreatorTradeAddress !== toDelete;
          }) || [];
      });

      if (tradesPresenceCleaned) {
        updateGridData(tradesPresenceCleaned);
      }
    };

    startOfferPresenceMapping();
  },[setStuckTrades]);

  const processPresenceRef = useRef(processOffersWithPresence);
  processPresenceRef.current = processOffersWithPresence;
  const blockedRef = useRef(getNewBlockedTrades);
  blockedRef.current = getNewBlockedTrades;
  useEffect(() => {
    if (isUsingGateway === null) return;
    tradePresenceTxns.current = [];
    const host = isUsingGateway ? `wss://${PUBLIC_NODE_HOST}` : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${baseLocalHost}`;
    const stop = subscribeJsonSocket<any[]>(`${host}/websockets/crosschain/tradepresence`, (updates, initial) => {
      if (!Array.isArray(updates)) return;
      const presence = new Map((initial ? [] : tradePresenceTxns.current).map(row => [row.tradeAddress, row]));
      updates.forEach(row => presence.set(row.tradeAddress, row));
      tradePresenceTxns.current = [...presence.values()].filter(row => row.timestamp > Date.now());
      processPresenceRef.current();
    });
    try { blockedTradesList.current = JSON.parse(localStorage.getItem("failedTrades") || "[]"); } catch { blockedTradesList.current = []; }
    blockedRef.current().catch(() => {});
    const timer = setInterval(() => { processPresenceRef.current(); blockedRef.current().catch(() => {}); }, 150000);
    return () => { clearInterval(timer); stop(); };
  }, [isUsingGateway]);

  useEffect(() => {
    if (isUsingGateway === null || !selectedCoin) return;
    let stopped = false;
    offeringTrades.current = [];
    setOffers([]);
    setOfferBalances({});
    setSelectedOffers([]);
    setIsLoadingTrades(true);

    // Reads the balance of offers that arrived on the websocket, so a new offer
    // shows as soon as its AT is known to hold what it offers.
    const lookUpOfferBalances = async (atAddresses: string[]) => {
      const found: Record<string, string> = {};
      await Promise.all(
        atAddresses.map(async (atAddress) => {
          const read = await readFromNode<TradeData>(
            `/crosschain/trade/${encodeURIComponent(atAddress)}`,
            { isUsingGateway, timeoutMs: READ_TIMEOUT_MS }
          );
          if (
            read.status === "ok" &&
            read.data?.qortalAtAddress === atAddress &&
            toUnits(read.data?.qortBalance) !== null
          ) {
            found[atAddress] = String(read.data.qortBalance);
          }
        })
      );
      if (!stopped && Object.keys(found).length > 0) {
        setOfferBalances((prev) => ({ ...prev, ...found }));
      }
    };

    const normalize = row => ({
      ...row,
      foreignAmount: listedForeignAmount(row),
      timestamp: row.timestamp ?? row.creationTimestamp,
      tradePresenceExpiry: row.tradePresenceExpiry ?? row.creatorPresenceExpiry,
    });
    // Replay socket changes received during a REST read so a late snapshot
    // cannot resurrect a cancelled offer or remove a new one.
    let pending: ReturnType<typeof normalize>[] | null = null;
    const fetchSnapshot = async () => {
      pending = [];
      const read = await readFromNode<unknown>(
        `/crosschain/tradeoffers?foreignBlockchain=${selectedCoin}`,
        { isUsingGateway, timeoutMs: SNAPSHOT_TIMEOUT_MS }
      );
      if (stopped) return;
      setIsLoadingTrades(false);
      const changes = pending;
      pending = null;
      if (read.status !== "ok" || !Array.isArray(read.data)) return;
      const rows = read.data.map(normalize);
      const balances: Record<string, string> = {};
      for (const row of rows) balances[row.qortalAtAddress] = row.qortBalance;
      setOfferBalances(prev => ({ ...prev, ...balances }));
      const snapshot = mergeOffers([], rows, selectedCoin);
      offeringTrades.current = mergeOffers(snapshot, changes, selectedCoin);
      processPresenceRef.current();
    };
    fetchSnapshot();
    const timer = setInterval(fetchSnapshot, 60000);
    const host = isUsingGateway ? `wss://${PUBLIC_NODE_HOST}` : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${baseLocalHost}`;
    const stop = subscribeJsonSocket<any[]>(`${host}/websockets/crosschain/tradeoffers?foreignBlockchain=${selectedCoin}&includeHistoric=true`, (updates, initial) => {
      if (!Array.isArray(updates)) return;
      const rows = updates.map(normalize);
      pending?.push(...rows);
      offeringTrades.current = mergeOffers(offeringTrades.current, rows, selectedCoin, initial);
      processPresenceRef.current();
      setIsLoadingTrades(false);
      const unknown = rows.filter(row => row.foreignBlockchain === selectedCoin && row.mode === "OFFERING" && row.qortBalance == null);
      if (unknown.length && unknown.length <= 10) {
        lookUpOfferBalances(unknown.map(row => row.qortalAtAddress));
      }
    });
    return () => { stopped = true; clearInterval(timer); stop(); };
  }, [isUsingGateway, selectedCoin]);

  const getSignedUnlockingFees = useCallback(async () => {
    try {
      const response = await fetch(`/crosschain/signedfees`);
      if (!response.ok) throw new Error("Unable to load signed fees");
      const data = await response.json();
      if (data && Array.isArray(data)) {
        setSignedUnlockingFees(data);
      }
    } catch (error) {
      console.error(error);
    }
  }, []);


  useEffect(() => {
    getSignedUnlockingFees();
    intervalGetSignedUnlockingFees.current = setInterval(() => {
      getSignedUnlockingFees();
    }, 150000);
    return () => {
      if (intervalGetSignedUnlockingFees.current) {
        clearInterval(intervalGetSignedUnlockingFees.current);
      }
    };
  }, [getSignedUnlockingFees]);

  const selectedTotalText = useMemo(() => {
    try {
      if (selectedCoin === "PIRATECHAIN" && arrrTradeFee === null) return null;
      return totalWithFees(selectedOffers.map(offer => offer.foreignAmount), selectedCoin === "PIRATECHAIN" ? arrrTradeFee.totalFee : Math.round(fee || 0));
    } catch { return null; }
  }, [selectedOffers, selectedCoin, arrrTradeFee, fee]);
  const selectedTotalLTC = selectedTotalText === null ? 0 : Number(selectedTotalText);


  // Reads every offer again right before buying, as Core's
  // TradeBacking.currentOffer() does: an offer can be taken, changed or
  // underfunded after the list was loaded. Returns the offers that can't be
  // bought, with the reason. Each read has READ_TIMEOUT_MS per node, so a
  // node that never answers ends as a refusal instead of an endless wait.
  const checkOffersBeforeBuy = async (offersToBuy: ListedOffer[]) => {
    const balances: Record<string, string> = {};
    const refused: { offer: ListedOffer; reason: string }[] = [];
    const options = { isUsingGateway, timeoutMs: READ_TIMEOUT_MS };
    await Promise.all(
      offersToBuy.map(async (offer) => {
        const atAddress = offer?.qortalAtAddress;
        const path = encodeURIComponent(atAddress);
        const [trade, at] = await Promise.all([
          readFromNode<TradeData>(`/crosschain/trade/${path}`, options),
          readFromNode<AtData>(`/at/${path}`, options),
        ]);
        if (
          trade.status === "ok" &&
          trade.data?.qortalAtAddress === atAddress &&
          toUnits(trade.data?.qortBalance) !== null
        ) {
          balances[atAddress] = String(trade.data.qortBalance);
        }
        const reason = whyOfferCannotBeBought(offer, trade, at, selectedCoin);
        if (reason) refused.push({ offer, reason });
      })
    );
    if (Object.keys(balances).length > 0) {
      setOfferBalances((prev) => ({ ...prev, ...balances }));
    }
    return refused;
  };

  const buyOrder = async () => {
    if (buyInFlight.current) { setIsShowBuyInProgress({ status: "error", message: "Another order request is still processing. Check pending orders before retrying." }); return; }
    buyInFlight.current = true;
    const scope = submissionScope.current;
    const account = userInfo?.address;
    const attemptId = newAttemptId();
    let record = null;
    let failed = false;
    try {
      if (!account) throw new Error("Select an account before buying");
      if (selectedTotalText === null) throw new Error("Trade fee estimate is unavailable. For ARRR, use the matching updated Core build and try again.");
      if (foreignCoinBalance === null || toAtomic(String(foreignCoinBalance)) < toAtomic(selectedTotalText))
        throw new Error(`Insufficient ${getCoinLabel()} balance including trade fees`);
      if (selectedOffers?.length < 1) return;
      let offersWithKnownFees = [];
      const offersWithUnknownFees = [];
      if (selectedCoin !== "PIRATECHAIN") {
        selectedOffers.forEach((offer) => {
          const feeEntry = (signedUnlockingFees || []).find(
            (item) => item?.atAddress === offer.qortalAtAddress
          );

          if (feeEntry && Number.isSafeInteger(feeEntry.fee) && feeEntry.fee >= 0) {
            offersWithKnownFees.push({ ...offer, fee: feeEntry.fee });
          } else {
            offersWithUnknownFees.push(offer);
          }
        });
        if (offersWithUnknownFees?.length > 0) {
          await showTradesUnknownFee({
            message: "",
          });

          if (!isRemoveOrdersWithoutUnlockingFees.current) {
            offersWithKnownFees = [
              ...offersWithKnownFees,
              ...offersWithUnknownFees,
            ];
          }
        }
      } else {
        offersWithKnownFees = selectedOffers;
      }

      const known = offersWithKnownFees.map(offer => offer.fee).filter(value => Number.isSafeInteger(value) && value >= 0);
      const highestFee = known.length ? Math.max(...known) : 0;
      if (highestFee > 0 && highestFee < fee && selectedCoin !== "PIRATECHAIN") {
      await showAskToUpdateFee({
        message: highestFee
      })
    }



      if (submissionScope.current !== scope) return;
      if (!offersWithKnownFees.length) throw new Error("No buy orders selected");
      setIsShowBuyInProgress({ status: "buying" });
      const refusedOffers = await checkOffersBeforeBuy(offersWithKnownFees);
      if (submissionScope.current !== scope) return;
      if (refusedOffers.length > 0) {
        // Take them off the list until the next snapshot, and buy nothing.
        const refusedAts = new Set(
          refusedOffers.map(({ offer }) => offer?.qortalAtAddress)
        );
        offeringTrades.current = (offeringTrades.current || []).filter(
          (trade) => !refusedAts.has(trade?.qortalAtAddress)
        );
        processOffersWithPresence();
        setIsShowBuyInProgress({
          status: "error",
          title: "Nothing was bought.",
          message: [
            `${
              refusedOffers.length === 1 ? "This offer" : "These offers"
            } can't be bought:`,
            ...refusedOffers.map(
              ({ offer, reason }) =>
                `${describeOffer(offer, getCoinLabel() || "")}: ${reason}.`
            ),
          ].join("\n"),
        });
        return;
      }
      record = { attemptId, qortalAtAddresses: offersWithKnownFees.map(offer => offer.qortalAtAddress), qortAddress: account,
        node: window.location.origin, foreignBlockchain: selectedCoin, knownTradeAddressesByAt: Object.fromEntries(offersWithKnownFees.map(offer => [offer.qortalAtAddress, tradeBotStates.filter(bot => bot.atAddress === offer.qortalAtAddress).map(bot => bot.tradeNativeAddress)])), status: "submission-unknown" };
      // Keep a recoverable intent even if the page closes or the bridge response is lost.
      await updateTransactionInDB(record);
      const response = await qortalRequestWithTimeout({ action: "CREATE_TRADE_BUY_ORDER", crosschainAtInfo: offersWithKnownFees,
        foreignBlockchain: selectedCoin, processType: isUsingGateway ? "gateway" : "local" }, 900000);
      const outcome = submissionOutcome(response);
      failed = outcome.failed;
      const actualAccount = typeof response.extra.senderAddress === "string" && response.extra.senderAddress ? response.extra.senderAddress : account;
      if (actualAccount !== account) await updateTransactionInDB({ ...record, status: "other-account", message: "Host submitted using another account. See that account's pending orders." });
      const transactionData = { ...record, qortAddress: actualAccount, status: outcome.status, message: outcome.message,
        submittedNode: nodeIdentity(response.extra.node), encryptedMessageToBase58: response.encryptedMessageToBase58,
        chatSignature: response.chatSignature, sender: response.extra.senderAddress,
        senderPublicKey: response.extra.senderPublicKey, reference: response.callResponse?.reference };
      await updateTransactionInDB(transactionData);
      record = transactionData;
      if (failed) throw new Error(outcome.message);
      if (submissionScope.current !== scope) return;
      if (actualAccount !== account) {
        setIsShowBuyInProgress({ status: "error", message: "Host submitted using another account. Check that account's pending orders before retrying." });
        return;
      }
      setIsShowBuyInProgress({ status: "success" });
      setSelectedOffers([]);
      gridRef.current?.api?.deselectAll();
      setOpen(true); setInfo({ type: "success", message: "Order submitted; awaiting settlement" });
      fetchOngoingTransactions();
      if (isUsingGateway) { setRecord(transactionData); await showInfo({ message: "Keep a record of your order in case your trade gets stuck" }); }
    } catch (error) {
      if (record) {
        try { await updateTransactionInDB({ ...record, status: failed ? "trade-failed" : "submission-unknown", message: errorMessage(error) }); }
        catch { /* Preserve the already-written intent if a subsequent storage update fails. */ }
      }
      if (submissionScope.current === scope) {
        setIsShowBuyInProgress({ status: "error", message: errorMessage(error) }); fetchOngoingTransactions();
      }
    } finally { buyInFlight.current = false; }
  };

  const getRowStyle = (
    params: RowClassParams<any, any>
  ): RowStyle | undefined => {
    if (listOfOngoingTradesAts.includes(params.data.qortalAtAddress)) {
      return { background: "#D9D9D91A" };
    }
    if (params.data.qortalAtAddress === selectedOffer?.qortalAtAddress) {
      return { background: "#6D94F533" };
    }

    const hasSignedFee = signedUnlockingFees?.find(
      (item) => item?.atAddress === params.data.qortalAtAddress
    );
    if (hasSignedFee) {
      if (fee && hasSignedFee?.fee > fee) {
        return { backgroundColor: "#FF0000" };
      }
    }

    return undefined;
  };
  // const onGridReady = (params) => {
  //   const allColumnIds = params.columnApi.getAllColumns().map(col => col.getColId());
  //   params.columnApi.autoSizeColumns(allColumnIds, false);
  // };

  const onSelectionChanged = (event: any) => {
    const selectedRows = event.api.getSelectedRows();

    setSelectedOffers([...selectedRows]); // Set all selected rows
  };

  const onRowClicked = (event: any) => {
    if (listOfOngoingTradesAts.includes(event.data.qortalAtAddress)) return;
    const selectedRows = gridRef.current?.api.getSelectedRows();
    setSelectedOffers([...selectedRows]); // Always spread the array to ensure state updates correctly
  };

  const updateGridData = (newData: any) => {
    setOffers(newData);
  };

  const getRowId = useCallback(function (params: any) {
    return String(params.data.qortalAtAddress);
  }, []);

  const selectedTotalQORT = useMemo(() => {
    const total = selectedOffers.reduce((acc: number, curr: any) => {
      return acc + (+curr.qortAmount || 0); // Ensure qortAmount is defined
    }, 0);
    return total;
  }, [selectedOffers]);

  const handleClose = (
    event?: React.SyntheticEvent | Event,
    reason?: SnackbarCloseReason
  ) => {
    if (reason === "clickaway") {
      return;
    }

    setOpen(false);
    setInfo(null);
  };

  useEffect(() => {
    signedUnlockingFeesRef.current = signedUnlockingFees;
    feeRef.current = fee;

    if (gridRef.current?.api && selectedCoinRef.current !== 'PIRATECHAIN') {

      gridRef.current.api.forEachNode((rowNode: RowNode) => {
        const qortalAtAddress = rowNode.data?.qortalAtAddress;
        const hasSignedFee = signedUnlockingFeesRef.current?.find(
          (item) => item?.atAddress === qortalAtAddress
        );

        const isSelectable =
          !hasSignedFee || hasSignedFee.fee <= feeRef.current;

        rowNode.setRowSelectable(isSelectable); // ✅ apply logic per row
      });

      // Optional: refresh selection/checkbox visuals
      gridRef.current?.api?.refreshCells({ force: true });
    }
  }, [signedUnlockingFees, fee]);

  if (selectedCoin !== "PIRATECHAIN" && (!signedUnlockingFees || fee === undefined || fee === null))
    return null;

  return (
    <MainContainer>
      {selectedCoin === "PIRATECHAIN" && arrrTradeFee === null && <Typography>ARRR fee estimate unavailable. Connect to the updated Core to buy; retrying automatically.</Typography>}
      <div
        className="ag-theme-alpine-dark"
        style={{ height: 400, width: "100%" }}
      >
        {isLoadingTrades && (
          <Box sx={{
            width: '100%',
            display: 'flex',
            justifyContent: 'center',
            gap: '20px'
          }}>
            <Typography>Loading Trades</Typography>
          <FallingLines color="white" width="30" visible={true} />

          </Box>
        )}
        <Box sx={{
          width: '100%',
          visibility: isLoadingTrades ? 'hidden' : 'visible',
          height: '100%'
        }}>
<AgGridReact
          ref={gridRef}
          columnDefs={columnDefs}
          defaultColDef={defaultColDef}
          rowData={offersWithoutOngoing}
          onRowClicked={onRowClicked}
          onSelectionChanged={onSelectionChanged}
          getRowStyle={getRowStyle}
          autoSizeStrategy={autoSizeStrategy}
          selectionColumnDef={selectionColumnDef}
          rowSelection={{
            mode: selectedCoin === "PIRATECHAIN" ? "singleRow" : "multiRow",
            enableClickSelection: true,
            enableSelectionWithoutKeys: true,
            checkboxes: true,
            headerCheckbox: selectedCoin !== "PIRATECHAIN",
            isRowSelectable: (params) => {
              if(selectedCoinRef.current === 'PIRATECHAIN') return true
              let selectable = true;
              const hasSignedFee = signedUnlockingFeesRef.current?.find(
                (item) => item?.atAddress === params.data.qortalAtAddress
              );
              if (!hasSignedFee) selectable = true;

              if (hasSignedFee && hasSignedFee?.fee > feeRef.current)
                selectable = false;
              return selectable;
            },
          }}
          suppressHorizontalScroll={false} // Allow horizontal scroll on mobile if needed
          suppressCellFocus={true} // Prevents cells from stealing focus in mobile
          // pagination={true}
          // paginationPageSize={10}
          //  domLayout='autoHeight'
          getRowId={(params) => params.data.qortalAtAddress} // Ensure rows have unique IDs
          enableBrowserTooltips={true}
        />
      </Box>
      {hiddenOffersNote && (
        <Typography sx={{ fontSize: "14px", color: "gray", marginTop: "8px" }}>
          {hiddenOffersNote}
        </Typography>
      )}
        
        {/* {selectedOffer && (
        <Button onClick={buyOrder}>Buy</Button>

      )} */}
      </div>
      <div
        style={{
          height: "150px",
        }}
      />
      <BuyContainer>
        <BuyContainerDivider />
        <Box
          sx={{
            display: "flex",
            gap: "5px",
            flexDirection: "column",
            width: "100%",
          }}
        >
          <Typography
            sx={{
              fontSize: "16px",
              color: "white",
              width: "calc(100% - 75px)",
            }}
          >
            {selectedTotalQORT?.toFixed(8)} QORT
          </Typography>
          <Box
            sx={{
              display: "flex",
              gap: "20px",
              alignItems: "center",
              width: "calc(100% - 75px)",
            }}
          >
            <Typography
              sx={{
                fontSize: "16px",
                backgroundColor:
                  selectedTotalLTC > foreignCoinBalance ? "red" : "unset",
                color: "white",
              }}
            >
              <span>{selectedTotalText ?? "Unavailable"}</span>{" "}
              <span
                style={{
                  marginLeft: "auto",
                }}
              >{`${getCoinLabel()} ${
                selectedCoin === "PIRATECHAIN" ? "including estimated fees" : "including unlocking reserve; funding fee extra"
              }`}</span>
            </Typography>
          </Box>
          <Typography
            sx={{
              fontSize: "16px",
              color: "white",
            }}
          >
            <span>{foreignCoinBalance?.toFixed(8)}</span>{" "}
            <span
              style={{
                marginLeft: "auto",
              }}
            >
              {`${getCoinLabel()} `} balance
            </span>
          </Typography>
        </Box>
        {BuyButton()}
      </BuyContainer>
      <Snackbar
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        open={open}
        onClose={handleClose}
      >
        <Alert
          onClose={handleClose}
          severity={info?.type}
          variant="filled"
          sx={{ width: "100%" }}
        >
          {info?.message}
        </Alert>
      </Snackbar>
      {isShowInfo && (
        <Dialog
          open={isShowInfo}
          aria-labelledby="alert-dialog-title"
          aria-describedby="alert-dialog-description"
        >
          <DialogTitle id="alert-dialog-title">{"Download record"}</DialogTitle>
          <DialogContent>
            <DialogContentText
              id="alert-dialog-description"
              sx={{
                color: "white",
              }}
            >
              {messageInfo.message}
            </DialogContentText>
            <Button
              onClick={async () => {
                try {
                  const fileName = "traderecord_" + Date.now() + "_" + ".json";
                  const dataString = JSON.stringify(record);
                  const blob = new Blob([dataString], {
                    type: "application/json",
                  });
                  await qortalRequest({
                    action: "SAVE_FILE",
                    filename: fileName,
                    blob,
                  });
                } catch (error) {}
              }}
            >
              Save Record
            </Button>
          </DialogContent>
          <DialogActions>
            <Button variant="outlined" onClick={onOkInfo} autoFocus>
              Close
            </Button>
          </DialogActions>
        </Dialog>
      )}
      {isShowTradesUnknownFee && (
        <Dialog
          open={isShowTradesUnknownFee}
          aria-labelledby="alert-dialog-title"
          aria-describedby="alert-dialog-description"
          PaperProps={{
            style: {
              backgroundColor: "rgb(39, 40, 44)",
              background: "rgb(39, 40, 44)",
            },
          }}
        >
          <DialogTitle sx={{
         
            background: "rgb(39, 40, 44)"

          }} id="alert-dialog-title">Warning</DialogTitle>
          <DialogContent sx={{ borderColor: "#333" }}>
            <DialogContentText
              id="alert-dialog-description"
              sx={{ color: "white" }}
            >
              Some of your buy orders have unknown unlocking fees.
            </DialogContentText>
            <Spacer height="20px" />
            <DialogContentText
              id="alert-dialog-description"
              sx={{ color: "white" }}
            >
              You may proceed with your purchases without removing these orders,
              but there is a higher risk that the trades may not go through. In
              such cases, you will be refunded.
            </DialogContentText>

            <Spacer height="20px" />
            <FormControl>
              <RadioGroup
                aria-labelledby="demo-controlled-radio-buttons-group"
                name="controlled-radio-buttons-group"
                value={isRemoveOrders}
                onChange={handleChange}
              >
                <FormControlLabel
                  value={"remove"}
                  control={
                    <Radio
                      sx={{
                        "&.Mui-checked": {
                          color: "white",
                        },
                        "& .MuiSvgIcon-root": {
                          color: "white",
                        },
                      }}
                    />
                  }
                  label="Remove orders with unknown unlocking fees"
                />
                <FormControlLabel
                  value={'keep'}
                  control={
                    <Radio
                      sx={{
                        "&.Mui-checked": {
                          color: "white",
                        },
                        "& .MuiSvgIcon-root": {
                          color: "white",
                        },
                      }}
                    />
                  }
                  label="Keep orders with unknown unlocking fees"
                />
              </RadioGroup>
            </FormControl>

            
          </DialogContent>
          <DialogActions sx={{
            background: "rgb(39, 40, 44)",
          }}>
            <Button
              variant="outlined"
              onClick={onCancelTradesUnknownFee}
              autoFocus
            >
              Close
            </Button>
            <Button
              variant="outlined"
              onClick={onOkTradesUnknownFee}
              autoFocus
            >
              Continue
            </Button>
          </DialogActions>
        </Dialog>
      )}

{isShowAskToUpdateFee && (
        <Dialog
          open={isShowAskToUpdateFee}
          aria-labelledby="alert-dialog-title"
          aria-describedby="alert-dialog-description"
          PaperProps={{
            style: {
              backgroundColor: "rgb(39, 40, 44)",
              background: "rgb(39, 40, 44)",
            },
          }}
        >
          <DialogTitle  sx={{
            background: "rgb(39, 40, 44)",
          }} id="alert-dialog-title">Suggestion</DialogTitle>
          <DialogContent sx={{ borderColor: "#333" }}>
            <DialogContentText
              id="alert-dialog-description"
              sx={{ color: "white" }}
            >
              Your current unlocking fee is higher than necessary. You can lower it to match the highest required fee and reduce costs.
            </DialogContentText>
            <Spacer height="20px" />
     

            
          </DialogContent>
          <DialogActions   sx={{
              background: "rgb(39, 40, 44)",
            }}>
            <Button
              variant="outlined"
              onClick={onOkAskToUpdateFee}
              
            >
              Continue without updating
            </Button>
            <Button
              variant="outlined"
              onClick={async (e)=> {
                try {
                  await updateFee(messageAskToUpdateFee.message)
                } catch (error) {
                  console.error(error)
                }
                onOkAskToUpdateFee(e)
              }}
              
            >
              Lower fee
            </Button>
          </DialogActions>
        </Dialog>
      )}
      {isShowBuyInProgress && (
        <Dialog
          open={isShowBuyInProgress}
          aria-labelledby="alert-dialog-title"
          aria-describedby="alert-dialog-description"
          PaperProps={{
            style: {
              backgroundColor: "rgb(39, 40, 44)",
              background: "rgb(39, 40, 44)",
            },
          }}
        >
          <DialogContent
            sx={{
              width: "450px",
              height: "450px",
              maxHeight: "calc(90vh - 55px)",
              maxWidth: "90%",
              background: "rgb(39, 40, 44)",
              overflow: "auto",
            }}
          >
            {isShowBuyInProgress?.status === "error" && (
              <Box>
                <Typography>
                  <ErrorIcon
                    sx={{
                      color: "red",
                    }}
                  />
                  {isShowBuyInProgress?.title ?? "Failed to submit buy order."}
                </Typography>
                <Spacer height="20px" />
                <Typography sx={{ whiteSpace: "pre-line" }}>{isShowBuyInProgress?.message}</Typography>
              </Box>
            )}
            {isShowBuyInProgress?.status === "success" && (
              <Box>
                <Typography>
                  <CheckCircleIcon
                    sx={{
                      color: "green",
                    }}
                  />
                  {` Successfully submitted order.`}
                </Typography>
                <Spacer height="20px" />
                <Typography>
                  You can see the progress of your order in the "Pending" table.
                </Typography>
                <Spacer height="20px" />
                <Typography>
                  Note: Submission of an order does not necessarily mean that
                  your submission will be the one completing the order. Another
                  account may have submitted it before you.
                </Typography>
              </Box>
            )}
            {isShowBuyInProgress?.status === "buying" && (
              <Box>
                <Typography>
                  <Hourglass
                    visible={true}
                    height="25"
                    width="25"
                    ariaLabel="hourglass-loading"
                    wrapperStyle={{}}
                    wrapperClass=""
                    colors={["#306cce", "#72a1ed"]}
                  />
                  {` Attempting to submit buy order`}
                </Typography>
                <Spacer height="20px" />
                <Typography>
                  Please do not leave this application until there is a
                  response. Please wait!
                </Typography>
                <Spacer height="20px" />
                {isUsingGateway && (
                  <>
                    <Typography>
                      Using gateway: might take up to 3 minutes to submit the
                      buy order.
                    </Typography>
                    <Spacer height="20px" />
                    <Box
                      sx={{
                        width: "100%",
                        display: "flex",
                        justifyContent: "center",
                      }}
                    >
                      <CountdownCircleTimer
                        isPlaying
                        duration={180}
                        colors={["#004777", "#F7B801", "#A30000", "#A30000"]}
                        colorsTime={[7, 5, 2, 0]}
                        onComplete={() => {
                          //nothing
                        }}
                        size={60}
                        strokeWidth={4}
                      >
                        {({ remainingTime }) => (
                          <Typography>{remainingTime}</Typography>
                        )}
                      </CountdownCircleTimer>
                    </Box>
                  </>
                )}
              </Box>
            )}
          </DialogContent>
          <DialogActions
            sx={{
              background: "rgb(39, 40, 44)",
            }}
          >
            <Button
              disabled={isShowBuyInProgress?.status === "buying"}
              variant="outlined"
              onClick={() => {
                setIsShowBuyInProgress(null);
              }}
              autoFocus
            >
              Close
            </Button>
          </DialogActions>
        </Dialog>
      )}
      <Dialog
        open={!!openShowOfferDetails}
        aria-labelledby="alert-dialog-title"
        aria-describedby="alert-dialog-description"
        PaperProps={{
          style: {
            backgroundColor: "rgb(39, 40, 44)",
            background: "rgb(39, 40, 44)",
          },
        }}
      >
        <DialogTitle
          sx={{
            maxHeight: "calc(90vh - 55px)",
            maxWidth: "90%",
            background: "rgb(39, 40, 44)",
            overflow: "auto",
          }}
        >
          <Typography variant="subtitle1">
            Buy {openShowOfferDetails?.qortAmount} QORT @{" "}
            {openShowOfferDetails?.foreignAmount} {getCoinLabel()}
          </Typography>
        </DialogTitle>
        <IconButton
          aria-label="close"
          onClick={() => setOpenShowOfferDetails(null)}
          sx={{ position: "absolute", right: 8, top: 8, color: "#fff" }}
        >
          <CloseIcon />
        </IconButton>
        <DialogContent dividers sx={{ borderColor: "#333" }}>
          {fee &&
            openShowOfferDetails?.fee &&
            +fee < +openShowOfferDetails?.fee && (
              <Box
                sx={{
                  background: "red",
                  padding: "10px",
                  borderRadius: "5px",
                }}
              >
                <Typography sx={{ color: "white" }}>
                  The unlocking fee on this node is lower than the amount
                  required for this order.
                </Typography>
                <Spacer height="10px" />
                <Typography sx={{ color: "white" }}>
                  If you're using your own node, you can change the fee by
                  clicking the "Fee" button next to the coin selector.
                </Typography>
              </Box>
            )}
          <TradeRow
            enableSlice
            enableCopy
            label="Seller"
            value={openShowOfferDetails?.qortalCreator}
            extra={qortalNames[openShowOfferDetails?.qortalCreator]}
          />
          <TradeRow
            label="Amount"
            value={`${openShowOfferDetails?.qortAmount} QORT`}
          />
          <TradeRow
            label="Total"
            value={`${openShowOfferDetails?.foreignAmount} ${getCoinLabel()}`}
          />
          <TradeRow
            label="Price"
            value={`${
              +openShowOfferDetails?.foreignAmount /
              +openShowOfferDetails?.qortAmount
            } ${getCoinLabel()}/QORT`}
          />
          {parseAtomicFee(openShowOfferDetails?.fee) !== null && (
            <TradeRow
              label="Published unlocking fee"
              value={formatTradeFee(openShowOfferDetails?.fee, getCoinLabel() || undefined)}
            />
          )}

          <TradeRow
            enableSlice
            enableCopy
            label="AT Address"
            value={openShowOfferDetails?.qortalAtAddress}
          />
        </DialogContent>
        <DialogActions
          sx={{
            background: "rgb(39, 40, 44)",
          }}
        >
          <Button
            variant="outlined"
            onClick={() => {
              setOpenShowOfferDetails(null);
            }}
            autoFocus
          >
            Close
          </Button>
        </DialogActions>
      </Dialog>
    </MainContainer>
  );
};

const TradeRow = ({
  label,
  value,
  extra,
  enableSlice,
  enableCopy,
}: {
  label: string;
  value: string;
  extra?: string;
  enableSlice?: boolean;
  enableCopy?: boolean;
}) => (
  <Box
    sx={{
      display: "flex",
      flexDirection: "column",
      mb: 2,
    }}
  >
    <Typography variant="caption" color="gray">
      {label}
    </Typography>

    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1,
        flexWrap: "wrap",
      }}
    >
      <Typography variant="body2" sx={{ fontWeight: 500 }}>
        {enableSlice && value?.length > 18
          ? value?.slice(0, 6) + "..." + value.slice(-4)
          : value}
      </Typography>
      {enableCopy && (
        <Tooltip title="Copy">
          <IconButton size="small" onClick={() => copyToClipboard(value)}>
            <ContentCopyIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
      {extra && (
        <Typography variant="body2" color="gray">
          {extra}
        </Typography>
      )}
    </Box>
  </Box>
);

const SelectWithInfoCell = ({ selectTradeForDetails }) => {
  const handleInfoClick = (e: React.MouseEvent) => {
    e.stopPropagation(); // Prevents row selection
    selectTradeForDetails();
    // alert(`Info for ${data.qortalAtAddress}`); // Replace with your own UI
  };

  return (
    <div
      className="ag-cell-ignore-selection"
      style={{ display: "flex", alignItems: "center", gap: 6 }}
    >
      <IconButton
        size="small"
        onClick={handleInfoClick}
        onClickCapture={(e) => {
          e.stopPropagation();
          handleInfoClick(e);
        }}
        onMouseDown={(e) => e.stopPropagation()} // 👈 this is key
        sx={{ minWidth: 0, padding: "0 4px" }}
      >
        <InfoOutlineIcon />
      </IconButton>
    </div>
  );
};
