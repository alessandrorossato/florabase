import { RecordIdentities } from "../components/recordPresentation";
import { FieldLabel } from "../components/FieldLabel";
import {
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
  type RefObject,
} from "react";
import { inventoryError } from "./inventoryApi";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { FormSections } from "../components/FormSections";
import { EditWorkspace } from "../components/EditWorkspace";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import { BotanicalName } from "../components/ReferenceUI";
import { listPlants, listPlantGroups } from "../plants/api";
import { useRecordName } from "../components/recordPresentation";
import { PartialDateField } from "../seed-lots/PartialDateField";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  saveHarvest,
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
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const formError = useMemo(
    () => (error ? { messages: [error] } : undefined),
    [error],
  );
  const formRef = useRef<HTMLFormElement>(null);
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
        else setError(t("harvestForm.couldNotLoadHarvestSources"));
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
    if (!source) {
      setError(t("harvestForm.chooseASourcePlantOr"));
      formRef.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
      return;
    }
    setPending(true);
    setError(null);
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
      else {
        const detail =
          failure instanceof ApiError
            ? (failure.body as { detail?: unknown } | undefined)?.detail
            : undefined;
        const problems = Array.isArray(detail)
          ? (detail as { loc?: (string | number)[]; msg?: string }[])
          : [];
        const problem = problems.find((p) => p.loc?.includes("items"));
        const index = problem?.loc?.find((part) => typeof part === "number");
        setError(
          typeof index === "number"
            ? t("harvestForm.materialLineProblem", {
                line: String(index + 1),
                problem:
                  problem?.msg ?? t("harvestForm.checkQuantityAndDescription"),
              })
            : failure instanceof ApiError && failure.status === 409
              ? inventoryError(failure)
              : t("harvestForm.couldNotSaveTheHarvest"),
        );
        if (typeof index === "number" && lines[index])
          focusLine(lines[index].key);
        else formRef.current?.querySelector<HTMLInputElement>("input")?.focus();
      }
    } finally {
      setPending(false);
    }
  }
  const panels = [
    {
      id: "source",
      label: t("harvestForm.source"),
      content: (
        <>
          <div className="form-grid">
            <div className="field">
              <label htmlFor={`${id}-source-type`}>
                {t("harvestForm.sourceType")}
              </label>
              <select
                id={`${id}-source-type`}
                value={type}
                disabled={pending}
                onChange={(event) => {
                  setChoices(null);
                  setError(null);
                  setType(event.currentTarget.value as typeof type);
                  setSource("");
                }}
              >
                <option value="plant">{t("harvestForm.plant")}</option>
                <option value="plant_group">
                  {t("harvestForm.plantGroup")}
                </option>
              </select>
            </div>
            {choices ? (
              <ReferencePicker
                key={type}
                label={t("harvestForm.harvestSource")}
                choices={choices}
                required
                value={source}
                disabled={pending}
                onChange={setSource}
              />
            ) : (
              <div role="status">
                {t("harvestForm.loadingSources")}{" "}
                {error && (
                  <button
                    type="button"
                    className="button--secondary"
                    onClick={() => {
                      setError(null);
                      setAttempt((value) => value + 1);
                    }}
                  >
                    {t("harvestForm.retry")}
                  </button>
                )}
              </div>
            )}
          </div>
          {sourceChoice && (
            <p className="harvest-source-context">
              <span>{t("harvestForm.harvestFrom")}</span>{" "}
              <strong>{sourceChoice.sourceName}</strong>
              <BotanicalName
                label={sourceChoice.botanicalLabel}
                scientificName={
                  recordIdentities.get(sourceChoice.botanicalId)
                    ?.scientific_name
                }
              />
            </p>
          )}
        </>
      ),
    },
    {
      id: "harvest",
      label: t("harvestForm.harvest"),
      content: (
        <>
          {" "}
          <div className="field">
            <label htmlFor={`${id}-label`}>{t("harvestForm.label")}</label>
            <input
              id={`${id}-label`}
              value={label}
              maxLength={255}
              disabled={pending}
              onChange={(event) => {
                setLabel(event.currentTarget.value);
              }}
            />
            <small>{t("harvestForm.withoutALabelTheTitle")}</small>
          </div>
          <PartialDateField
            id={`${id}-date`}
            label={t("harvestForm.occurrenceDate")}
            showHelp={false}
            hidePrecisionLabel
            value={date}
            disabled={pending}
            onChange={setDate}
          />
        </>
      ),
    },
    {
      id: "materials",
      label: t("harvestForm.materialsCollected"),
      content: (
        <>
          <section aria-label={t("harvestForm.harvestMaterials")}>
            {lines.map((line, index) => (
              <fieldset
                className="harvest-line"
                data-quantity-recorded={Boolean(line.quantity)}
                key={line.key}
                disabled={pending}
              >
                <legend className="sr-only">
                  {t("harvestForm.materialLine", { value: String(index + 1) })}
                </legend>
                <div className="form-grid">
                  <div className="field harvest-line-material">
                    <FieldLabel
                      required
                      htmlFor={`${id}-material-${String(line.key)}`}
                    >
                      {t("harvestForm.material")}
                      <span className="sr-only"> {index + 1}</span>
                    </FieldLabel>
                    <select
                      id={`${id}-material-${String(line.key)}`}
                      required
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
                  </div>
                  <div className="field harvest-line-quantity-kind">
                    <label htmlFor={`${id}-quantity-kind-${String(line.key)}`}>
                      {t("harvestForm.quantity")}
                      <span className="sr-only">
                        {" "}
                        {t("harvestForm.type", { value: String(index + 1) })}
                      </span>
                    </label>
                    <select
                      id={`${id}-quantity-kind-${String(line.key)}`}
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
                      <option value="weight">{t("harvestForm.weight")}</option>
                    </select>
                  </div>
                  {line.quantity && (
                    <>
                      <div className="field">
                        <FieldLabel
                          required
                          className="sr-only"
                          htmlFor={`${id}-quantity-${String(line.key)}`}
                        >
                          {t("harvestForm.quantity")}
                          <span className="sr-only"> {index + 1}</span>
                        </FieldLabel>
                        <input
                          id={`${id}-quantity-${String(line.key)}`}
                          type="number"
                          inputMode="decimal"
                          required
                          min={line.quantity.kind === "item_count" ? "1" : "0"}
                          step={
                            line.quantity.kind === "item_count" ? "1" : "any"
                          }
                          value={line.quantity.value}
                          onChange={(event) => {
                            updateQuantity(line.key, {
                              value: event.currentTarget.value,
                            });
                          }}
                        />
                      </div>
                      {line.quantity.kind === "weight" && (
                        <div className="field">
                          <label htmlFor={`${id}-unit-${String(line.key)}`}>
                            {t("harvestForm.weightUnit")}
                            <span className="sr-only"> {index + 1}</span>
                          </label>
                          <select
                            id={`${id}-unit-${String(line.key)}`}
                            value={line.quantity.unit ?? "g"}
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
                        </div>
                      )}
                      <div className="field">
                        <label
                          className="sr-only"
                          htmlFor={`${id}-approx-${String(line.key)}`}
                        >
                          {t("harvestForm.quantityPrecision")}
                          <span className="sr-only"> {index + 1}</span>
                        </label>
                        <select
                          id={`${id}-approx-${String(line.key)}`}
                          value={
                            line.quantity.is_approximate
                              ? "approximate"
                              : "exact"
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
                      </div>
                    </>
                  )}
                  <div className="field harvest-line-description">
                    <label htmlFor={`${id}-description-${String(line.key)}`}>
                      {t("harvestForm.description")}
                      <span className="sr-only"> {index + 1}</span>
                    </label>
                    <textarea
                      rows={2}
                      id={`${id}-description-${String(line.key)}`}
                      maxLength={2000}
                      value={line.description ?? ""}
                      onChange={(event) => {
                        update(line.key, {
                          description: event.currentTarget.value,
                        });
                      }}
                    />
                  </div>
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
              </fieldset>
            ))}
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
          </section>
        </>
      ),
    },
    {
      id: "notes",
      label: t("harvestForm.notes"),
      content: (
        <>
          {" "}
          <div className="field">
            <label className="sr-only" htmlFor={`${id}-notes`}>
              {t("harvestForm.notes")}
            </label>
            <textarea
              id={`${id}-notes`}
              value={notes}
              maxLength={20000}
              disabled={pending}
              onChange={(event) => {
                setNotes(event.currentTarget.value);
              }}
            />
          </div>
        </>
      ),
    },
  ];
  const isEdit = Boolean(harvest);
  const formNode = (
    <form
      className="collection-form harvest-form"
      onSubmit={(event) => {
        void submit(event);
      }}
      ref={formRef}
    >
      {harvest && (
        <header className="harvest-edit-heading">
          <p className="eyebrow">{t("harvestForm.harvestCorrection")}</p>
          <h2>{t("harvestForm.editHarvest")}</h2>
          <p>{harvest.display_title}</p>
        </header>
      )}
      {error && (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      )}
      <FormSections
        mode={isEdit ? "edit" : "page"}
        panels={
          isEdit
            ? [
                {
                  id: "details",
                  label: t("harvestForm.details"),
                  content: (
                    <>
                      {panels[0].content}
                      {panels[1].content}
                    </>
                  ),
                },
                { ...panels[2], label: t("harvestForm.materials") },
                panels[3],
              ]
            : panels
        }
        error={formError}
        errorFields={[
          {
            match: /Material line/i,
            selector: `[id="${id}-material-${String(lines[Number(error?.match(/Material line (\d+)/)?.[1] ?? 1) - 1]?.key ?? 0)}"]`,
          },
          { match: /source/i, selector: '[role="combobox"]' },
        ]}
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
      />
    </form>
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
