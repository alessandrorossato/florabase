import type { FormError } from "../components/form/formErrors";
import { getT } from "../i18n";
import { sowingsCatalog } from "../i18n/catalogs/sowings";
import type { LocationResponse } from "../locations/api";
import type { ActionLabels } from "../offline-actions/save";
import type { SeedLotResponse } from "../seed-lots/api";
import type { SowingCreate, SowingLifecycle } from "./api";
import type { SowingFieldsState } from "./SowingFormFields";

const t = getT(sowingsCatalog);

/** The details of the plain Sowing form: a new Sowing, an edit, or one that waits to be sent. */
export interface SowingFormState extends SowingFieldsState {
  seedLotId: string;
  germinatedCount: string;
  lifecycle: SowingLifecycle;
}

export const lifecycleLabels: Record<SowingLifecycle, string> = {
  active: t("sowingScreen.active"),
  reversed: t("sowingScreen.reversed"),
  completed: t("sowingScreen.completed"),
  failed: t("sowingScreen.failed"),
  abandoned: t("sowingScreen.abandoned"),
};

export function blankForm(): SowingFormState {
  return {
    seedLotId: "",
    label: "",
    sowingDate: null,
    quantityKind: "unknown",
    quantityValue: "",
    quantityUnit: "g",
    quantityApproximate: false,
    germinatedCount: "",
    locationId: "",
    substrate: "",
    methodContainer: "",
    pretreatment: "",
    temperatureMinC: "",
    temperatureMaxC: "",
    environment: "",
    lifecycle: "active",
    notes: "",
  };
}

export function formFrom(sowing: SowingCreate): SowingFormState {
  return {
    seedLotId: sowing.seed_lot_id,
    label: sowing.label ?? "",
    sowingDate: sowing.sowing_date ?? null,
    quantityKind: sowing.quantity?.kind ?? "unknown",
    quantityValue: String(sowing.quantity?.value ?? ""),
    quantityUnit:
      sowing.quantity?.kind === "weight" ? (sowing.quantity.unit ?? "g") : "g",
    quantityApproximate: sowing.quantity?.is_approximate ?? false,
    germinatedCount: String(sowing.germinated_count ?? ""),
    locationId: sowing.location_id ?? "",
    substrate: sowing.substrate ?? "",
    methodContainer: sowing.method_container ?? "",
    pretreatment: sowing.pretreatment ?? "",
    temperatureMinC: String(sowing.temperature_min_c ?? ""),
    temperatureMaxC: String(sowing.temperature_max_c ?? ""),
    environment: sowing.environment ?? "",
    lifecycle: sowing.lifecycle,
    notes: sowing.notes ?? "",
  };
}

export function payloadFrom(form: SowingFormState): SowingCreate {
  return {
    seed_lot_id: form.seedLotId,
    label: form.label || null,
    sowing_date: form.sowingDate,
    quantity:
      form.quantityKind === "unknown"
        ? null
        : {
            kind: form.quantityKind,
            value: form.quantityValue,
            unit: form.quantityKind === "weight" ? form.quantityUnit : null,
            is_approximate: form.quantityApproximate,
          },
    germinated_count:
      form.germinatedCount === "" ? null : Number(form.germinatedCount),
    location_id: form.locationId || null,
    substrate: form.substrate || null,
    method_container: form.methodContainer || null,
    pretreatment: form.pretreatment || null,
    temperature_min_c: form.temperatureMinC || null,
    temperature_max_c: form.temperatureMaxC || null,
    environment: form.environment || null,
    lifecycle: form.lifecycle,
    notes: form.notes || null,
  };
}

export function seedLotLabel(lot: SeedLotResponse): string {
  const detail = lot.label ? ` · ${lot.label}` : "";
  const lifecycle = lot.lifecycle === "active" ? "" : ` · ${lot.lifecycle}`;
  return `${lot.botanical_identity.display_label}${detail}${lifecycle}`;
}

/** The names the queue shows for a new Sowing, which has no record to take them from. */
export function sowingLabels(
  form: SowingFormState,
  seedLots: readonly SeedLotResponse[],
  locations: readonly LocationResponse[],
): ActionLabels {
  const lot = seedLots.find(({ id }) => id === form.seedLotId);
  return {
    label:
      form.label.trim() ||
      (lot?.botanical_identity.display_label ??
        t("sowingScreen.unlabelledSowing")),
    destinationLabel: locations.find(({ id }) => id === form.locationId)
      ?.display_path,
    sourceLabel: lot ? seedLotLabel(lot) : undefined,
  };
}

/** Rules of the details every Sowing form shares. */
export function sowingFieldErrors(form: SowingFieldsState): FormError[] {
  const errors: FormError[] = [];
  const quantity = Number(form.quantityValue);
  if (form.quantityKind !== "unknown") {
    if (!form.quantityValue || !Number.isFinite(quantity) || quantity <= 0)
      errors.push({
        field: "quantity.value",
        message: t("sowingScreen.quantitySownMustBeGreater"),
      });
    else if (form.quantityKind === "seed_count" && !Number.isInteger(quantity))
      errors.push({
        field: "quantity.value",
        message: t("sowingScreen.seedCountMustBeA"),
      });
  }
  const minimum = Number(form.temperatureMinC);
  const maximum = Number(form.temperatureMaxC);
  if (form.temperatureMinC !== "" && !Number.isFinite(minimum))
    errors.push({
      field: "temperature_min_c",
      message: t("sowingScreen.enterAValidMinimumTemperature"),
    });
  if (form.temperatureMaxC !== "" && !Number.isFinite(maximum))
    errors.push({
      field: "temperature_max_c",
      message: t("sowingScreen.enterAValidMaximumTemperature"),
    });
  if (
    form.temperatureMinC !== "" &&
    form.temperatureMaxC !== "" &&
    minimum > maximum
  )
    errors.push({
      field: "temperature",
      message: t("sowingScreen.minimumTemperatureCannotBeGreater"),
    });
  return errors;
}

/** Those rules and the ones of the source and the outcome, which only the plain form has. */
export function sowingFormErrors(form: SowingFormState): FormError[] {
  const errors = sowingFieldErrors(form);
  const germinated = Number(form.germinatedCount);
  if (!form.seedLotId)
    errors.push({
      field: "seed_lot_id",
      message: t("sowingScreen.chooseASeedlot"),
    });
  if (form.germinatedCount !== "") {
    if (!Number.isInteger(germinated) || germinated < 0)
      errors.push({
        field: "germinated_count",
        message: t("sowingScreen.germinatedCountMustBeZero"),
      });
    else if (
      form.quantityKind === "seed_count" &&
      !form.quantityApproximate &&
      form.quantityValue !== "" &&
      germinated > Number(form.quantityValue)
    )
      errors.push({
        field: "germinated_count",
        message: t("sowingScreen.germinatedCountCannotExceedAn"),
      });
  }
  return errors;
}
