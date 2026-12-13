import { CountSlot } from "../components/detail/CountSlot";
import type { EventTargetKind } from "./api";
import { useJournalEntryCount } from "./useJournalEntryCount";

/** The Journal entry count in a fixed-width slot; shows a busy placeholder until loaded. */
export function JournalEntryCount({
  target,
  id,
}: {
  target: EventTargetKind;
  id: string;
}) {
  const count = useJournalEntryCount(target, id);
  return <CountSlot value={count} />;
}
