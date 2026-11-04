import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AgGridReact } from 'ag-grid-react';
import { ColDef, RowClassParams, RowStyle, SizeColumnsToContentStrategy } from 'ag-grid-community';
import 'ag-grid-community/styles/ag-grid.css';
import 'ag-grid-community/styles/ag-theme-alpine.css';
import gameContext from '../../contexts/gameContext';

const autoSizeStrategy: SizeColumnsToContentStrategy = {
    type: 'fitCellContents'
};

export const OngoingTrades = () => {
    const { onGoingTrades, getCoinLabel, selectedCoin } = useContext(gameContext);
    const gridRef = useRef<any>(null)

    const filteredOngoingTrades = useMemo(()=> {
        return onGoingTrades?.filter((item)=> (item?.tradeInfo?.foreignBlockchain || item.foreignBlockchain || selectedCoin) === selectedCoin)
      }, [onGoingTrades, selectedCoin])
  
    const onGridReady = useCallback((params: any) => {
        // params.api.sizeColumnsToFit(); // Adjust columns to fit the grid width
        // const allColumnIds = params.columnApi.getAllColumns().map((col: any) => col.getColId());
        // params.columnApi.autoSizeColumns(allColumnIds); // Automatically adjust the width to fit content
      }, []);
     
    const defaultColDef = {
        resizable: true, // Make columns resizable by default
        sortable: true, // Make columns sortable by default
        suppressMovable: true, // Prevent columns from being movable
      };

    const columnDefs: ColDef[] = [
        {
            headerName: "Status", valueGetter: (params) => {
                const status = params.data.status;
                return ({ "refund-pending": "Awaiting foreign-chain refund", "refunding": "Refund broadcast / confirming",
                  "refunded": "Foreign-chain refund confirmed", "completed": "QORT received", "recovery-required": "Multiple attempts: check recovery",
                  "submission-unknown": "Submission status unknown", "trade-failed": "Submission failed", "trade-ongoing": "Submitted",
                  "message-sent": "Requested", "submitted": "Submitted", "trading": "Trading" })[status] || status;

            },
            resizable: true ,
            flex: 1, minWidth: 100
        },
        { headerName: "Amount (QORT)", valueGetter: (params) => +params.data.tradeInfo?.qortAmount, resizable: true, flex: 1, minWidth: 150  },
        { headerName: `${getCoinLabel()}/QORT`, valueGetter: (params) => +params.data.tradeInfo?.expectedForeignAmount / +params.data.tradeInfo?.qortAmount , resizable: true , flex: 1, minWidth: 150},
        { headerName: `Total ${getCoinLabel()} Value`, valueGetter: (params) => +params.data.tradeInfo?.expectedForeignAmount, resizable: true , flex: 1, minWidth: 150,
    },
        {
            headerName: "Notes",  valueGetter: (params) => {
                if (params.data.statusError) return params.data.statusError;
                if (["refund-pending", "refunding"].includes(params.data.status)) return "The QORT offer state does not confirm that your foreign coins were refunded. Keep this record until the refund is confirmed.";
                if (params.data.status === "completed") return "QORT received. Your balance may take a moment to update.";
                if (params.data.status === "refunded") return "Your foreign-chain refund is confirmed.";
                if (params.data.status === "recovery-required") return "Several buyer attempts share this offer. Keep all recovery records and check their tradebot states.";
                return params.data.message || "Awaiting tradebot or chain confirmation";
            }, resizable: true, flex: 1, minWidth:300,     autoHeight: true,    cellStyle: { whiteSpace: 'normal', wordBreak: 'break-word', padding: '5px' },
        }
    ];

    // const getRowStyle = (params: any) => {
    //     if (params.data.qortalAtAddress === selectedOffer?.qortalAtAddress) {
    //       return { background: 'lightblue' };
    //     }
    //     return null;
    //   };
    const getRowId = useCallback(function (params: any) {
        return String(params.data?.recordId);
    }, []);

 

    return (
        <div className="ag-theme-alpine-dark" style={{ height: 225, width: '100%', display: filteredOngoingTrades?.length === 0 && 'none' }}>
            <AgGridReact
                    onGridReady={onGridReady}
                    ref={gridRef}

                columnDefs={columnDefs}
                defaultColDef={defaultColDef}
                rowData={filteredOngoingTrades}
                // onRowClicked={onRowClicked}
                rowSelection={{ mode: "singleRow", enableClickSelection: true }}
                getRowId={getRowId}
                autoSizeStrategy={autoSizeStrategy}
                suppressHorizontalScroll={false} // Allow horizontal scroll on mobile if needed
                suppressCellFocus={true} // Prevents cells from stealing focus in mobile
                // pagination={true}
        // paginationPageSize={10}
        // domLayout='autoHeight'

            // getRowStyle={getRowStyle}
            
            />
        </div>
    );
}
