import { ReferencePicker } from "../seed-lots/ReferencePicker";
import type { ReactNode } from "react";
import { Field, FieldGroup } from "../components/form/Field";
import { FormSection } from "../components/form/FormLayout";
import { locationsForScope, type LocationResponse } from "../locations/api";
import { PartialDateField } from "../seed-lots/PartialDateField";
import { useIdentityNames } from "../components/recordPresentation";
import type { SeedLotResponse } from "../seed-lots/api";
import type { PartialDate, SowingLifecycle } from "./api";
import {
  lifecycleLabels,
  seedLotLabel,
  type SowingFormState,
} from "./sowingForm";
import { getT } from "../i18n";
import { sowingsCatalog } from "../i18n/catalogs/sowings";
const t = getT(sowingsCatalog);

type QuantityKind = "unknown" | "seed_count" | "weight";
export interface SowingFieldsState {
  label: string;
  sowingDate: PartialDate | null;
  quantityKind: QuantityKind;
  quantityValue: string;
  quantityUnit: "g" | "mg";
  quantityApproximate: boolean;
  locationId: string;
  substrate: string;
  methodContainer: string;
  pretreatment: string;
  temperatureMinC: string;
  temperatureMaxC: string;
  environment: string;
  notes: string;
}
/** The sections every Sowing form shares, inside its FormLayout. */
export function SowingFormSections({
  form,
  updateForm,
  locations,
  pending,
  source,
  outcome,
  locationField,
}: {
  form: SowingFieldsState;
  updateForm: <K extends keyof SowingFieldsState>(
    key: K,
    value: SowingFieldsState[K],
  ) => void;
  locations: LocationResponse[];
  pending: boolean;
  source: ReactNode;
  outcome?: ReactNode;
  /** Edit mode (MOVE-001): wraps the picker in the read-only Move… field. */
  locationField?: (picker: ReactNode) => ReactNode;
}) {
  const picker = (
    <ReferencePicker
      id="sowing-location"
      name="location_id"
      label={t("sowingFormFields.currentLocation")}
      help={t("sowingFormFields.whereThisSowingIsCurrently")}
      placeholder={t("sowingFormFields.notRecorded")}
      disabled={pending}
      choices={locationsForScope(locations, "sowings").map((location) => ({
        id: location.id,
        label: location.display_path,
        retired: Boolean(location.retired_at),
      }))}
      value={form.locationId}
      onChange={(id) => {
        updateForm("locationId", id);
      }}
    />
  );
  return (
    <>
      <FormSection id="essentials" title={t("sowingFormFields.essentials")}>
        {source}
        <Field
          name="label"
          id="sowing-label"
          label={t("sowingFormFields.sowingLabel")}
        >
          {(control) => (
            <input
              {...control}
              value={form.label}
              disabled={pending}
              onChange={(event) => {
                updateForm("label", event.currentTarget.value);
              }}
            />
          )}
        </Field>
        <PartialDateField
          id="sowing-date"
          fieldName="sowing_date"
          label={t("sowingFormFields.sowingDate")}
          hidePrecisionLabel
          helpText={t("sowingFormFields.recordOnlyTheDateParts")}
          value={form.sowingDate}
          disabled={pending}
          onChange={(value) => {
            updateForm("sowingDate", value);
          }}
        />
      </FormSection>
      <FormSection id="material" title={t("sowingFormFields.materialLocation")}>
        <FieldGroup
          name="quantity"
          label={t("sowingFormFields.quantitySown")}
          help={t("sowingFormFields.keepCountAndWeightAs")}
          className="quantity-field"
        >
          <Field
            name="quantity.kind"
            id="sowing-quantity-kind"
            label={t("sowingFormFields.quantitySownKind")}
            hideLabel
          >
            {(control) => (
              <select
                {...control}
                value={form.quantityKind}
                disabled={pending}
                onChange={(event) => {
                  const quantityKind = event.currentTarget
                    .value as QuantityKind;
                  updateForm("quantityKind", quantityKind);
                  if (quantityKind === "unknown")
                    updateForm("quantityValue", "");
                }}
              >
                <option value="unknown">{t("sowingFormFields.unknown")}</option>
                <option value="seed_count">
                  {t("sowingFormFields.seedCount")}
                </option>
                <option value="weight">{t("sowingFormFields.weight")}</option>
              </select>
            )}
          </Field>
          {form.quantityKind !== "unknown" && (
            <div className="quantity-controls sowing-quantity-controls">
              <Field
                name="quantity.value"
                id="sowing-quantity-value"
                label={t("sowingFormFields.amount")}
                required
              >
                {(control) => (
                  <input
                    {...control}
                    inputMode="decimal"
                    value={form.quantityValue}
                    disabled={pending}
                    onChange={(event) => {
                      updateForm("quantityValue", event.currentTarget.value);
                    }}
                  />
                )}
              </Field>
              {form.quantityKind === "weight" && (
                <Field
                  name="quantity.unit"
                  id="sowing-quantity-unit"
                  label={t("sowingFormFields.unit")}
                  required
                >
                  {(control) => (
                    <select
                      {...control}
                      value={form.quantityUnit}
                      disabled={pending}
                      onChange={(event) => {
                        updateForm(
                          "quantityUnit",
                          event.currentTarget.value as "g" | "mg",
                        );
                      }}
                    >
                      <option value="g">g</option>
                      <option value="mg">mg</option>
                    </select>
                  )}
                </Field>
              )}
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={form.quantityApproximate}
                  disabled={pending}
                  onChange={(event) => {
                    updateForm(
                      "quantityApproximate",
                      event.currentTarget.checked,
                    );
                  }}
                />
                {t("sowingFormFields.approximate")}
              </label>
            </div>
          )}
        </FieldGroup>

        {locationField ? locationField(picker) : picker}
      </FormSection>
      {outcome && (
        <FormSection id="outcome" title={t("sowingFormFields.outcomeStatus")}>
          {outcome}
        </FormSection>
      )}
      <FormSection id="cultivation" title={t("sowingFormFields.cultivation")}>
        <Field
          name="substrate"
          id="sowing-substrate"
          label={t("sowingFormFields.substrate")}
        >
          {(control) => (
            <input
              {...control}
              value={form.substrate}
              disabled={pending}
              onChange={(event) => {
                updateForm("substrate", event.currentTarget.value);
              }}
            />
          )}
        </Field>
        <Field
          name="method_container"
          id="sowing-method"
          label={t("sowingFormFields.methodContainer")}
        >
          {(control) => (
            <input
              {...control}
              value={form.methodContainer}
              disabled={pending}
              onChange={(event) => {
                updateForm("methodContainer", event.currentTarget.value);
              }}
            />
          )}
        </Field>
        <Field
          name="pretreatment"
          id="sowing-pretreatment"
          label={t("sowingFormFields.pretreatment")}
        >
          {(control) => (
            <input
              {...control}
              value={form.pretreatment}
              disabled={pending}
              onChange={(event) => {
                updateForm("pretreatment", event.currentTarget.value);
              }}
            />
          )}
        </Field>
        <FieldGroup
          name="temperature"
          label={t("sowingFormFields.temperatureC")}
          hideLabel
          className="temperature-field"
        >
          <div className="temperature-controls">
            <Field
              name="temperature_min_c"
              id="temperature-min"
              label={t("sowingFormFields.minimumC")}
            >
              {(control) => (
                <input
                  {...control}
                  inputMode="decimal"
                  value={form.temperatureMinC}
                  disabled={pending}
                  onChange={(event) => {
                    updateForm("temperatureMinC", event.currentTarget.value);
                  }}
                />
              )}
            </Field>
            <Field
              name="temperature_max_c"
              id="temperature-max"
              label={t("sowingFormFields.maximumC")}
            >
              {(control) => (
                <input
                  {...control}
                  inputMode="decimal"
                  value={form.temperatureMaxC}
                  disabled={pending}
                  onChange={(event) => {
                    updateForm("temperatureMaxC", event.currentTarget.value);
                  }}
                />
              )}
            </Field>
          </div>
        </FieldGroup>
        <Field
          name="environment"
          id="sowing-environment"
          label={t("sowingFormFields.environmentConditions")}
          className="field--full"
        >
          {(control) => (
            <textarea
              {...control}
              value={form.environment}
              disabled={pending}
              onChange={(event) => {
                updateForm("environment", event.currentTarget.value);
              }}
            />
          )}
        </Field>
      </FormSection>
      <FormSection id="notes" title={t("sowingFormFields.notes")}>
        <Field
          name="notes"
          id="sowing-notes"
          label={t("sowingFormFields.notes")}
          hideLabel
          className="field--full"
        >
          {(control) => (
            <textarea
              {...control}
              value={form.notes}
              disabled={pending}
              onChange={(event) => {
                updateForm("notes", event.currentTarget.value);
              }}
            />
          )}
        </Field>
      </FormSection>
    </>
  );
}

/** The one SeedLot a Sowing comes from. A reversed lot is only offered where it already is the source. */
export function SowingSeedLotField({
  seedLots,
  choicesState,
  currentId,
  note,
  value,
  disabled,
  onChange,
}: {
  seedLots: readonly SeedLotResponse[];
  choicesState?: { status: "loading" | "error" | "ready"; retry: () => void };
  /** The source the record already has. */
  currentId?: string;
  /** One more sentence of help. */
  note?: string | false;
  value: string;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const identityNames = useIdentityNames();
  const offered = [
    ...seedLots.filter((lot) => lot.lifecycle === "active"),
    ...seedLots.filter(
      (lot) =>
        lot.lifecycle !== "active" &&
        (lot.lifecycle !== "reversed" || lot.id === currentId),
    ),
  ];
  return (
    <ReferencePicker
      id="sowing-seed-lot"
      name="seed_lot_id"
      label={t("sowingScreen.seedLotTerm")}
      required
      help={[t("sowingScreen.oneSourceSeedlotHistoricalLots"), note]
        .filter(Boolean)
        .join(" ")}
      placeholder={t("sowingScreen.chooseASeedLot")}
      disabled={disabled}
      choicesState={choicesState}
      choices={offered.map((lot) => ({
        id: lot.id,
        label: seedLotLabel(lot),
        ...identityNames(lot.botanical_identity_id, seedLotLabel(lot)),
      }))}
      value={value}
      onChange={onChange}
    />
  );
}

/** Germinated count and lifecycle, only in the plain Sowing form. */
export function SowingOutcomeFields({
  form,
  updateForm,
  pending,
  reversed = false,
}: {
  form: SowingFormState;
  updateForm: <K extends keyof SowingFormState>(
    key: K,
    value: SowingFormState[K],
  ) => void;
  pending: boolean;
  /** Only a Sowing that is reversed already can show that lifecycle. */
  reversed?: boolean;
}) {
  return (
    <>
      <Field
        name="germinated_count"
        id="germinated-count"
        label={t("sowingScreen.germinatedCount")}
        help={t("sowingScreen.use0WhenNoneGerminated")}
      >
        {(control) => (
          <input
            {...control}
            inputMode="numeric"
            value={form.germinatedCount}
            disabled={pending}
            onChange={(event) => {
              updateForm("germinatedCount", event.currentTarget.value);
            }}
          />
        )}
      </Field>
      <Field
        name="lifecycle"
        id="sowing-lifecycle"
        label={t("sowingScreen.lifecycle")}
      >
        {(control) => (
          <select
            {...control}
            value={form.lifecycle}
            disabled={pending}
            onChange={(event) => {
              updateForm(
                "lifecycle",
                event.currentTarget.value as SowingLifecycle,
              );
            }}
          >
            {(Object.keys(lifecycleLabels) as SowingLifecycle[])
              .filter((value) => value !== "reversed" || reversed)
              .map((value) => (
                <option key={value} value={value}>
                  {lifecycleLabels[value]}
                </option>
              ))}
          </select>
        )}
      </Field>
      {form.lifecycle === "completed" && (
        <div className="completion-outcome field--full" aria-live="polite">
          <h4>{t("sowingScreen.finalSowingOutcome")}</h4>
          {form.quantityKind === "seed_count" &&
          !form.quantityApproximate &&
          form.quantityValue !== "" &&
          form.germinatedCount !== "" &&
          Number(form.germinatedCount) <= Number(form.quantityValue) ? (
            <dl>
              <div>
                <dt>{t("sowingScreen.sown")}</dt>
                <dd>{form.quantityValue}</dd>
              </div>
              <div>
                <dt>{t("sowingScreen.germinatedCapitalized")}</dt>
                <dd>{form.germinatedCount}</dd>
              </div>
              <div>
                <dt>{t("sowingScreen.notGerminated")}</dt>
                <dd>
                  {String(
                    Number(form.quantityValue) - Number(form.germinatedCount),
                  )}
                </dd>
              </div>
            </dl>
          ) : (
            <p>{t("sowingScreen.theExactNonGerminatedRemainder")}</p>
          )}
          <p className="field-help">
            {t("sowingScreen.reviewTheGerminatedCountAbove")}
          </p>
        </div>
      )}
    </>
  );
}
