# LOT2-TODAY-03 · Today work and focus

Original source 43f576e37bbbc0b13f3e181f10168f68fa78186d. Reviewed correction 2a7ad5b81fd2e5bb9d007aac202d1eab6fa51153. Integrated on 0945380d35ee07289f60221afee5e2ef6c7f0b30.

On phones, inventory KPIs precede Next work, offline status when present, Record and To review. Confirmation returns focus to the work heading after completion. Cancelling restores the invoking button.

The frontend matches the reviewed source byte for byte. The isolated Quality run passed all 26 tests with `pnpm exec vitest run src/collection/DashboardScreen.test.tsx src/record/MobileSliceD.test.tsx src/components/ConfirmDialog.test.tsx` from the frontend directory. These component tests use simulated data. Integrated browser checks remain pending.
