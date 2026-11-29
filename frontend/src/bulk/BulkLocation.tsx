import { useEffect, useRef, useState } from "react";
import { OverflowMenu } from "../components/ReferenceUI";
import { MoveDialog } from "../move/MoveDialog";
import type { BulkResult } from "./api";
import { BulkCareDialog, BulkCareSuccessNotice } from "./BulkCare";
import type { BulkCareApplyResponse, BulkCareRecordReference } from "./careApi";
import {
  BULK_LIMIT,
  type BulkChoice,
  type BulkSelection,
} from "./useBulkSelection";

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
        aria-label={`Select ${choice.label}`}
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
          ? "Current record"
          : "Historical record cannot be moved"}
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
  if (selection.active) return null;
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
      Select records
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
  const [careResult, setCareResult] = useState<BulkCareApplyResponse | null>(
    null,
  );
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
          aria-label="Selected records"
        >
          <strong role="status">{selection.selected.length} selected</strong>
          <div className="bulk-toolbar-secondary">
            <button
              type="button"
              className="bulk-secondary"
              disabled={!eligibleCount || eligibleCount > BULK_LIMIT}
              onClick={selection.selectVisible}
            >
              Select visible
            </button>
            <button
              type="button"
              className="bulk-secondary"
              disabled={!selection.selected.length}
              onClick={selection.clear}
            >
              Clear
            </button>
          </div>
          <div className="bulk-toolbar-actions">
            <OverflowMenu
              label="Actions ▾"
              ariaLabel="Bulk actions"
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
                Move to location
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
                  Log care…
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
              Exit selection
            </button>
          </div>
          <small>
            Current visible records only · Maximum {BULK_LIMIT}
            {eligibleCount > BULK_LIMIT
              ? " — narrow the filters or select individually"
              : ""}
          </small>
        </div>
      )}
      {selection.dialog && (
        <MoveDialog
          targets={selection.selected.map(({ kind, id }) => ({ kind, id }))}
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
