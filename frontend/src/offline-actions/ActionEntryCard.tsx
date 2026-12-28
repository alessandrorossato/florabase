import { useEffect, useId, useRef, useState } from "react";

import { useAuth } from "../auth/context";
import { useAnnounce } from "../components/announcer/context";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useLookOnly } from "../components/lookOnly";
import { TaskDialog } from "../components/TaskDialog";
import { OccurrenceDateChoice } from "../events/OccurrenceDateChoice";
import { useFieldOutbox } from "../field-capture/outbox/context";
import type { ActionOutboxEntry } from "../field-capture/outbox/types";
import { getT } from "../i18n";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import { listLocations, type LocationResponse } from "../locations/api";
import { MOVE_SCOPES } from "../move/api";
import { hasDateDraft, invalidDateControls } from "../seed-lots/dateControls";
import type { PartialDate } from "../seed-lots/api";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import type { MoveAction, MoveActionRecord, OfflineAction } from "./api";
import { mayTryAgain } from "./answers";
import { asJournalEntry, describeAction, entryOf } from "./describe";
import { EditGerminationDialog } from "./EditGerminationDialog";
import { EditSowingDialog } from "./EditSowingDialog";
import { addedTo, countToDecide } from "./germination";
import {
  GerminationChoiceButtons,
  GerminationNumbers,
} from "./GerminationChoice";
import { blockingEarlierMoves } from "./moveOrder";

const t = getT(offlineActionsCatalog);

const KINDS: Record<OfflineAction["type"], string> = {
  journal_entry: t("card.journalEntry"),
  care: t("card.care"),
  schedule_complete: t("card.completion"),
  move: t("card.move"),
  sowing_create: t("card.sowingCreate"),
  germination_add: t("card.germinationAdd"),
};
const SKIPPED = {
  missing: t("card.skippedMissing"),
  inactive: t("card.skippedInactive"),
};

function isoDay(date: PartialDate): string {
  return [
    String(date.year).padStart(4, "0"),
    String(date.month).padStart(2, "0"),
    String(date.day).padStart(2, "0"),
  ].join("-");
}

/** The same action with another date and other notes; null when an activity needs a whole day. */
function withEntry(
  action: OfflineAction,
  occurredOn: PartialDate | null,
  notes: string | null,
): OfflineAction | null {
  if (action.type === "care")
    return { ...action, occurred_on: occurredOn, notes };
  if (action.type === "journal_entry")
    return {
      ...action,
      event: { ...action.event, occurred_on: occurredOn, notes },
    };
  if (
    action.type !== "schedule_complete" ||
    !action.event ||
    occurredOn?.precision !== "day"
  )
    return null;
  return {
    ...action,
    event: { ...action.event, occurred_on: isoDay(occurredOn), notes },
  };
}

function EditDialog({
  entry,
  onClose,
}: {
  entry: ActionOutboxEntry;
  onClose: () => void;
}) {
  const { replaceAction } = useFieldOutbox();
  const { action } = entry.payload;
  const written = entryOf(action);
  const [occurredOn, setOccurredOn] = useState(written?.occurredOn ?? null);
  const [notes, setNotes] = useState(written?.notes ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const dateId = useId();

  async function save() {
    if (saving) return;
    const invalid = form.current ? invalidDateControls(form.current) : [];
    const next = withEntry(action, occurredOn, notes.trim() || null);
    if (invalid.length > 0 || hasDateDraft(form.current) || !next) {
      invalid[0]?.focus();
      setError(t("card.dateNeeded"));
      return;
    }
    setSaving(true);
    try {
      const outcome = await replaceAction(entry.id, next);
      if (outcome === "done") {
        onClose();
        return;
      }
      // What was typed stays here to be copied.
      setError(
        t(
          outcome === "sent"
            ? "card.editSent"
            : outcome === "gone"
              ? "card.gone"
              : "card.unknown",
        ),
      );
      setSaving(false);
    } catch {
      setError(t("queue.saveFailed"));
      setSaving(false);
    }
  }

  return (
    <TaskDialog title={t("card.editTitle")} onClose={onClose}>
      <h2>{t("card.editTitle")}</h2>
      <form
        ref={form}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <OccurrenceDateChoice
          id={dateId}
          value={occurredOn}
          disabled={saving}
          initialChoice={occurredOn ? "today" : "unknown"}
          onChange={setOccurredOn}
        />
        <label className="field">
          {t("card.notes")}
          <textarea
            maxLength={20_000}
            value={notes}
            disabled={saving}
            onChange={(event) => {
              setNotes(event.currentTarget.value);
            }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button
            type="button"
            className="button--secondary"
            disabled={saving}
            onClick={onClose}
          >
            {t("card.cancel")}
          </button>
          <button type="submit" disabled={saving}>
            {t("card.save")}
          </button>
        </div>
      </form>
    </TaskDialog>
  );
}

function ChooseLocationDialog({
  entry,
  action,
  onClose,
}: {
  entry: ActionOutboxEntry;
  action: MoveAction;
  onClose: () => void;
}) {
  const { capability } = useAuth();
  const { replaceAction } = useFieldOutbox();
  const [locations, setLocations] = useState<LocationResponse[] | null>(null);
  const [targetId, setTargetId] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    void listLocations(capability, abort.signal)
      .then((rows) => {
        if (!abort.signal.aborted) setLocations(rows);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError(t("queue.noConnection"));
      });
    return () => {
      abort.abort();
    };
  }, [capability]);

  const choices =
    locations
      ?.filter(
        (row) =>
          !row.retired_at &&
          action.targets.every((ref) =>
            row.usage_scopes.includes(MOVE_SCOPES[ref.kind]),
          ),
      )
      .map((row) => ({ id: row.id, label: row.display_path })) ?? [];

  async function save() {
    if (saving || !targetId) return;
    const chosen = choices.find((row) => row.id === targetId);
    setSaving(true);
    setError("");
    try {
      const outcome = await replaceAction(
        entry.id,
        { ...action, to_location_id: targetId },
        { label: entry.label, destinationLabel: chosen?.label },
      );
      if (outcome === "done") {
        onClose();
        return;
      }
      setError(
        t(
          outcome === "sent"
            ? "card.sentBefore"
            : outcome === "gone"
              ? "card.gone"
              : "card.unknown",
        ),
      );
      setSaving(false);
    } catch {
      setError(t("queue.saveFailed"));
      setSaving(false);
    }
  }

  return (
    <TaskDialog title={t("card.chooseLocationTitle")} onClose={onClose}>
      <h2>{t("card.chooseLocationTitle")}</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <ReferencePicker
          fieldName="target_location_id"
          label={t("card.chooseAnotherPlace")}
          value={targetId}
          choices={choices}
          disabled={saving || !locations}
          required
          onChange={setTargetId}
        />
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button
            type="button"
            className="button--secondary"
            disabled={saving}
            onClick={onClose}
          >
            {t("card.cancel")}
          </button>
          <button type="submit" disabled={saving || !targetId}>
            {t("card.chooseLocationSave")}
          </button>
        </div>
      </form>
    </TaskDialog>
  );
}

function describeMoveRecord(record: MoveActionRecord): string | null {
  if (record.status === "location_changed") {
    return record.current_location
      ? t("card.moveChanged", {
          label: record.label,
          place: record.current_location,
        })
      : t("card.moveChangedUnplaced", { label: record.label });
  }
  if (record.status === "missing" || record.status === "inactive") {
    return t("card.moveNotMoved", {
      label: record.label,
      reason: SKIPPED[record.status],
    });
  }
  if (record.status === "already_there") {
    return t("card.moveAlreadyThere", { label: record.label });
  }
  return null;
}

/** One action on existing records in "Waiting to send" (OFFLINE-ACTIONS-001). */
export function ActionEntryCard({
  entry,
  status,
  canSend,
}: {
  entry: ActionOutboxEntry;
  status: string;
  canSend: boolean;
}) {
  const outbox = useFieldOutbox();
  const announce = useAnnounce();
  const lookOnly = useLookOnly();
  const [dialog, setDialog] = useState<
    "edit" | "discard" | "choose-location" | null
  >(null);
  const [mayBeSent, setMayBeSent] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const { action } = entry.payload;
  const written = entryOf(action);
  const refused = entry.status === "needs_attention";
  const code = entry.lastError?.code;
  const journalEntry = refused ? asJournalEntry(action) : null;
  const skipped = entry.result?.skipped ?? [];
  const moveRows: readonly MoveActionRecord[] =
    entry.result?.move_records ?? entry.lastError?.records ?? [];
  const unmovedMoveRows = moveRows.filter((row) => row.status !== "moved");
  const changedMoveRows = moveRows.filter(
    (row) => row.status === "location_changed",
  );
  const canMoveAnyway =
    refused &&
    action.type === "move" &&
    changedMoveRows.length > 0 &&
    (code === "move_conflict" || code === "move_partly_applied");
  const canChooseLocation =
    refused &&
    action.type === "move" &&
    (code === "target_location_gone" ||
      code === "location_scope_not_supported");
  const blockedByEarlierMove =
    action.type === "move" &&
    blockingEarlierMoves(outbox.entries, action.targets, entry.id).length > 0;
  // The count of that day on the server, when the person has to choose; null when it is gone.
  const existingCount =
    refused && action.type === "germination_add"
      ? countToDecide(entry.lastError)
      : undefined;
  const canEdit =
    action.type === "sowing_create" ||
    (action.type === "germination_add" && code !== "sowing_gone") ||
    (written && (!refused || entry.lastError?.kind === "validation"));
  const details = describeAction(entry);
  const noteText =
    written?.notes ??
    (action.type === "move"
      ? action.reason
      : action.type === "sowing_create"
        ? action.sowing.notes
        : null);

  /** Nothing is changed before it is known whether the server already has it. */
  async function open(next: "edit" | "discard") {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const state = await outbox.settleAction(entry.id);
      if (state === "sent") announce(t("card.sentBefore"));
      else if (state === "gone") announce(t("card.gone"));
      else if (state === "unknown" && next === "edit")
        setMessage(t("card.unknown"));
      else {
        setMayBeSent(state === "unknown");
        setDialog(next);
      }
    } finally {
      setBusy(false);
    }
  }

  async function replace(next: OfflineAction) {
    if (busy) return;
    setBusy(true);
    try {
      const outcome = await outbox.replaceAction(entry.id, next);
      if (outcome === "sent") announce(t("card.sentBefore"));
      else if (outcome === "gone") announce(t("card.gone"));
      else if (outcome === "unknown") setMessage(t("card.unknown"));
    } catch {
      setMessage(t("queue.saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function discard() {
    if (busy) return;
    setBusy(true);
    try {
      const outcome = await outbox.discardAction(entry.id, mayBeSent);
      if (outcome === "sent") announce(t("card.sentBefore"));
      // Sent for the first time while the question was open: ask again with what is known now.
      else if (outcome === "unknown") setMessage(t("card.discardChanged"));
      setDialog(null);
    } catch {
      setMessage(t("card.discardFailed"));
      setDialog(null);
    } finally {
      setBusy(false);
    }
  }

  async function moveAnyway() {
    if (busy || action.type !== "move" || changedMoveRows.length === 0) return;
    setBusy(true);
    setMessage("");
    const nextAction: MoveAction = {
      ...action,
      targets: changedMoveRows.map((row) => ({
        kind: row.kind,
        id: row.id,
        seen_location_id: row.current_location_id ?? null,
      })),
    };
    const nextLabel =
      changedMoveRows.length === 1 ? changedMoveRows[0].label : entry.label;
    try {
      const outcome =
        code === "move_partly_applied"
          ? await outbox.resolvePartialAction(entry.id, {
              action: nextAction,
              label: nextLabel,
              destinationLabel: entry.destinationLabel,
            })
          : await outbox.replaceAction(entry.id, nextAction, {
              label: nextLabel,
              destinationLabel: entry.destinationLabel,
            });
      if (outcome === "sent") announce(t("card.sentBefore"));
      else if (outcome === "gone") announce(t("card.gone"));
      else if (outcome === "unknown") setMessage(t("card.unknown"));
    } catch {
      setMessage(t("queue.saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  /** Closes the question without sending anything. */
  async function leaveIt() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const outcome =
        code === "move_partly_applied"
          ? await outbox.resolvePartialAction(entry.id)
          : await outbox.discardAction(entry.id, false);
      if (outcome === "sent") announce(t("card.sentBefore"));
      else if (outcome === "gone") announce(t("card.gone"));
      else if (outcome === "unknown") setMessage(t("card.unknown"));
    } catch {
      setMessage(t("card.discardFailed"));
    } finally {
      setBusy(false);
    }
  }

  function copy(notes: string) {
    void navigator.clipboard.writeText(notes).then(
      () => {
        announce(t("card.copied"));
      },
      () => {
        setMessage(t("card.copyFailed"));
      },
    );
  }

  return (
    <li className="field-capture-draft-card">
      <div className="field-capture-draft-card__meta">
        <div className="field-capture-outbox-pills">
          <span className="field-capture-badge field-capture-badge--muted">
            {KINDS[action.type]}
          </span>
          <span
            className={`field-capture-badge field-capture-badge--${entry.status}`}
          >
            {status}
          </span>
        </div>
        <strong className="field-capture-draft-card__date">
          {entry.label}
        </strong>
        {details && <span className="field-help">{details}</span>}
        {noteText && (
          <p className="field-capture-draft-card__notes">{noteText}</p>
        )}
        {skipped.map((record) => (
          <p key={record.id} className="field-help">
            {t("card.skipped", {
              label: record.label,
              reason: SKIPPED[record.reason],
            })}
          </p>
        ))}
        {unmovedMoveRows.map((record) => {
          const line = describeMoveRecord(record);
          return line ? (
            <p key={`${record.kind}:${record.id}`} className="field-help">
              {line}
            </p>
          ) : null;
        })}
      </div>
      {entry.lastError && entry.status !== "sent" && (
        <div
          className={`field-capture-notice field-capture-notice--${refused ? "error" : "warning"}`}
          role={refused ? "alert" : "status"}
        >
          <p>{entry.lastError.message}</p>
          {action.type === "germination_add" && existingCount !== undefined && (
            <GerminationNumbers action={action} existingCount={existingCount} />
          )}
        </div>
      )}
      {message && <p role="alert">{message}</p>}
      {entry.status === "sent" && entry.result?.sowing_id && !lookOnly && (
        <div className="field-capture-draft-card__actions">
          <a
            className="button-link button--secondary"
            href={`#/sowings/${entry.result.sowing_id}`}
          >
            {t("card.openSowing")}
          </a>
        </div>
      )}
      {entry.status !== "sent" && (
        <div className="field-capture-draft-card__actions">
          {(!refused || mayTryAgain(entry.lastError)) && (
            <button
              type="button"
              className="button button--secondary"
              disabled={!canSend || blockedByEarlierMove}
              onClick={() => {
                void outbox.retryEntry(entry.id);
              }}
            >
              {t("card.tryAgain")}
            </button>
          )}
          {canMoveAnyway && (
            <>
              <button
                type="button"
                className="button button--primary"
                disabled={busy}
                onClick={() => {
                  void moveAnyway();
                }}
              >
                {t("card.moveAnyway")}
              </button>
              <button
                type="button"
                className="button button--secondary"
                disabled={busy}
                onClick={() => {
                  void leaveIt();
                }}
              >
                {t("card.leaveIt")}
              </button>
            </>
          )}
          {action.type === "germination_add" && existingCount !== undefined && (
            <GerminationChoiceButtons
              existingCount={existingCount}
              busy={busy}
              onAdd={() => {
                void replace(addedTo(action, existingCount));
              }}
              onKeep={() => {
                void leaveIt();
              }}
            />
          )}
          {canChooseLocation && (
            <button
              type="button"
              className="button button--primary"
              disabled={busy}
              onClick={() => {
                setDialog("choose-location");
              }}
            >
              {t("card.chooseAnotherPlace")}
            </button>
          )}
          {journalEntry && (
            <button
              type="button"
              className="button button--primary"
              disabled={busy}
              onClick={() => {
                void replace(journalEntry);
              }}
            >
              {t("card.addToJournal")}
            </button>
          )}
          {refused &&
            action.type === "schedule_complete" &&
            (code === "schedule_target_inactive" ||
              code === "schedule_event_incompatible") && (
              <button
                type="button"
                className="button button--secondary"
                disabled={busy}
                onClick={() => {
                  void replace({ ...action, event: null });
                }}
              >
                {t("card.completeOnly")}
              </button>
            )}
          {canEdit && (
            <button
              type="button"
              className="button button--secondary"
              disabled={busy || entry.status === "sending"}
              onClick={() => {
                void open("edit");
              }}
            >
              {t("card.edit")}
            </button>
          )}
          {refused && written?.notes && (
            <button
              type="button"
              className="button button--secondary"
              onClick={() => {
                copy(written.notes ?? "");
              }}
            >
              {t("card.copyNotes")}
            </button>
          )}
          {code !== "move_partly_applied" && existingCount === undefined && (
            <button
              type="button"
              className="button button--danger"
              disabled={busy || entry.status === "sending"}
              onClick={() => {
                void open("discard");
              }}
            >
              {t("card.discard")}
            </button>
          )}
        </div>
      )}
      {dialog === "edit" && action.type === "sowing_create" && (
        <EditSowingDialog
          entry={entry}
          sowing={action.sowing}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog === "edit" && action.type === "germination_add" && (
        <EditGerminationDialog
          entry={entry}
          action={action}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog === "edit" && written && (
        <EditDialog
          entry={entry}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog === "choose-location" && action.type === "move" && (
        <ChooseLocationDialog
          entry={entry}
          action={action}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
      {dialog === "discard" && (
        <ConfirmDialog
          title={t("card.discardTitle")}
          description={
            mayBeSent ? t("card.discardUnknown") : t("card.discardText")
          }
          confirmLabel={t("card.discard")}
          pendingLabel={t("card.discarding")}
          pending={busy}
          onConfirm={() => {
            void discard();
          }}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
    </li>
  );
}
