# LOT2-ORDERS-02 · Order totals and search recovery

Original source 31880c1de9eecb869641560426bd5ec8d4f1ff6a. Integrated on 0945380d35ee07289f60221afee5e2ef6c7f0b30.

Filtered orders show the match count and omit the extra total. Zero matches hide pagination. Clearing the query keeps supplier and sort, and resets the page. Other directories keep the default total display.

The frontend matches the reviewed source byte for byte. The isolated Quality run passed all 72 tests with `pnpm exec vitest run src/orders/OrderScreen.test.tsx src/components/DirectoryResults.test.tsx src/components/DirectoryPage.test.tsx` from the frontend directory. These component tests use simulated data. Integrated browser checks remain pending.
