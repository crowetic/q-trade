# Q-Trade test build

The `trade-refund-fixes` branch produces version `0.0.3-test.4` for use with the
matching updated Core `pirate-changes` build. It does not publish or deploy itself.

Test.4 shows foreign-chain fees in the selected coin's units, including Core's
ARRR funding fee and redeem/refund reserve. Both ARRR amounts are included once
in the buy total. Other coins show the unlocking reserve and funding fee rate;
their actual funding transaction fee depends on transaction size and is separate.
Published unlocking fees are visible in the offer grid for every coin, including
ARRR, and a missing fee quote is shown as unavailable rather than zero.

Fee announcements can be reviewed for every coin before requesting wallet
approval. The review lists each offer and amount, with explicit atomic units if
the coin cannot be resolved. Signing announces the fee to buyers and does not
itself pay a transaction fee. The wallet rechecks the current list before signing.
Sell creation separately explains the QORT execution reserve and wallet approval.
No additional Core or Hub rebuild is required for these display changes.

Test.3 embeds coin icons in the app bundle. DGB was the only coin icon above the
default asset size threshold and needed a separate QDN request on first use.
The dropdown can now display it immediately without waiting for that request.

Test.2 fixes the QORT balance display when Core returns a JSON `value` wrapper.
Both wrapped and plain numeric balances are supported, including zero. Invalid
responses do not replace the last valid balance or display `NaN`; an unknown
balance displays a dash. No additional Core or Hub update is needed for this fix.

Recovery records now distinguish accounts, nodes and buyer attempts. Unresolved
orders remain available beyond 24 hours, including losing bids. The QORT offer's
state is separate from confirmation of a foreign-chain refund. Status reads have
timeouts and bounded concurrency; unavailable status preserves the recovery record.
Submission failures, including the Hub's `"ERROR"` response, are shown as failures.
An intent is saved before submission so a lost response does not erase the order.

ARRR uses Core's public `/crosschain/arrr/tradefees` quote, including the funding
fee and the reserve for the eventual HTLC spend. It does not require signed-fee
discovery. The matching Core must be available for the fee estimate before buying.
There is no automatic retry of buy, sell or cancellation requests.

The app copies the old `tradeDB` records once into `tradeDB-recovery-v1`, preserving
encrypted recovery metadata. The original database stays at its original version
for rollback. New test-build records live in the new store; an older app cannot
display those new records. Keep the test build available for their recovery.
Node endpoints are stored as origins, without API keys in query strings.

Build and verify with Node 20+ and Python 3:

```sh
npm ci
npm test
npm run build
npm run test:production
mkdir -p release-builds
python3 tools/package_test.py
```

The ZIP contains the contents of `dist` at its root, ready for the normal QDN test
app upload. `release-builds` contains its commit, size and SHA-256 manifest. Keep
the previous app package and Core JAR when testing; rollback replaces those files
and restarts Core. No Core re-index or database migration is required.

The tests use fake wallets, IndexedDB, sockets and network responses. The production
DOM test loads the actual split bundles and checks ARRR with signed-fee discovery
unavailable. Test real buys, refunds, restarts and account changes separately using
the owner's normal test-wallet workflow. The existing repository-wide lint baseline
still needs cleanup; the new recovery and socket modules have dedicated checks.
