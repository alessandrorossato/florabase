import { useCanWrite } from "../auth/useCanWrite";
import { useEffect, useRef, useState } from "react";
import { useLookOnly } from "../components/lookOnly";
import { OverflowMenu } from "../components/ReferenceUI";
import { usePhoneWidth } from "../components/usePhoneWidth";
import { MoveDialog } from "../move/MoveDialog";
import { useMaterialActionSaver } from "../offline-actions/useActions";
import type { BulkResult } from "./api";
import { BulkCareDialog, BulkCareSuccessNotice } from "./BulkCare";
import type { CareResult, BulkCareRecordReference } from "./careApi";
import "./bulk-phone.css";
import {
  BULK_LIMIT,
  type BulkChoice,
  type BulkSelection,
} from "./useBulkSelection";
import { getT } from "../i18n";
import { bulkCatalog } from "../i18n/catalogs/bulk";
const t = getT(bulkCatalog);

export function BulkCheckbox({
  selection,
  choice,
}: {
  selection: BulkSelection;
  choice: BulkChoice;
}) {
  if (!selection.active) return null;
  return (
    <label className="bulk-checkbox">
      <input
        type="checkbox"
        aria-label={t("bulkLocation.select", { label: choice.label })}
        checked={selection.checked(choice)}
        disabled={
          !choice.eligible ||
          (!selection.checked(choice) &&
            selection.selected.length >= BULK_LIMIT)
        }
        onChange={() => {
          selection.toggle(choice);
        }}
      />
      <span className="sr-only">
        {choice.eligible
          ? t("bulkLocation.currentRecord")
          : t("bulkLocation.historicalRecordCannotBeMoved")}
      </span>
    </label>
  );
}

export function BulkSelect({
  selection,
  visible,
  onStart,
}: {
  selection: BulkSelection;
  visible: BulkChoice[];
  onStart?: () => void;
}) {
  const canWrite = useCanWrite();
  const lookOnly = useLookOnly();
  const canQueueMaterial = useMaterialActionSaver() !== null;
  const canMoveOffline =
    lookOnly &&
    canQueueMaterial &&
    visible.some((row) => row.eligible && row.locationId !== undefined);
  if (selection.active || (!canWrite && !canMoveOffline)) return null;
  return (
    <button
      type="button"
      id={selection.entryId}
      className="button--secondary"
      disabled={!visible.some((row) => row.eligible)}
      onClick={() => {
        onStart?.();
        selection.start();
      }}
    >
      {t("bulkLocation.selectRecords")}
    </button>
  );
}

export function BulkToolbar({
  selection,
  visible,
  onSuccess,
}: {
  selection: BulkSelection;
  visible: BulkChoice[];
  onSuccess: (result: BulkResult) => void;
}) {
  const [message, setMessage] = useState("");
  const [careOpen, setCareOpen] = useState(false);
  const [careResult, setCareResult] = useState<CareResult | null>(null);
  const phone = usePhoneWidth();
  const toolbar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selection.active) return;
    const frame = requestAnimationFrame(() =>
      toolbar.current
        ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus(),
    );
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [selection.active]);
  const eligibleCount = visible.filter((row) => row.eligible).length;
  const careRecords: BulkCareRecordReference[] = selection.selected.filter(
    (row): row is BulkChoice & { kind: "plant" | "plant_group" } =>
      row.kind === "plant" || row.kind === "plant_group",
  );
  const canLogCare =
    selection.selected.length > 0 &&
    careRecords.length === selection.selected.length;
  if (!selection.active && !message && !careResult) return null;
  return (
    <div className="bulk-actions">
      {!selection.active && message && <p role="status">{message}</p>}
      {!selection.active && careResult && (
        <BulkCareSuccessNotice
          result={careResult}
          onDismiss={() => {
            setCareResult(null);
          }}
        />
      )}
      {selection.active && (
        <div
          className="bulk-toolbar"
          ref={toolbar}
          role="group"
          aria-label={t("bulkLocation.selectedRecords")}
        >
          <strong role="status">
            {t("bulkLocation.selected", {
              length: String(selection.selected.length),
            })}
          </strong>
          <div className="bulk-toolbar-secondary">
            <button
              type="button"
              className="bulk-secondary"
              disabled={!eligibleCount || eligibleCount > BULK_LIMIT}
              onClick={selection.selectVisible}
            >
              {t("bulkLocation.selectVisible")}
            </button>
            <button
              type="button"
              className="bulk-secondary"
              disabled={!selection.selected.length}
              onClick={selection.clear}
            >
              {t("bulkLocation.clear")}
            </button>
          </div>
          <div className="bulk-toolbar-actions">
            <OverflowMenu
              label={t("bulkLocation.actions")}
              ariaLabel={t("bulkLocation.bulkActions")}
              disabled={!selection.selected.length}
            >
              <button
                type="button"
                className="button--quiet"
                onClick={() => {
                  setMessage("");
                  setCareResult(null);
                  selection.openDialog();
                }}
              >
                {t("bulkLocation.moveToLocation")}
              </button>
              {canLogCare && (
                <button
                  type="button"
                  className="button--quiet"
                  onClick={() => {
                    setMessage("");
                    setCareResult(null);
                    setCareOpen(true);
                  }}
                >
                  {t("bulkLocation.logCare")}
                </button>
              )}
            </OverflowMenu>
            <button
              type="button"
              className="bulk-secondary"
              onClick={() => {
                setMessage("");
                setCareResult(null);
                selection.cancel();
                window.setTimeout(selection.focusEntry, 0);
              }}
            >
              {t("bulkLocation.exitSelection")}
            </button>
          </div>
          <small>
            {t("bulkLocation.currentVisibleRecordsOnlyMaximum", {
              BULK_LIMIT: String(BULK_LIMIT),
            })}
            {eligibleCount > BULK_LIMIT
              ? t("bulkLocation.narrowTheFiltersOrSelect")
              : ""}
          </small>
        </div>
      )}
      {selection.active && phone && canLogCare && (
        <div
          className="bulk-phone-bar"
          data-phone-action-bar="true"
          role="region"
          aria-label={t("bulkLocation.phoneSelectionBar")}
        >
          <div className="bulk-phone-bar__actions">
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setMessage("");
                setCareResult(null);
                selection.openDialog();
              }}
            >
              {t("bulkLocation.moveShort")}
            </button>
            <button
              className="button--primary"
              type="button"
              onClick={() => {
                setMessage("");
                setCareResult(null);
                setCareOpen(true);
              }}
            >
              {t("bulkLocation.logEventCount", {
                count: String(careRecords.length),
              })}
            </button>
          </div>
        </div>
      )}
      {selection.dialog && (
        <MoveDialog
          targets={selection.selected.map(
            ({ kind, id, label, locationId, locationLabel }) => ({
              kind,
              id,
              label,
              locationId,
              locationLabel,
            }),
          )}
          onCancel={selection.closeDialog}
          onDone={(result) => {
            if (!result) {
              selection.closeDialog();
              return;
            }
            selection.cancel();
            setMessage(
              `${String(result.moved_count)} moved${result.unchanged_count ? ` · ${String(result.unchanged_count)} already there` : ""}.`,
            );
            onSuccess(result);
            window.setTimeout(selection.focusEntry, 0);
          }}
        />
      )}
      {careOpen && canLogCare && (
        <BulkCareDialog
          targets={{
            mode: "records",
            records: careRecords.map(({ kind, id }) => ({ kind, id })),
          }}
          onClose={() => {
            setCareOpen(false);
          }}
          onSuccess={(result) => {
            setCareOpen(false);
            selection.cancel();
            setCareResult(result);
            window.setTimeout(selection.focusEntry, 0);
          }}
        />
      )}
    </div>
  );
}
