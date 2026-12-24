import { Field, FieldGroup } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type RefObject,
  type SyntheticEvent,
} from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { locationEdit } from "../move/api";
import { ReadOnlyLocationField } from "../move/LocationField";
import { TaskDialog } from "../components/TaskDialog";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import {
  listLocations,
  locationsForScope,
  type LocationResponse,
} from "../locations/api";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import { PartialDateField } from "../seed-lots/PartialDateField";
import { materials, quantityLabel, type HarvestItem } from "./api";
import {
  dispositionKinds,
  inventoryErrorSpec,
  recordDisposition,
  remainingLabel,
  saveInventory,
  type DispositionCreate,
  type Inventory,
  type Quantity,
} from "./inventoryApi";
import { getT } from "../i18n";
import { harvestsCatalog } from "../i18n/catalogs/harvests";
const t = getT(harvestsCatalog);

export function QuantityFields({
  name,
  label,
  value,
  onChange,
  disabled,
  approximateOnly = false,
  hidePrecisionLabel = false,
  weightUnits = ["mg", "g", "kg"],
}: {
  /** Form key of the amount, such as "quantity". */
  name: string;
  label: string;
  value: Quantity | null;
  onChange: (value: Quantity | null) => void;
  disabled: boolean;
  approximateOnly?: boolean;
  hidePrecisionLabel?: boolean;
  weightUnits?: readonly string[];
}) {
  const id = useId();
  const precision = value
    ? value.is_approximate
      ? "approximate"
      : "exact"
    : "unknown";
  return (
    <FieldGroup
      name={name}
      label={label}
      disabled={disabled}
      className="inventory-quantity"
    >
      <Field
        name={`${name}.is_approximate`}
        id={`${id}-precision`}
        label={t("inventoryDialog.precision", { label })}
        hideLabel={hidePrecisionLabel}
      >
        {(control) => (
          <select
            {...control}
            value={precision}
            onChange={(event) => {
              const p = event.currentTarget.value;
              onChange(
                p === "unknown"
                  ? null
                  : {
                      ...(value ?? {
                        kind: "item_count",
                        value: "",
                        unit: null,
                      }),
                      is_approximate: p === "approximate",
                    },
              );
            }}
          >
            {!approximateOnly && (
              <option value="unknown">{t("inventoryDialog.unknown")}</option>
            )}
            {!approximateOnly && (
              <option value="exact">{t("inventoryDialog.exact")}</option>
            )}
            <option value="approximate">
              {t("inventoryDialog.approximate")}
            </option>
          </select>
        )}
      </Field>
      {value && (
        <div className="harvest-quantity-fields">
          <Field
            name={`${name}.kind`}
            id={`${id}-kind`}
            label={t("inventoryDialog.dimension", { label })}
          >
            {(control) => (
              <select
                {...control}
                value={value.kind}
                onChange={(event) => {
                  const kind = event.currentTarget.value as Quantity["kind"];
                  onChange({
                    ...value,
                    kind,
                    unit: kind === "weight" ? "g" : null,
                  });
                }}
              >
                <option value="item_count">
                  {t("inventoryDialog.itemCount")}
                </option>
                <option value="weight">{t("inventoryDialog.weight")}</option>
              </select>
            )}
          </Field>
          <Field
            name={`${name}.value`}
            id={`${id}-amount`}
            label={t("inventoryDialog.amount", { label })}
            required
          >
            {(control) => (
              <input
                {...control}
                inputMode={value.kind === "item_count" ? "numeric" : "decimal"}

                pattern={
                  value.kind === "item_count" ? "[0-9]+" : "[0-9]+(\\.[0-9]+)?"
                }
                value={value.value}
                onChange={(event) => {
                  onChange({ ...value, value: event.currentTarget.value });
                }}
              />
            )}
          </Field>
          {value.kind === "weight" && (
            <Field
              name={`${name}.unit`}
              id={`${id}-unit`}
              label={t("inventoryDialog.unit", { label })}
            >
              {(control) => (
                <select
                  {...control}
                  value={value.unit ?? "g"}
                  onChange={(event) => {
                    onChange({
                      ...value,
                      unit: event.currentTarget.value as Quantity["unit"],
                    });
                  }}
                >
                  {weightUnits.map((unit) => (
                    <option key={unit}>{unit}</option>
                  ))}
                </select>
              )}
            </Field>
          )}
        </div>
      )}
    </FieldGroup>
  );
}

export function InventoryDialog({
  item,
  inventory,
  disposition = false,
  returnFocusTo,
  onClose,
  onSaved,
  onMove,
}: {
  item: HarvestItem;
  inventory?: Inventory;
  disposition?: boolean;
  /** MOVE-001: editing tracked material changes its location through Move…. */
  onMove?: () => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const id = useId();
  const [quantity, setQuantity] = useState<Quantity | null>(
    inventory ? inventory.quantity : (item.quantity ?? null),
  );
  const [state, setState] = useState<Inventory["state"]>(
    inventory?.state ?? "active",
  );
  const [location, setLocation] = useState(inventory?.location?.id ?? "");
  const [correcting, setCorrecting] = useState(false);
  const [locations, setLocations] = useState<LocationResponse[] | null>(null);
  const [locationsError, setLocationsError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [kind, setKind] = useState<DispositionCreate["kind"]>("consumed");
  const [mode, setMode] = useState<DispositionCreate["mode"]>("partial");
  const [used, setUsed] = useState<Quantity | null>(
    inventory?.quantity ? { ...inventory.quantity, value: "" } : null,
  );
  const [result, setResult] = useState<Quantity | null>(
    inventory?.quantity?.is_approximate
      ? { ...inventory.quantity, value: "" }
      : null,
  );
  const [date, setDate] = useState<DispositionCreate["occurred_on"]>(null);
  const [notes, setNotes] = useState("");
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);
  const draft = JSON.stringify({
    quantity,
    state,
    location,
    kind,
    mode,
    used,
    result,
    date,
    notes,
  });
  const baseline = useRef(draft);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("inventoryDialog.discardUnsavedStoredMaterialChanges"),
  });
  function dismiss() {
    if (pending) return;
    unsavedGuard.confirm(draft !== baseline.current, onClose);
  }
  const title = disposition
    ? t("inventoryDialog.recordDisposition")
    : inventory
      ? t("inventoryDialog.editStoredMaterial")
      : t("inventoryDialog.trackStoredMaterial");
  useEffect(() => {
    if (!authorized || disposition) return;
    const controller = new AbortController();
    void listLocations(capability, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) {
          setLocations(locationsForScope(rows, "harvest_inventory"));
          setLocationsError(false);
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setLocationsError(true);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, disposition, attempt, sessionExpired]);
  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const found = collectErrors(event.currentTarget);
    setErrors(found);
    if (found.length) return;
    setPending(true);
    const token = activeCsrfToken(auth.state);
    try {
      if (disposition && inventory)
        await recordDisposition(
          inventory.id,
          {
            kind,
            mode,
            quantity: mode === "partial" ? used : null,
            resulting_quantity: mode === "partial" ? result : null,
            occurred_on: date,
            notes: notes.trim() || null,
          },
          token,
          capability,
        );
      else
        await saveInventory(
          item.id ?? "",
          inventory?.id,
          inventory
            ? locationEdit(
                {
                  state,
                  quantity: state === "active" ? quantity : null,
                  location_id: location || null,
                },
                correcting,
              )
            : {
                state,
                quantity: state === "active" ? quantity : null,
                location_id: location || null,
              },
          token,
          capability,
        );
      onSaved();
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else setErrors(formErrorsFrom(failure, inventoryErrorSpec));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <TaskDialog
        returnFocusTo={returnFocusTo}
        title={title}
        dismissOnBackdrop
        onClose={dismiss}
      >
        <FormLayout
          className="record-form inventory-form"
          errors={errors}
          pending={pending}
          onSubmit={(event) => void submit(event)}
          submit={
            <button
              type="submit"
              disabled={pending || (!disposition && !locations)}
            >
              {pending ? t("inventoryDialog.saving") : title}
            </button>
          }
          cancel={
            <button
              type="button"
              className="button--secondary"
              disabled={pending}
              onClick={dismiss}
            >
              {t("inventoryDialog.cancel")}
            </button>
          }
          header={
            <>
              <h2>{title}</h2>
              <p>
                {materials.find((m) => m.id === item.material_kind)?.label}
                {item.description ? ` · ${item.description}` : ""}
              </p>
              <p>
                <strong>{t("inventoryDialog.collected")}</strong>{" "}
                {quantityLabel(item)}
              </p>
              {inventory && (
                <p>
                  <strong>{t("inventoryDialog.remainingNow")}</strong>{" "}
                  {remainingLabel(inventory)}
                </p>
              )}
            </>
          }
        >
          {disposition ? (
            <>
              <Field
                name="kind"
                id={`${id}-kind`}
                label={t("inventoryDialog.disposition")}
              >
                {(control) => (
                  <select
                    {...control}
                    disabled={pending}
                    value={kind}
                    onChange={(event) => {
                      setKind(
                        event.currentTarget.value as DispositionCreate["kind"],
                      );
                    }}
                  >
                    {dispositionKinds.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field
                name="mode"
                id={`${id}-mode`}
                label={t("inventoryDialog.materialLeavingStock")}
              >
                {(control) => (
                  <select
                    {...control}
                    disabled={pending}
                    value={mode}
                    onChange={(event) => {
                      setMode(
                        event.currentTarget.value as DispositionCreate["mode"],
                      );
                    }}
                  >
                    <option value="partial">
                      {t("inventoryDialog.partialAmount")}
                    </option>
                    <option value="use_all">
                      {t("inventoryDialog.useAllRemaining")}
                    </option>
                  </select>
                )}
              </Field>
              {mode === "partial" && (
                <>
                  <QuantityFields
                    name="quantity"
                    label={t("inventoryDialog.amountUsed")}
                    value={used}
                    onChange={setUsed}
                    disabled={pending}
                  />
                  {inventory?.quantity?.is_approximate && (
                    <QuantityFields
                      name="resulting_quantity"
                      label={t("inventoryDialog.confirmedRemainingNow")}
                      value={result}
                      onChange={setResult}
                      disabled={pending}
                      approximateOnly
                    />
                  )}
                </>
              )}
              <p className="field-help" role="status">
                {mode === "use_all"
                  ? t("inventoryDialog.thisMarksStoredMaterialDepleted")
                  : !inventory?.quantity
                    ? t("inventoryDialog.remainingQuantityStaysUnknown")
                    : inventory.quantity.is_approximate
                      ? t("inventoryDialog.confirmTheApproximateBalanceThat")
                      : t("inventoryDialog.theExactAmountUsedWill")}
              </p>
              <PartialDateField
                id={`${id}-date`}
                fieldName="occurred_on"
                label={t("inventoryDialog.dispositionDate")}
                value={date ?? null}
                onChange={setDate}
                disabled={pending}
              />
              <Field
                name="notes"
                id={`${id}-notes`}
                label={t("inventoryDialog.notes")}
              >
                {(control) => (
                  <textarea
                    {...control}
                    maxLength={20000}
                    disabled={pending}
                    value={notes}
                    onChange={(event) => {
                      setNotes(event.currentTarget.value);
                    }}
                  />
                )}
              </Field>
              {kind === "used_for_propagation" && (
                <p className="field-help">
                  {t("inventoryDialog.recordsMaterialLeavingThisStock")}
                </p>
              )}
            </>
          ) : (
            <>
              <p className="field-help">
                {inventory
                  ? t("inventoryDialog.correctCurrentStoredMaterialRetained")
                  : t("inventoryDialog.confirmWhatRemainsNowSome")}
              </p>
              {inventory && (
                <Field
                  name="state"
                  id={`${id}-state`}
                  label={t("inventoryDialog.inventoryState")}
                >
                  {(control) => (
                    <select
                      {...control}
                      value={state}
                      disabled={pending}
                      onChange={(event) => {
                        setState(
                          event.currentTarget.value as Inventory["state"],
                        );
                      }}
                    >
                      <option value="active">
                        {t("inventoryDialog.activeMaterialHeld")}
                      </option>
                      <option value="depleted">
                        {t("inventoryDialog.depletedNoMaterialHeld")}
                      </option>
                    </select>
                  )}
                </Field>
              )}
              {state === "active" && (
                <QuantityFields
                  name="quantity"
                  label={t("inventoryDialog.remainingNowPlain")}
                  value={quantity}
                  onChange={setQuantity}
                  disabled={pending}
                />
              )}
              {(() => {
                const picker = (
                  <>
                    {locations ? (
                      <ReferencePicker
                        fieldName="location_id"
                        label={t("inventoryDialog.storageLocation")}
                        choices={locations.map((l) => ({
                          id: l.id,
                          label: l.display_path,
                          retired: Boolean(l.retired_at),
                        }))}
                        value={location}
                        onChange={setLocation}
                        disabled={pending}
                        help={t("inventoryDialog.whereThisMaterialIsStored")}
                      />
                    ) : locationsError ? (
                      <p role="alert">
                        {t("inventoryDialog.couldNotLoadStorageLocations")}{" "}
                        <button
                          type="button"
                          onClick={() => {
                            setAttempt((v) => v + 1);
                          }}
                        >
                          {t("inventoryDialog.retryLocations")}
                        </button>
                      </p>
                    ) : (
                      <p role="status">
                        {t("inventoryDialog.loadingStorageLocations")}
                      </p>
                    )}
                    {location && (
                      <button
                        type="button"
                        className="button--secondary"
                        disabled={pending}
                        onClick={() => {
                          setLocation("");
                        }}
                      >
                        {t("inventoryDialog.clearStorageLocation")}
                      </button>
                    )}
                  </>
                );
                return inventory ? (
                  <ReadOnlyLocationField
                    label={t("inventoryDialog.storageLocation")}
                    displayLabel={inventory.location?.display_path ?? null}
                    disabled={pending}
                    onMove={onMove}
                    correcting={correcting}
                    onCorrectingChange={(open) => {
                      setCorrecting(open);
                      if (!open) setLocation(inventory.location?.id ?? "");
                    }}
                  >
                    {picker}
                  </ReadOnlyLocationField>
                ) : (
                  picker
                );
              })()}
            </>
          )}
        </FormLayout>
      </TaskDialog>
      {unsavedGuard.dialog}
    </>
  );
}
