import { useEffect, useRef, useState } from "react";

import { useAuth } from "../auth/context";
import "../components/collection-page.css";
import "../components/collection-visual.css";
import { EditWorkspace } from "../components/EditWorkspace";
import { FormLayout } from "../components/form/FormLayout";
import { collectErrors, type FormError } from "../components/form/formErrors";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import { useFieldOutbox } from "../field-capture/outbox/context";
import type { ActionOutboxEntry } from "../field-capture/outbox/types";
import { getT } from "../i18n";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import {
  listLocations,
  locationsForScope,
  type LocationResponse,
} from "../locations/api";
import { listSeedLots, type SeedLotResponse } from "../seed-lots/api";
import { hasDateDraft } from "../seed-lots/dateControls";
import type { SowingCreate } from "../sowings/api";
import {
  SowingFormSections,
  SowingOutcomeFields,
  SowingSeedLotField,
} from "../sowings/SowingFormFields";
import {
  formFrom,
  payloadFrom,
  sowingFormErrors,
  sowingLabels,
  type SowingFormState,
} from "../sowings/sowingForm";

const t = getT(offlineActionsCatalog);

interface Lists {
  seedLots: SeedLotResponse[];
  locations: LocationResponse[];
}

/**
 * What was written, without a seed lot or a place that can no longer be used: each has to be
 * chosen again, and its field says why.
 */
function startFrom(
  entry: ActionOutboxEntry,
  sowing: SowingCreate,
  { seedLots, locations }: Lists,
): { form: SowingFormState; errors: FormError[] } {
  const form = formFrom(sowing);
  const errors: FormError[] = [];
  const { lastError } = entry;
  const code = lastError?.code;
  const said = (refused: boolean, otherwise: string) =>
    refused && lastError ? lastError.message : otherwise;
  const lotRefused = code === "seed_lot_gone" || code === "seed_lot_reversed";
  const placeRefused =
    code === "location_gone" || code === "location_scope_not_supported";
  if (
    lotRefused ||
    !seedLots.some(
      ({ id, lifecycle }) => id === form.seedLotId && lifecycle !== "reversed",
    )
  ) {
    form.seedLotId = "";
    errors.push({
      field: "seed_lot_id",
      message: said(lotRefused, t("queue.seedLotGone")),
    });
  }
  if (
    form.locationId &&
    (placeRefused ||
      !locationsForScope(locations, "sowings").some(
        ({ id }) => id === form.locationId,
      ))
  ) {
    form.locationId = "";
    errors.push({
      field: "location_id",
      message: said(placeRefused, t("queue.locationGone")),
    });
  }
  return { form, errors };
}

function SowingEntryForm({
  entry,
  sowing,
  lists,
  onClose,
}: {
  entry: ActionOutboxEntry;
  sowing: SowingCreate;
  lists: Lists;
  onClose: () => void;
}) {
  const { replaceAction } = useFieldOutbox();
  const [start] = useState(() => startFrom(entry, sowing, lists));
  const [form, setForm] = useState(start.form);
  const [errors, setErrors] = useState(start.errors);
  const [saving, setSaving] = useState(false);
  const element = useRef<HTMLFormElement>(null);
  const { dismiss, discardDialog } = useFormDismissal({
    busy: saving,
    onClose,
    isDirty: () =>
      JSON.stringify(form) !== JSON.stringify(start.form) ||
      hasDateDraft(element.current),
  });

  function updateForm<K extends keyof SowingFormState>(
    key: K,
    value: SowingFormState[K],
  ) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function save(target: HTMLFormElement) {
    if (saving) return;
    const found = collectErrors(target, sowingFormErrors(form));
    setErrors(found);
    if (found.length > 0) return;
    setSaving(true);
    try {
      const outcome = await replaceAction(
        entry.id,
        { type: "sowing_create", sowing: payloadFrom(form) },
        sowingLabels(form, lists.seedLots, lists.locations),
      );
      if (outcome === "done") {
        onClose();
        return;
      }
      // What was typed stays here to be copied.
      setErrors([
        {
          field: null,
          message: t(
            outcome === "sent"
              ? "card.editSowingSent"
              : outcome === "gone"
                ? "card.gone"
                : "card.unknown",
          ),
        },
      ]);
    } catch {
      setErrors([{ field: null, message: t("queue.saveFailed") }]);
    }
    setSaving(false);
  }

  return (
    <>
      <EditWorkspace title={t("card.editSowingTitle")} onClose={dismiss}>
        <FormLayout
          formRef={element}
          className="seed-form sowing-form collection-form"
          errors={errors}
          pending={saving}
          onSubmit={(event) => {
            event.preventDefault();
            void save(event.currentTarget);
          }}
          header={<h2>{t("card.editSowingTitle")}</h2>}
          submit={
            <button type="submit" disabled={saving}>
              {t("card.save")}
            </button>
          }
          cancel={
            <button
              type="button"
              className="button--secondary"
              disabled={saving}
              onClick={dismiss}
            >
              {t("card.cancel")}
            </button>
          }
        >
          <SowingFormSections
            form={form}
            updateForm={(key, value) => {
              setForm((current) => ({ ...current, [key]: value }));
            }}
            locations={lists.locations}
            pending={saving}
            source={
              <>
                <SowingSeedLotField
                  seedLots={lists.seedLots}
                  value={form.seedLotId}
                  disabled={saving}
                  onChange={(id) => {
                    updateForm("seedLotId", id);
                  }}
                />
                <p className="field-help field--full">
                  {t("sowing.lotQuantityUnchanged")}
                </p>
              </>
            }
            outcome={
              <SowingOutcomeFields
                form={form}
                updateForm={updateForm}
                pending={saving}
              />
            }
          />
        </FormLayout>
      </EditWorkspace>
      {discardDialog}
    </>
  );
}

/** Corrects a sowing that waits to be sent; saving puts a new action in its place. */
export function EditSowingDialog({
  entry,
  sowing,
  onClose,
}: {
  entry: ActionOutboxEntry;
  sowing: SowingCreate;
  onClose: () => void;
}) {
  const auth = useAuth();
  // "Waiting to send" opens without the server too: the lists then come from this device.
  const reading =
    auth.state.status === "offline"
      ? (auth.offlineReading ?? auth.capability)
      : auth.capability;
  const [lists, setLists] = useState<Lists | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    Promise.all([
      listSeedLots(reading, abort.signal),
      listLocations(reading, abort.signal),
    ])
      .then(([seedLots, locations]) => {
        if (!abort.signal.aborted) setLists({ seedLots, locations });
      })
      .catch(() => {
        // A form that is already open keeps its lists.
        if (!abort.signal.aborted)
          setLists((current) =>
            current === null || current === "failed" ? "failed" : current,
          );
      });
    return () => {
      abort.abort();
    };
  }, [reading, attempt]);

  return (
    <div className="sowings-workspace">
      {lists === null || lists === "failed" ? (
        <EditWorkspace title={t("card.editSowingTitle")} onClose={onClose}>
          <div className="collection-form">
            <h2>{t("card.editSowingTitle")}</h2>
            {lists === null ? (
              <p role="status">{t("card.editSowingLoading")}</p>
            ) : (
              <p role="alert">{t("card.editSowingNoLists")}</p>
            )}
            <div className="actions">
              <button
                type="button"
                className="button--secondary"
                onClick={onClose}
              >
                {t("card.cancel")}
              </button>
              {lists === "failed" && (
                <button
                  type="button"
                  onClick={() => {
                    setLists(null);
                    setAttempt((value) => value + 1);
                  }}
                >
                  {t("card.tryAgain")}
                </button>
              )}
            </div>
          </div>
        </EditWorkspace>
      ) : (
        <SowingEntryForm
          entry={entry}
          sowing={sowing}
          lists={lists}
          onClose={onClose}
        />
      )}
    </div>
  );
}
