import { useState } from "react";
import {
  ApiError,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ConfirmDialog } from "./ConfirmDialog";
import type { DeleteRefusalBlocker } from "./deleteRefusal";
import {
  extractMaterialDeleteRefusal,
  materialDeleteCopy,
} from "./materialDeletion";

/**
 * Shared confirmation & refusal dialog for deleting mistaken material records
 * (Plant, PlantGroup, SeedLot, Sowing, VegetativeLot) with zero dependents.
 */
export function MaterialDeleteDialog({
  recordLabel,
  recordHref,
  onDelete,
  onDeleted,
  onClose,
}: {
  recordLabel: string;
  recordHref?: string;
  onDelete: () => Promise<void>;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const { sessionExpired } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blockers, setBlockers] = useState<
    readonly DeleteRefusalBlocker[] | undefined
  >(undefined);
  const copy = materialDeleteCopy(recordLabel);

  async function handleConfirm() {
    if (pending) return;
    setPending(true);
    setError(null);
    setBlockers(undefined);
    try {
      await onDelete();
      onDeleted();
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      if (isDemoReadOnlyError(failure)) {
        onClose();
        return;
      }
      const refusal = extractMaterialDeleteRefusal(failure, recordHref);
      if (refusal) {
        setError(refusal.message);
        setBlockers(refusal.blockers);
      } else {
        setError(copy.fallbackError);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <ConfirmDialog
      title={copy.title}
      description={copy.body}
      confirmLabel={copy.confirmLabel}
      pendingLabel={copy.pendingLabel}
      pending={pending}
      error={error}
      blockers={blockers}
      onConfirm={() => void handleConfirm()}
      onClose={onClose}
    />
  );
}
