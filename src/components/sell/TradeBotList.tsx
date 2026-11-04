import { ColDef } from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";
import React, {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { autoSizeStrategy } from "../Grids/TradeOffers";
import { activeBotStatus, errorMessage } from "../../utils/tradeState";
import {
  Alert,
  Box,
  Snackbar,
  SnackbarCloseReason,
  Typography,
} from "@mui/material";
import gameContext from "../../contexts/gameContext";
import { BuyContainerDivider } from "../Grids/Table-styles";

const defaultColDef = {
  resizable: true, // Make columns resizable by default
  sortable: true, // Make columns sortable by default
  suppressMovable: true, // Prevent columns from being movable
};

export default function TradeBotList({ qortAddress, failedTradeBots }) {
  const [tradeBotList, setTradeBotList] = useState([]);
  const [selectedTrade, setSelectedTrade] = useState(null);
  const cancelPending = useRef(false);
  const gridRef = useRef<any>(null);
  const {
    updateTemporaryFailedTradeBots,
    fetchTemporarySellOrders,
    deleteTemporarySellOrder,
    getCoinLabel,
    selectedCoin,
    tradeBotStates,
  } = useContext(gameContext);
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<any>(null);
  const filteredOutTradeBotListWithoutFailed = useMemo(() => {
    const list = tradeBotList.filter(
      (item) =>
        !failedTradeBots.some(
          (failedItem) => failedItem.atAddress === item.atAddress
        )
    );
    return list;
  }, [failedTradeBots, tradeBotList]);

  const columnDefs: ColDef[] = useMemo(() => {
    return [
      {
        headerName: "QORT AMOUNT",
        field: "qortAmount",
        flex: 1, // Flex makes this column responsive
        minWidth: 150, // Ensure it doesn't shrink too much
        resizable: true,
      },
      {
        headerName: `${getCoinLabel()}/QORT`,
        valueGetter: (params) =>
          +params.data.foreignAmount / +params.data.qortAmount,
        sortable: true,
        sort: "asc",
        flex: 1, // Flex makes this column responsive
        minWidth: 150, // Ensure it doesn't shrink too much
        resizable: true,
      },
      {
        headerName: `Total ${getCoinLabel()} Value`,
        field: "foreignAmount",
        flex: 1, // Flex makes this column responsive
        minWidth: 150, // Ensure it doesn't shrink too much
        resizable: true,
      },
      {
        headerName: "Status",
        field: "status",
        flex: 1, // Flex makes this column responsive
        minWidth: 300, // Ensure it doesn't shrink too much
        resizable: true,
      },
    ];
  }, [selectedCoin, getCoinLabel]);
  useEffect(() => {
    const rows = tradeBotStates.filter(row => row.creatorAddress === qortAddress)
      .map(row => ({ ...row, status: activeBotStatus(row.tradeState, row.foreignRefundConfirmed) })).filter(row => row.status);
    setTradeBotList(rows);
    setSelectedTrade(previous => previous && rows.find(row => row.tradeNativeAddress === previous.tradeNativeAddress) || null);
  }, [tradeBotStates, qortAddress]);

  const onSelectionChanged = (event: any) => {
    const selectedRows = event.api.getSelectedRows();
    if (selectedRows[0]) {
      setSelectedTrade(selectedRows[0]);
    } else {
      setSelectedTrade(null);
    }
  };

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

  const cancelSell = async () => {
    if (cancelPending.current) return;
    cancelPending.current = true;
    try {
      if (selectedTrade?.status !== "LISTED") return;
      setOpen(true);

      setInfo({
        type: "info",
        message: "Attempting to cancel sell order",
      });
      const res = await qortalRequestWithTimeout(
        {
          action: "CANCEL_TRADE_SELL_ORDER",
          qortAmount: selectedTrade.qortAmount,
          foreignBlockchain: selectedTrade.foreignBlockchain,
          foreignAmount: selectedTrade.foreignAmount,
          atAddress: selectedTrade.atAddress,
        },
        900000
      );
      if (res?.signature) {
        await deleteTemporarySellOrder(selectedTrade.atAddress);

        setSelectedTrade(null);
        setOpen(true);
        setInfo({
          type: "success",
          message:
            "Sell order canceled. Please wait a couple of minutes for the network to propogate the changes",
        });
      }
      if (res?.error || !res?.signature) {
        setOpen(true);
        setInfo({
          type: "error",
          message: errorMessage(res),
        });
      }
    } catch (error) {
      {
        setOpen(true);
        setInfo({
          type: "error",
          message: errorMessage(error),
        });
      }
    } finally { cancelPending.current = false; }
  };

  const CancelButton = () => {
    return (
      <button
        disabled={selectedTrade?.status !== "LISTED" || cancelPending.current}
        onClick={cancelSell}
        style={{
          borderRadius: "8px",
          width: "150px",
          height: "auto",
          minHeight: "30px",
          background:
            selectedTrade?.status !== "LISTED"
              ? "gray"
              : "#4D7345",
          color: "white",
          cursor:
            selectedTrade?.status !== "LISTED"
              ? "default"
              : "pointer",
          border: "1px solid #375232",
          boxShadow: "0px 2.77px 2.21px 0px #00000005",
          marginRight: "15px",
        }}
      >
        Cancel sell order
      </button>
    );
  };

  return (
    <div
      style={{
        width: "100%",
      }}
    >
      <div
        className="ag-theme-alpine-dark"
        style={{ height: 400, width: "100%" }}
      >
        <AgGridReact
          ref={gridRef}
          columnDefs={columnDefs}
          defaultColDef={defaultColDef}
          rowData={filteredOutTradeBotListWithoutFailed}
          // onRowClicked={onRowClicked}
          onSelectionChanged={onSelectionChanged}
          // getRowStyle={getRowStyle}
          autoSizeStrategy={autoSizeStrategy}
          rowSelection={{
            mode: "singleRow",
            enableClickSelection: true,
            checkboxes: true,
          }}
          selectionColumnDef={{
            width: 50,
            pinned: "left",
            resizable: false,
          }}
          suppressHorizontalScroll={false} // Allow horizontal scroll on mobile if needed
          suppressCellFocus={true} // Prevents cells from stealing focus in mobile
          // pagination={true}
          // paginationPageSize={10}
          //  domLayout='autoHeight'
          getRowId={(params) => params.data.tradeNativeAddress}
        />
        {/* {selectedOffer && (
        <Button onClick={buyOrder}>Buy</Button>

      )} */}
      </div>
      <div
        style={{
          height: "120px",
        }}
      />
      <Box
        sx={{
          width: "calc(100% - 14px)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          position: "fixed",
          bottom: "0px",
          height: "100px",
          padding: "7px",
          background: "#323336",
        }}
      >
      <BuyContainerDivider />
        <Box
          sx={{
            display: "flex",
            gap: "5px",
            flexDirection: "column",
            width: "100%",
          }}
        >
          {/* <Typography sx={{
          fontSize: '16px',
          color: 'white',
          width: 'calc(100% - 75px)'
        }}>{selectedTotalQORT?.toFixed(3)} QORT</Typography>  */}
          <Box
            sx={{
              display: "flex",
              gap: "20px",
              alignItems: "center",
              width: "calc(100% - 75px)",
            }}
          >
            {/* <Typography sx={{
          fontSize: '16px',
          color: selectedTotalLTC > foreignCoinBalance ? 'red' : 'white',
        }}><span>{selectedTotalLTC?.toFixed(4)}</span> <span style={{
          marginLeft: 'auto'
        }}>LTC</span></Typography> */}
          </Box>
          {/* <Typography sx={{
          fontSize: '16px',
          color: 'white',
          
        }}><span>{foreignCoinBalance?.toFixed(4)}</span> <span style={{
          marginLeft: 'auto'
        }}>LTC balance</span></Typography> */}
        </Box>
        {CancelButton()}
      </Box>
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
    </div>
  );
}
