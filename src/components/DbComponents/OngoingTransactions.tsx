import { useEffect, useState, useCallback, useRef } from "react";
import { useIndexedDBContext } from "../../contexts/indexedDBContext";
import { readRecoveryRecords, upsertRecovery, saveRecoveryRecords } from "../../utils/indexedDB";
import { RecoveryRecord, reconcileTrade } from "../../utils/tradeState";
import { useTradeBotStream } from "../../hooks/useTradeBotStream";
import { refreshRecoveryRecords } from "../../utils/refreshRecovery";

export const useGetOngoingTransactions = ({ qortAddress, selectedCoin }) => {
  const db = useIndexedDBContext() as IDBDatabase | null;
  const [transactions, setTransactions] = useState<RecoveryRecord[]>([]);
  const transactionsOwner = useRef("");
  const [sellOrders, setSellOrders] = useState([]);
  const [sellOrderAts, setSellOrderAts] = useState([]);
  const tradeBotStates = useTradeBotStream(qortAddress, selectedCoin);
  const bots = useRef(tradeBotStates);
  bots.current = tradeBotStates;
  const scopeRef = useRef<{ db: IDBDatabase; account: string; coin: string } | null>(null);
  if (!scopeRef.current || scopeRef.current.db !== db || scopeRef.current.account !== qortAddress || scopeRef.current.coin !== selectedCoin)
    scopeRef.current = { db, account: qortAddress, coin: selectedCoin };
  const scope = scopeRef.current;
  const generation = useRef(0);
  const pending = useRef<Promise<void> | null>(null);
  const activeController = useRef<AbortController | null>(null);
  useEffect(() => {
    generation.current++;
    pending.current = null;
    setTransactions([]);
    return () => { generation.current++; activeController.current?.abort(); if (scopeRef.current === scope) scopeRef.current = null; };
  }, [scope]);

  const fetchOngoingTransactions = useCallback(() => {
    if (!db || !qortAddress || scopeRef.current !== scope) return Promise.resolve();
    if (pending.current) return pending.current;
    const epoch = generation.current;
    const controller = new AbortController();
    activeController.current = controller;
    const task = (async () => {
      try {
        const all = await readRecoveryRecords(db, qortAddress);
        const rows = all.filter(row => !["completed", "refunded", "trade-failed", "other-account"].includes(row.status) || row.updatedAt > Date.now() - 86400000);
        if (epoch !== generation.current || controller.signal.aborted) return;
        transactionsOwner.current = qortAddress;
        setTransactions(rows.sort((a, b) => b.createdAt - a.createdAt));
        const results = await refreshRecoveryRecords(rows, controller.signal);
        if (epoch !== generation.current || controller.signal.aborted) return;
        const reconciled = results.map(row => row.tradeInfo ? reconcileTrade(row, row.tradeInfo, bots.current) : row);
        const saved = await saveRecoveryRecords(db, reconciled);
        if (epoch === generation.current) { transactionsOwner.current = qortAddress; setTransactions(saved.sort((a, b) => b.createdAt - a.createdAt)); }
      } catch (error) { if (!controller.signal.aborted) console.error("Unable to refresh trade status", error); }
    })();
    pending.current = task;
    task.finally(() => { if (pending.current === task) pending.current = null; });
    return task;
  }, [db, qortAddress, scope]);

  useEffect(() => {
    setTransactions(rows => rows.map(row => row.tradeInfo ? reconcileTrade(row, row.tradeInfo, tradeBotStates) : row));
  }, [tradeBotStates]);

  const updateTransactionInDB = useCallback(async (payload) => {
    if (!db || !payload.qortAddress || !payload.qortalAtAddresses?.length) throw new Error("Recovery storage is not ready");
    const result = await upsertRecovery(db, payload);
    document.dispatchEvent(new Event("qtrade-recovery-updated"));
    return result;
  }, [db]);

  useEffect(() => {
    const updated = () => {
      const active = pending.current;
      if (active) active.then(() => fetchOngoingTransactions());
      else fetchOngoingTransactions();
    };
    document.addEventListener("qtrade-recovery-updated", updated);
    return () => document.removeEventListener("qtrade-recovery-updated", updated);
  }, [fetchOngoingTransactions]);

  // Fetch transactions with a specific status and signature
  const fetchTemporarySellOrders = useCallback(async () => {
    if (!db || !qortAddress) return;
  
    try {
      const transactionStore = db.transaction("temporarySellOrders", "readonly").objectStore("temporarySellOrders");
  
      const result = await new Promise((resolve, reject) => {
        const data = [];
        const request = transactionStore.openCursor();
  
        request.onsuccess = (event) => {
          const cursor = request.result;
  
          if (cursor) {
            const transaction = cursor.value;
            // Manually filter by qortAddress
            if (transaction.qortAddress === qortAddress) {
              data.push(transaction);
            }
            
            cursor.continue();
          } else {
            // Deduplicate transactions by atAddress, prioritizing non-temporary ones
            const uniqueTransactions = new Map();
            [...sellOrderAts, ...data].forEach((transaction) => {
              const key = transaction.atAddress;
  
              if (uniqueTransactions.has(key)) {
                const existingTransaction = uniqueTransactions.get(key);
  
                // Keep the transaction that does not have 'isTemp' set to true
                if (!existingTransaction.isTemp) return;
              }
  
              uniqueTransactions.set(key, transaction);
            });
  
            // Sort by createdAt in descending order and update the state
            setSellOrders(
              Array.from(uniqueTransactions.values()).sort((a, b) => b.createdAt - a.createdAt)
            );
  
            resolve(Array.from(uniqueTransactions.values())); // Return deduplicated results
          }
        };
  
        request.onerror = (event) => reject(request.error);
      });
  
      return result;
    } catch (error) {
      console.error("Error fetching transactions by qortAddress:", error);
    }
  }, [db, sellOrderAts, qortAddress]);
  
  


const updateTemporaryFailedTradeBots = useCallback(async ({
  atAddress,
  status,
  qortAddress,
  ...props
}) => {
  if (!db || !atAddress || !qortAddress) return;

  try {
    return new Promise((resolve, reject) => {
      const transactionStore = db.transaction("temporarySellOrders", "readwrite").objectStore("temporarySellOrders");

      const request = transactionStore.get(atAddress);

      request.onsuccess = (event) => {
        const existingTransaction = request.result;

        // Prepare the new or updated transaction object
        const newTransaction = {
          atAddress,
          status,
          isTemp: true,
          createdAt: existingTransaction ? existingTransaction.createdAt : Date.now(),
          qortAddress,
          ...props
        };

        transactionStore.put(newTransaction); // Upsert
      };

      request.onerror = (event) => {
        console.error("Error fetching transaction:", request.error);
        reject(request.error);
      };

      transactionStore.transaction.oncomplete = () => {
        resolve(true)
      };
      transactionStore.transaction.onerror = (error) => reject(error);
    });
  } catch (error) {
    console.error("Error updating transaction in IndexedDB:", error);
  }
}, [db, qortAddress]);

const deleteTemporarySellOrder = useCallback(async (atAddress) => {
  if (!db || !atAddress) return;

  try {
    return new Promise((resolve, reject) => {
      const transactionStore = db.transaction("temporarySellOrders", "readwrite").objectStore("temporarySellOrders");

      const request = transactionStore.delete(atAddress);

      request.onsuccess = () => {
        resolve(true); // Resolve with success
      };

      request.onerror = (event) => {
        console.error("Error deleting transaction:", request.error);
        reject(request.error); // Reject with error
      };
    });
  } catch (error) {
    console.error("Error deleting transaction:", error);
  }
}, [db, qortAddress]);


  useEffect(() => {


    fetchOngoingTransactions();
  }, [fetchOngoingTransactions, selectedCoin]);

  useEffect(()=> {
    fetchTemporarySellOrders()
  }, [fetchTemporarySellOrders])


  return {
    tradeBotStates, onGoingTrades: transactionsOwner.current === qortAddress ? transactions : [], fetchOngoingTransactions, updateTransactionInDB, deleteTemporarySellOrder, updateTemporaryFailedTradeBots, fetchTemporarySellOrders, sellOrders };
};
