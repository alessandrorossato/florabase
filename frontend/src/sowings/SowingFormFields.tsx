import { FieldLabel } from "../components/FieldLabel";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import type { ReactNode } from "react";
import type { FormPanel } from "../components/FormSections";
import { FieldHelp } from "../components/ContextualHelp";
import { locationsForScope, type LocationResponse } from "../locations/api";
import { PartialDateField } from "../seed-lots/PartialDateField";
import { invalidDateErrorField } from "../seed-lots/dateControls";
import type { PartialDate } from "./api";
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
export const sowingErrorFields = [
  invalidDateErrorField,
  { match: /quantity|seed count/i, selector: "#sowing-quantity-value" },
  { match: /maximum|temperature max/i, selector: "#temperature-max" },
  { match: /minimum|temperature/i, selector: "#temperature-min" },
  { match: /notes/i, selector: "#sowing-notes" },
  { match: /substrate/i, selector: "#sowing-substrate" },
  { match: /environment/i, selector: "#sowing-environment" },
  { match: /location/i, selector: "#sowing-location" },
  { match: /label/i, selector: "#sowing-label" },
  { match: /method/i, selector: "#sowing-method" },
  { match: /pretreatment/i, selector: "#sowing-pretreatment" },
  { match: /sowing date/i, selector: "#sowing-date-precision" },
];
export function sowingFormPanels({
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
}): FormPanel[] {
  const picker = (
    <ReferencePicker
      id="sowing-location"
      label={t("sowingFormFields.currentLocation")}
      help="Where this Sowing is currently kept in your collection, not where its biological material originated."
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
  return [
    {
      id: "essentials",
      label: t("sowingFormFields.essentials"),
      content: (
        <>
          {source}
          <div className="field">
            <label htmlFor="sowing-label">
              {t("sowingFormFields.sowingLabel")}
            </label>
            <input
              id="sowing-label"
              value={form.label}
              disabled={pending}
              onChange={(event) => {
                updateForm("label", event.currentTarget.value);
              }}
            />
          </div>
          <PartialDateField
            id="sowing-date"
            label={t("sowingFormFields.sowingDate")}
            hidePrecisionLabel
            helpText={t("sowingFormFields.recordOnlyTheDateParts")}
            value={form.sowingDate}
            disabled={pending}
            onChange={(value) => {
              updateForm("sowingDate", value);
            }}
          />
        </>
      ),
    },
    {
      id: "material",
      label: t("sowingFormFields.materialLocation"),
      content: (
        <>
          <fieldset
            aria-describedby="sowing-quantity-help"
            className="quantity-field"
          >
            <legend>{t("sowingFormFields.quantitySown")}</legend>
            <div className="field">
              <label className="sr-only" htmlFor="sowing-quantity-kind">
                {t("sowingFormFields.quantitySownKind")}
              </label>
              <select
                id="sowing-quantity-kind"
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
            </div>
            {form.quantityKind !== "unknown" && (
              <div className="quantity-controls sowing-quantity-controls">
                <div className="field">
                  <FieldLabel htmlFor="sowing-quantity-value" required>
                    {t("sowingFormFields.amount")}
                  </FieldLabel>
                  <input
                    id="sowing-quantity-value"
                    aria-required="true"
                    inputMode="decimal"
                    value={form.quantityValue}
                    disabled={pending}
                    onChange={(event) => {
                      updateForm("quantityValue", event.currentTarget.value);
                    }}
                  />
                </div>
                {form.quantityKind === "weight" && (
                  <div className="field">
                    <FieldLabel htmlFor="sowing-quantity-unit" required>
                      {t("sowingFormFields.unit")}
                    </FieldLabel>
                    <select
                      id="sowing-quantity-unit"
                      aria-required="true"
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
                  </div>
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
            <FieldHelp id="sowing-quantity-help">
              {t("sowingFormFields.keepCountAndWeightAs")}
            </FieldHelp>
          </fieldset>

          {locationField ? locationField(picker) : picker}
        </>
      ),
    },
    ...(outcome
      ? [
          {
            id: "outcome",
            label: t("sowingFormFields.outcomeStatus"),
            content: outcome,
          },
        ]
      : []),
    {
      id: "cultivation",
      label: t("sowingFormFields.cultivation"),
      content: (
        <>
          <div className="field">
            <label htmlFor="sowing-substrate">
              {t("sowingFormFields.substrate")}
            </label>
            <input
              id="sowing-substrate"
              value={form.substrate}
              disabled={pending}
              onChange={(event) => {
                updateForm("substrate", event.currentTarget.value);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="sowing-method">
              {t("sowingFormFields.methodContainer")}
            </label>
            <input
              id="sowing-method"
              value={form.methodContainer}
              disabled={pending}
              onChange={(event) => {
                updateForm("methodContainer", event.currentTarget.value);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="sowing-pretreatment">
              {t("sowingFormFields.pretreatment")}
            </label>
            <input
              id="sowing-pretreatment"
              value={form.pretreatment}
              disabled={pending}
              onChange={(event) => {
                updateForm("pretreatment", event.currentTarget.value);
              }}
            />
          </div>
          <fieldset className="temperature-field">
            <legend className="sr-only">
              {t("sowingFormFields.temperatureC")}
            </legend>
            <div className="temperature-controls">
              <div className="field">
                <label htmlFor="temperature-min">
                  {t("sowingFormFields.minimumC")}
                </label>
                <input
                  id="temperature-min"
                  inputMode="decimal"
                  value={form.temperatureMinC}
                  disabled={pending}
                  onChange={(event) => {
                    updateForm("temperatureMinC", event.currentTarget.value);
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor="temperature-max">
                  {t("sowingFormFields.maximumC")}
                </label>
                <input
                  id="temperature-max"
                  inputMode="decimal"
                  value={form.temperatureMaxC}
                  disabled={pending}
                  onChange={(event) => {
                    updateForm("temperatureMaxC", event.currentTarget.value);
                  }}
                />
              </div>
            </div>
          </fieldset>
          <div className="field field--full">
            <label htmlFor="sowing-environment">
              {t("sowingFormFields.environmentConditions")}{" "}
            </label>
            <textarea
              id="sowing-environment"
              value={form.environment}
              disabled={pending}
              onChange={(event) => {
                updateForm("environment", event.currentTarget.value);
              }}
            />
          </div>
        </>
      ),
    },
    {
      id: "notes",
      label: t("sowingFormFields.notes"),
      content: (
        <>
          <div className="field field--full">
            <label className="sr-only" htmlFor="sowing-notes">
              {t("sowingFormFields.notes")}
            </label>
            <textarea
              id="sowing-notes"
              value={form.notes}
              disabled={pending}
              onChange={(event) => {
                updateForm("notes", event.currentTarget.value);
              }}
            />
          </div>
        </>
      ),
    },
  ];
}
