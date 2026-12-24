/**
 * New or edited acquisition. It opens with where the material came from, and the ITF2 type is
 * read from that answer; the terms of a botanic garden wait at the end.
 */
import { useEffect, useId, useRef, useState, type SyntheticEvent } from "react";
import {
  ApiError,
  activeCsrfToken,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { Field } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { TaskDialog } from "../components/TaskDialog";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import {
  acquisitionErrorSpec,
  createAcquisition,
  linkMaterial,
  previewAccession,
  updateAcquisition,
  type AcquisitionCreate,
  type AcquisitionDetail,
  type ProvenanceType,
} from "./api";
import { MaterialPicker, type PickedMaterial } from "./MaterialPicker";
import "./acquisitions.css";
import { getT } from "../i18n";
import { acquisitionsCatalog } from "../i18n/catalogs/acquisitions";
const t = getT(acquisitionsCatalog);

const answers: { type: ProvenanceType; label: string }[] = [
  { type: "W", label: t("acquisitionForm.wild") },
  { type: "Z", label: t("acquisitionForm.wildPropagated") },
  { type: "G", label: t("acquisitionForm.garden") },
  { type: "U", label: t("acquisitionForm.unknown") },
];

export function AcquisitionFormDialog({
  title,
  initial,
  onSaved,
  onCancel,
}: {
  title: string;
  initial?: AcquisitionDetail;
  onSaved: (saved: AcquisitionDetail) => void;
  onCancel: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [type, setType] = useState<ProvenanceType>(
    initial?.provenance_type ?? "U",
  );
  const [chosen, setChosen] = useState<PickedMaterial[]>([]);
  const [adding, setAdding] = useState(false);
  const [edited, setEdited] = useState(false);
  // Created here while a link still failed: saving again updates it, never adds a second one.
  const created = useRef<AcquisitionDetail | null>(null);
  // Collector data already saved stays visible and kept, whatever the answer is now.
  const wildFields =
    type === "W" ||
    Boolean(
      initial?.collector ??
      initial?.collector_number ??
      initial?.permit_reference,
    );

  useEffect(() => {
    if (initial) return;
    const abort = new AbortController();
    previewAccession(capability, abort.signal)
      .then((preview) => {
        setNext(preview.next_accession_number);
      })
      .catch(() => {
        // Hint only.
      });
    return () => {
      abort.abort();
    };
  }, [capability, initial]);

  async function save(body: AcquisitionCreate, token: string) {
    const known = initial ?? created.current;
    let saved = known
      ? await updateAcquisition(
          known.id,
          // A number allocated by the first save is kept when the field is still empty.
          created.current && !body.accession_number
            ? { ...body, accession_number: created.current.accession_number }
            : body,
          token,
          capability,
        )
      : await createAcquisition(body, token, capability);
    if (!initial) created.current = saved;
    for (const item of chosen) {
      try {
        saved = await linkMaterial(
          saved.id,
          item.kind,
          item.id,
          token,
          capability,
        );
      } catch (failure: unknown) {
        if (
          isExpectedAuthCancellation(failure) ||
          (failure instanceof ApiError && failure.status === 401)
        )
          throw failure;
        setErrors([
          {
            field: null,
            message: t("acquisitionForm.savedButNotLinked", {
              label: item.label,
            }),
          },
        ]);
        return;
      }
    }
    onSaved(saved);
  }

  function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    const token = activeCsrfToken(auth.state);
    if (!token || busy) return;
    const form = new FormData(event.currentTarget);
    const text = (name: string) => {
      const value = form.get(name);
      return typeof value === "string" && value.trim() ? value.trim() : null;
    };
    const year = text("year");
    const body: AcquisitionCreate = {
      accession_number: text("accession_number"),
      provenance_type: type,
      received_on: year ? { precision: "year", year: Number(year) } : null,
      collector: text("collector"),
      collector_number: text("collector_number"),
      permit_reference: text("permit_reference"),
      notes: text("notes"),
    };
    if (initial?.received_on && year === String(initial.received_on.year))
      body.received_on = initial.received_on;
    const found = collectErrors(
      event.currentTarget,
      year && !/^[0-9]{4}$/.test(year)
        ? [
            {
              field: "received_on.year",
              message: t("acquisitionsScreen.enterFourDigits"),
            },
          ]
        : [],
    );
    setErrors(found);
    if (found.length) return;
    setBusy(true);
    save(body, token)
      .catch((failure: unknown) => {
        if (isExpectedAuthCancellation(failure) || isDemoReadOnlyError(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setErrors(formErrorsFrom(failure, acquisitionErrorSpec));
      })
      .finally(() => {
        setBusy(false);
      });
  }

  const { dismiss, discardDialog } = useFormDismissal({
    busy,
    isDirty: () => edited || chosen.length > 0,
    onClose: () => {
      // Already saved: leaving shows it instead of hiding that it exists.
      if (created.current) onSaved(created.current);
      else onCancel();
    },
  });

  return (
    <>
      <TaskDialog title={title} dismissOnBackdrop onClose={dismiss}>
        <FormLayout
          className="acquisition-form"
          onChangeCapture={() => {
            setEdited(true);
          }}
          onSubmit={submit}
          errors={errors}
          pending={busy}
          header={
            <>
              <h2>{title}</h2>
              <p>{t("acquisitionForm.intro")}</p>
            </>
          }
          cancel={
            <button
              type="button"
              className="button--secondary"
              disabled={busy}
              onClick={dismiss}
            >
              {t("acquisitionsScreen.cancel")}
            </button>
          }
          submit={
            <button className="button--primary" type="submit" disabled={busy}>
              {busy
                ? t("acquisitionsScreen.saving")
                : t("acquisitionsScreen.save")}
            </button>
          }
        >
          <fieldset>
            <legend>{t("acquisitionForm.whereFrom")}</legend>
            {answers.map((answer) => (
              <label className="checkbox-label" key={answer.type}>
                <input
                  type="radio"
                  name={`${id}-type`}
                  value={answer.type}
                  checked={type === answer.type}
                  disabled={busy}
                  onChange={() => {
                    setType(answer.type);
                  }}
                />
                {answer.label}
              </label>
            ))}
          </fieldset>
          {/* Hidden, not removed: what was typed is back if the answer is wild again. A disabled
            group is left out of what is sent. */}
          <fieldset
            className="acquisition-form__wild"
            hidden={!wildFields}
            disabled={!wildFields}
          >
            <legend>{t("acquisitionForm.wildDetails")}</legend>
            <Field
              name="collector"
              id={`${id}-collector`}
              label={t("acquisitionsScreen.collector")}
            >
              {(control) => (
                <input
                  {...control}
                  name="collector"
                  maxLength={200}
                  defaultValue={initial?.collector ?? ""}
                  disabled={busy}
                />
              )}
            </Field>
            <Field
              name="collector_number"
              id={`${id}-collector-number`}
              label={t("acquisitionsScreen.collectorNumber")}
            >
              {(control) => (
                <input
                  {...control}
                  name="collector_number"
                  maxLength={64}
                  defaultValue={initial?.collector_number ?? ""}
                  disabled={busy}
                />
              )}
            </Field>
            <Field
              name="permit_reference"
              id={`${id}-permit`}
              label={t("acquisitionsScreen.permitReference")}
              help={t("provenanceQuestion.theCollectingOrExportPermit")}
            >
              {(control) => (
                <input
                  {...control}
                  name="permit_reference"
                  maxLength={255}
                  defaultValue={initial?.permit_reference ?? ""}
                  disabled={busy}
                />
              )}
            </Field>
          </fieldset>
          {!initial && (
            <fieldset>
              <legend>{t("acquisitionForm.whatArrived")}</legend>
              {chosen.length > 0 && (
                <ul className="acquisition-form__chosen">
                  {chosen.map((item) => (
                    <li key={`${item.kind}-${item.id}`}>
                      {item.label}
                      <button
                        type="button"
                        className="button--quiet"
                        disabled={busy}
                        aria-label={t("acquisitionForm.remove", {
                          label: item.label,
                        })}
                        onClick={() => {
                          setChosen((current) =>
                            current.filter((other) => other !== item),
                          );
                        }}
                      >
                        {t("acquisitionForm.removePlain")}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {adding ? (
                <MaterialPicker
                  // A fresh search after each choice.
                  key={chosen.length}
                  value={null}
                  onChange={(item) => {
                    if (!item) return;
                    setChosen((current) => [...current, item]);
                    setAdding(false);
                  }}
                  exclude={chosen}
                  disabled={busy}
                />
              ) : (
                <>
                  <button
                    type="button"
                    className="button--secondary"
                    disabled={busy}
                    onClick={() => {
                      setAdding(true);
                    }}
                  >
                    {t("acquisitionForm.addMaterial")}
                  </button>
                  {chosen.length === 0 && (
                    <p className="field-help">
                      {t("acquisitionForm.whatArrivedHelp")}
                    </p>
                  )}
                </>
              )}
            </fieldset>
          )}
          <Field
            name="received_on.year"
            id={`${id}-year`}
            label={t("acquisitionsScreen.yearReceived")}
          >
            {(control) => (
              <input
                {...control}
                name="year"
                inputMode="numeric"
                pattern="[0-9]{4}"
                defaultValue={initial?.received_on?.year ?? ""}
                disabled={busy}
              />
            )}
          </Field>
          <details
            className="acquisition-form__more"
            open={Boolean(initial?.accession_number ?? initial?.notes)}
          >
            <summary>{t("acquisitionForm.accessionAndNotes")}</summary>
            <Field
              name="accession_number"
              id={`${id}-number`}
              label={t("acquisitionsScreen.accessionNumber")}
              help={
                next
                  ? t("acquisitionForm.accessionHelpNext", { next })
                  : t("acquisitionForm.accessionHelp")
              }
            >
              {(control) => (
                <input
                  {...control}
                  name="accession_number"
                  maxLength={64}
                  defaultValue={initial?.accession_number ?? ""}
                  placeholder={
                    next
                      ? t("acquisitionsScreen.next", { next })
                      : t("acquisitionsScreen.notRecorded")
                  }
                  disabled={busy}
                />
              )}
            </Field>
            <Field
              name="notes"
              id={`${id}-notes`}
              label={t("acquisitionsScreen.notes")}
            >
              {(control) => (
                <textarea
                  {...control}
                  name="notes"
                  maxLength={20000}
                  defaultValue={initial?.notes ?? ""}
                  disabled={busy}
                />
              )}
            </Field>
          </details>
        </FormLayout>
      </TaskDialog>
      {discardDialog}
    </>
  );
}
