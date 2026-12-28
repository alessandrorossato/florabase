import { useRef, useState } from "react";

import { TaskDialog } from "../components/TaskDialog";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import { useFieldOutbox } from "../field-capture/outbox/context";
import type { ActionOutboxEntry } from "../field-capture/outbox/types";
import { getT } from "../i18n";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import { GerminationFields } from "../sowings/GerminationFields";
import type { GerminationAddAction } from "./api";
import { correctedCount, germinationInputError } from "./germination";

const t = getT(offlineActionsCatalog);

/** Corrects a count that waits to be sent; saving puts a new action in its place. */
export function EditGerminationDialog({
  entry,
  action,
  onClose,
}: {
  entry: ActionOutboxEntry;
  action: GerminationAddAction;
  onClose: () => void;
}) {
  const { replaceAction } = useFieldOutbox();
  const [date, setDate] = useState(action.observed_on);
  const [count, setCount] = useState(String(action.newly_germinated_count));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const { dismiss, discardDialog } = useFormDismissal({
    busy: saving,
    onClose,
    isDirty: () =>
      date !== action.observed_on ||
      count !== String(action.newly_germinated_count) ||
      // A half-typed date or number reads as an empty value.
      [...(form.current?.querySelectorAll("input") ?? [])].some(
        (input) => input.validity.badInput,
      ),
  });

  async function save() {
    if (saving) return;
    const wrong = germinationInputError(date, count);
    if (wrong) {
      setError(
        t(
          wrong === "too-large"
            ? "queue.countTooLarge"
            : "germination.incomplete",
        ),
      );
      return;
    }
    setSaving(true);
    setError("");
    try {
      const outcome = await replaceAction(
        entry.id,
        correctedCount(action, date, Number(count)),
      );
      if (outcome === "done") {
        onClose();
        return;
      }
      // What was typed stays here to be copied.
      setError(
        t(
          outcome === "sent"
            ? "germination.editSent"
            : outcome === "gone"
              ? "card.gone"
              : "card.unknown",
        ),
      );
    } catch {
      setError(t("queue.saveFailed"));
    }
    setSaving(false);
  }

  return (
    <>
      <TaskDialog title={t("germination.editTitle")} onClose={dismiss}>
        <h2>{t("germination.editTitle")}</h2>
        <p className="field-help">{entry.label}</p>
        <form
          ref={form}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <GerminationFields
            date={date}
            count={count}
            disabled={saving}
            onDate={setDate}
            onCount={setCount}
          />
          {error && <p role="alert">{error}</p>}
          <div className="actions">
            <button
              type="button"
              className="button--secondary"
              disabled={saving}
              onClick={dismiss}
            >
              {t("card.cancel")}
            </button>
            <button type="submit" disabled={saving}>
              {t("card.save")}
            </button>
          </div>
        </form>
      </TaskDialog>
      {discardDialog}
    </>
  );
}
