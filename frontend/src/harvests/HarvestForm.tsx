import {
  RecordIdentities,
  useIdentityNames,
} from "../components/recordPresentation";
import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type SyntheticEvent,
  type RefObject,
} from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { Field, FieldGroup } from "../components/form/Field";
import { FormLayout, FormSection } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { EditWorkspace } from "../components/EditWorkspace";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import { BotanicalName } from "../components/ReferenceUI";
import { listPlants, listPlantGroups } from "../plants/api";
import { useRecordName } from "../components/recordPresentation";
import { PartialDateField } from "../seed-lots/PartialDateField";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  saveHarvest,
  harvestErrorSpec,
  materials,
  type Harvest,
  type HarvestWrite,
  type HarvestItem,
} from "./api";
import { getT } from "../i18n";
import { harvestsCatalog } from "../i18n/catalogs/harvests";
const t = getT(harvestsCatalog);

type Line = HarvestItem & { key: number };
export interface HarvestFormGuardState {
  isDirty: () => boolean;
  isPending: () => boolean;
}

export function HarvestForm({
  harvest,
  sourceType = "plant",
  sourceId = "",
  onClose,
  onSaved,
  guardRef,
  returnFocusTo,
}: {
  guardRef?: RefObject<HarvestFormGuardState | null>;
  returnFocusTo?: RefObject<HTMLElement | null>;
  harvest?: Harvest;
  sourceType?: "plant" | "plant_group";
  sourceId?: string;
  onClose: () => void;
  onSaved: (harvest: Harvest) => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const recordIdentities = useContext(RecordIdentities);
  const identityNames = useIdentityNames();
  const name = useRecordName();
  const id = useId();
  const nextKey = useRef(harvest?.items.length ?? 1);
  const [type, setType] = useState(harvest?.source.type ?? sourceType);
  const [source, setSource] = useState(harvest?.source.id ?? sourceId);
  const [choices, setChoices] = useState<
    | {
        id: string;
        label: string;
        botanicalLabel: string;
        sourceName: string;
        botanicalId: string;
      }[]
    | null
  >(null);
  const [date, setDate] = useState(harvest?.occurred_on ?? null);
  const [label, setLabel] = useState(harvest?.label ?? "");
  const [notes, setNotes] = useState(harvest?.notes ?? "");
  const [lines, setLines] = useState<Line[]>(
    harvest?.items.map((item, key) => ({ ...item, key })) ?? [
      { key: 0, material_kind: "fruit", quantity: null },
    ],
  );
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);
  const [sourcesFailed, setSourcesFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void (
      type === "plant"
        ? listPlants(capability, controller.signal)
        : listPlantGroups(capability, controller.signal)
    )
      .then((records) => {
        if (controller.signal.aborted) return;
        setChoices(
          records.map((record) => ({
            id: record.id,
            botanicalLabel: record.botanical_identity.display_label,
            sourceName: name(
              record,
              type === "plant"
                ? t("harvestForm.plant")
                : t("harvestForm.plantGroup"),
            ),
            botanicalId: record.botanical_identity.id,
            label: `${name(record, type === "plant" ? t("harvestForm.plant") : t("harvestForm.plantGroup"))} · ${record.lifecycle}${record.label ? ` · ${record.botanical_identity.display_label}` : ""} · ${record.id.slice(-8)}`,
          })),
        );
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setSourcesFailed(true);
      });
    return () => {
      controller.abort();
    };
    // Source naming uses the shell's already-published identity context.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, attempt, authorized, capability, sessionExpired]);
  const snapshot = JSON.stringify({ type, source, date, label, notes, lines });
  const baseline = useRef(snapshot);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("harvestForm.discardUnsavedHarvestChanges"),
  });
  useEffect(() => {
    if (guardRef) {
      guardRef.current = {
        isDirty: () => snapshot !== baseline.current,
        isPending: () => pending,
      };
    }
  });
  function dismiss() {
    if (pending) return;
    if (guardRef && harvest) {
      onClose();
      return;
    }
    unsavedGuard.confirm(snapshot !== baseline.current, onClose);
  }
  const sourceChoice = choices?.find((choice) => choice.id === source);
  function update(key: number, part: Partial<Line>) {
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...part } : line)),
    );
  }
  function updateQuantity(
    key: number,
    part: Partial<NonNullable<HarvestItem["quantity"]>>,
  ) {
    setLines((current) =>
      current.map((line) =>
        line.key === key && line.quantity
          ? { ...line, quantity: { ...line.quantity, ...part } }
          : line,
      ),
    );
  }
  function focusLine(key: number) {
    requestAnimationFrame(() => {
      document.getElementById(`${id}-material-${String(key)}`)?.focus();
    });
  }
  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = collectErrors(
      event.currentTarget,
      source
        ? []
        : [
            {
              field: type === "plant" ? "plant_id" : "plant_group_id",
              message: t("harvestForm.chooseASourcePlantOr"),
            },
          ],
    );
    setErrors(found);
    if (found.length) return;
    setPending(true);
    const payload: HarvestWrite = {
      plant_id: type === "plant" ? source : null,
      plant_group_id: type === "plant_group" ? source : null,
      label: label.trim() || null,
      notes: notes.trim() || null,
      occurred_on: date,
      items: lines.map((item) => ({
        id: item.id,
        material_kind: item.material_kind,
        description: (item.description ?? "").trim() || null,
        quantity: item.quantity,
      })),
    };
    try {
      const token = activeCsrfToken(auth.state);
      onSaved(
        await saveHarvest(harvest?.id ?? null, payload, token, capability),
      );
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else setErrors(formErrorsFrom(failure, harvestErrorSpec));
    } finally {
      setPending(false);
    }
  }
  const isEdit = Boolean(harvest);
  const formNode = (
    <FormLayout
      className="collection-form harvest-form"
      errors={errors}
      pending={pending}
      onSubmit={(event) => void submit(event)}
      header={
        harvest && (
          <header className="harvest-edit-heading">
            <p className="eyebrow">{t("harvestForm.harvestCorrection")}</p>
            <h2>{t("harvestForm.editHarvest")}</h2>
            <p>{harvest.display_title}</p>
          </header>
        )
      }
      submit={
        <button type="submit" disabled={pending || !choices}>
          {pending
            ? t("harvestForm.saving")
            : harvest
              ? t("harvestForm.saveHarvest")
              : t("harvestForm.recordHarvestCapitalized")}
        </button>
      }
      cancel={
        <button
          type="button"
          className="button--secondary"
          disabled={pending}
          onClick={dismiss}
        >
          {t("harvestForm.cancel")}
        </button>
      }
    >
      <FormSection id="source" title={t("harvestForm.source")}>
        <div className="form-grid">
          <Field
            name="source_type"
            id={`${id}-source-type`}
            label={t("harvestForm.sourceType")}
          >
            {(control) => (
              <select
                {...control}
                value={type}
                disabled={pending}
                onChange={(event) => {
                  setChoices(null);
                  setSourcesFailed(false);
                  setErrors([]);
                  setType(event.currentTarget.value as typeof type);
                  setSource("");
                }}
              >
                <option value="plant">{t("harvestForm.plant")}</option>
                <option value="plant_group">
                  {t("harvestForm.plantGroup")}
                </option>
              </select>
            )}
          </Field>
          {choices ? (
            <ReferencePicker
              key={type}
              fieldName={type === "plant" ? "plant_id" : "plant_group_id"}
              label={t("harvestForm.harvestSource")}
              choices={choices.map((choice) => ({
                id: choice.id,
                label: choice.label,
                ...identityNames(choice.botanicalId, choice.label),
              }))}
              required
              value={source}
              disabled={pending}
              onChange={setSource}
            />
          ) : sourcesFailed ? (
            <div role="alert">
              {t("harvestForm.couldNotLoadHarvestSources")}{" "}
              <button
                type="button"
                className="button--secondary"
                onClick={() => {
                  setSourcesFailed(false);
                  setAttempt((value) => value + 1);
                }}
              >
                {t("harvestForm.retry")}
              </button>
            </div>
          ) : (
            <div role="status">{t("harvestForm.loadingSources")}</div>
          )}
        </div>
        {sourceChoice && (
          <p className="harvest-source-context">
            <span>{t("harvestForm.harvestFrom")}</span>{" "}
            <strong>{sourceChoice.sourceName}</strong>
            <BotanicalName
              label={sourceChoice.botanicalLabel}
              scientificName={
                recordIdentities.get(sourceChoice.botanicalId)?.scientific_name
              }
            />
          </p>
        )}
      </FormSection>
      <FormSection id="harvest" title={t("harvestForm.harvest")}>
        {" "}
        <Field
          name="label"
          id={`${id}-label`}
          label={t("harvestForm.label")}
          help={t("harvestForm.withoutALabelTheTitle")}
        >
          {(control) => (
            <input
              {...control}
              value={label}
              maxLength={255}
              disabled={pending}
              onChange={(event) => {
                setLabel(event.currentTarget.value);
              }}
            />
          )}
        </Field>
        <PartialDateField
          id={`${id}-date`}
          fieldName="occurred_on"
          label={t("harvestForm.occurrenceDate")}
          showHelp={false}
          hidePrecisionLabel
          value={date}
          disabled={pending}
          onChange={setDate}
        />
      </FormSection>
      <FormSection id="materials" title={t("harvestForm.materialsCollected")}>
        <FieldGroup
          name="items"
          label={t("harvestForm.harvestMaterials")}
          hideLabel
          className="harvest-lines"
        >
          {lines.map((line, index) => {
            const { quantity } = line;
            return (
              <FieldGroup
                key={line.key}
                name={`items.${String(index)}`}
                label={t("harvestForm.materialLine", {
                  value: String(index + 1),
                })}
                hideLabel
                className="harvest-line"
                data-quantity-recorded={Boolean(quantity)}
                disabled={pending}
              >
                <div className="form-grid">
                  <Field
                    name={`items.${String(index)}.material_kind`}
                    id={`${id}-material-${String(line.key)}`}
                    label={t("harvestForm.material")}
                    context={String(index + 1)}
                    required
                    className="harvest-line-material"
                  >
                    {(control) => (
                      <select
                        {...control}
                        value={line.material_kind}
                        onChange={(event) => {
                          update(line.key, {
                            material_kind: event.currentTarget
                              .value as Line["material_kind"],
                          });
                        }}
                      >
                        {materials.map((material) => (
                          <option key={material.id} value={material.id}>
                            {material.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                  <Field
                    name={`items.${String(index)}.quantity`}
                    id={`${id}-quantity-kind-${String(line.key)}`}
                    label={t("harvestForm.quantity")}
                    context={t("harvestForm.type", {
                      value: String(index + 1),
                    })}
                    className="harvest-line-quantity-kind"
                  >
                    {(control) => (
                      <select
                        {...control}
                        value={line.quantity?.kind ?? ""}
                        onChange={(event) => {
                          const kind = event.currentTarget.value;
                          update(line.key, {
                            quantity: kind
                              ? {
                                  kind: kind as "weight" | "item_count",
                                  value: "1",
                                  is_approximate: false,
                                  unit: kind === "weight" ? "g" : null,
                                }
                              : null,
                          });
                        }}
                      >
                        <option value="">{t("harvestForm.notRecorded")}</option>
                        <option value="item_count">
                          {t("harvestForm.itemCount")}
                        </option>
                        <option value="weight">
                          {t("harvestForm.weight")}
                        </option>
                      </select>
                    )}
                  </Field>
                  {quantity && (
                    <>
                      <Field
                        name={`items.${String(index)}.quantity.value`}
                        id={`${id}-quantity-${String(line.key)}`}
                        label={t("harvestForm.quantity")}
                        context={String(index + 1)}
                        required
                        hideLabel
                      >
                        {(control) => (
                          <input
                            {...control}
                            type="number"
                            inputMode="decimal"

                            min={quantity.kind === "item_count" ? "1" : "0"}
                            step={quantity.kind === "item_count" ? "1" : "any"}
                            value={quantity.value}
                            onChange={(event) => {
                              updateQuantity(line.key, {
                                value: event.currentTarget.value,
                              });
                            }}
                          />
                        )}
                      </Field>
                      {quantity.kind === "weight" && (
                        <Field
                          name={`items.${String(index)}.quantity.unit`}
                          id={`${id}-unit-${String(line.key)}`}
                          label={t("harvestForm.weightUnit")}
                          context={String(index + 1)}
                        >
                          {(control) => (
                            <select
                              {...control}
                              value={quantity.unit ?? "g"}
                              onChange={(event) => {
                                updateQuantity(line.key, {
                                  unit: event.currentTarget.value as
                                    "mg" | "g" | "kg",
                                });
                              }}
                            >
                              <option value="mg">mg</option>
                              <option value="g">g</option>
                              <option value="kg">kg</option>
                            </select>
                          )}
                        </Field>
                      )}
                      <Field
                        name={`items.${String(index)}.quantity.is_approximate`}
                        id={`${id}-approx-${String(line.key)}`}
                        label={t("harvestForm.quantityPrecision")}
                        context={String(index + 1)}
                        hideLabel
                      >
                        {(control) => (
                          <select
                            {...control}
                            value={
                              quantity.is_approximate ? "approximate" : "exact"
                            }
                            onChange={(event) => {
                              updateQuantity(line.key, {
                                is_approximate:
                                  event.currentTarget.value === "approximate",
                              });
                            }}
                          >
                            <option value="exact">
                              {t("harvestForm.exact")}
                            </option>
                            <option value="approximate">
                              {t("harvestForm.approximate")}
                            </option>
                          </select>
                        )}
                      </Field>
                    </>
                  )}
                  <Field
                    name={`items.${String(index)}.description`}
                    id={`${id}-description-${String(line.key)}`}
                    label={t("harvestForm.description")}
                    context={String(index + 1)}
                    className="harvest-line-description"
                  >
                    {(control) => (
                      <textarea
                        {...control}
                        rows={2}
                        maxLength={2000}
                        value={line.description ?? ""}
                        onChange={(event) => {
                          update(line.key, {
                            description: event.currentTarget.value,
                          });
                        }}
                      />
                    )}
                  </Field>
                </div>
                <button
                  className="button--secondary"
                  type="button"
                  disabled={lines.length === 1}
                  aria-label={t("harvestForm.removeMaterialLine", {
                    value: String(index + 1),
                  })}
                  onClick={() => {
                    setLines((current) =>
                      current.filter((item) => item.key !== line.key),
                    );
                    focusLine(lines[index + 1]?.key ?? lines[index - 1].key);
                  }}
                >
                  {t("harvestForm.removeLine")}
                </button>
              </FieldGroup>
            );
          })}
          <button
            type="button"
            className="button--secondary"
            disabled={pending || lines.length >= 100}
            onClick={() => {
              const key = nextKey.current++;
              setLines((current) => [
                ...current,
                { key, material_kind: "fruit", quantity: null },
              ]);
              focusLine(key);
            }}
          >
            {t("harvestForm.addMaterialLine")}
          </button>
        </FieldGroup>
      </FormSection>
      <FormSection id="notes" title={t("harvestForm.notes")}>
        {" "}
        <Field
          name="notes"
          id={`${id}-notes`}
          label={t("harvestForm.notes")}
          hideLabel
        >
          {(control) => (
            <textarea
              {...control}
              value={notes}
              maxLength={20000}
              disabled={pending}
              onChange={(event) => {
                setNotes(event.currentTarget.value);
              }}
            />
          )}
        </Field>
      </FormSection>
    </FormLayout>
  );
  if (!isEdit) {
    return (
      <>
        {formNode}
        {unsavedGuard.dialog}
      </>
    );
  }
  return (
    <>
      <EditWorkspace
        returnFocusTo={returnFocusTo}
        title={t("harvestForm.editHarvest")}
        onClose={dismiss}
      >
        {formNode}
      </EditWorkspace>
      {unsavedGuard.dialog}
    </>
  );
}
