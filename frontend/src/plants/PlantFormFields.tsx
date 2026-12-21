import type { ReactNode } from "react";
import { Field, FieldGroup } from "../components/form/Field";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import { locationsForScope, type LocationResponse } from "../locations/api";
import { PartialDateField } from "../seed-lots/PartialDateField";
import type { PartialDate } from "./api";
import { getT } from "../i18n";
import { plantsCatalog } from "../i18n/catalogs/plants";
const t = getT(plantsCatalog);

export interface PlantFieldsState {
  label: string;
  locationId: string;
  quantityKind: "unknown" | "exact" | "approximate";
  quantityValue: string;
  collectionEntryDate: PartialDate | null;
  notes: string;
}
type QuantityKind = PlantFieldsState["quantityKind"];
interface FieldProps {
  form: PlantFieldsState;
  pending: boolean;
  updateForm: <K extends keyof PlantFieldsState>(
    key: K,
    value: PlantFieldsState[K],
  ) => void;
}
export function PlantEssentialsFields({
  form,
  pending,
  updateForm,
  locations,
  kind,
  locationField,
}: FieldProps & {
  locations: LocationResponse[];
  kind: "plant" | "group";
  /** Edit mode (MOVE-001): wraps the picker in the read-only Move… field. */
  locationField?: (picker: ReactNode) => ReactNode;
}) {
  const picker = (
    <ReferencePicker
      id="plant-location"
      name="location_id"
      label={t("plantFormFields.currentLocation")}
      help={t("plantFormFields.currentCollectionPositionRecordMovements")}
      placeholder={t("plantFormFields.notRecorded")}
      disabled={pending}
      choices={locationsForScope(locations, "plants").map((location) => ({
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
      <Field name="label" id="plant-label" label={t("plantFormFields.label")}>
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
      {kind === "group" && (
        <FieldGroup
          name="quantity"
          label={t("plantFormFields.quantity")}
          help={t("plantFormFields.chooseExactOnlyForA")}
          className="quantity-field"
        >
          <Field
            name="quantity.kind"
            id="plant-quantity-kind"
            label={t("plantFormFields.quantityKind")}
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
                <option value="unknown">{t("plantFormFields.unknown")}</option>
                <option value="exact">{t("plantFormFields.exactCount")}</option>
                <option value="approximate">
                  {t("plantFormFields.approximateCount")}
                </option>
              </select>
            )}
          </Field>
          {form.quantityKind !== "unknown" && (
            <Field
              name="quantity.value"
              id="plant-quantity-value"
              label={t("plantFormFields.count")}
              required
            >
              {(control) => (
                <input
                  {...control}
                  inputMode="numeric"
                  value={form.quantityValue}
                  disabled={pending}
                  onChange={(event) => {
                    updateForm("quantityValue", event.currentTarget.value);
                  }}
                />
              )}
            </Field>
          )}
        </FieldGroup>
      )}
      {locationField ? locationField(picker) : picker}
    </>
  );
}
export function PlantEntryDateField({ form, pending, updateForm }: FieldProps) {
  return (
    <PartialDateField
      id="plant-entry-date"
      fieldName="collection_entry_date"
      label={t("plantFormFields.collectionEntryDate")}
      hidePrecisionLabel
      value={form.collectionEntryDate}
      disabled={pending}
      onChange={(value) => {
        updateForm("collectionEntryDate", value);
      }}
    />
  );
}
export function PlantNotesField({ form, pending, updateForm }: FieldProps) {
  return (
    <Field
      name="notes"
      id="plant-notes"
      label={t("plantFormFields.notes")}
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
  );
}
