import type { FormError } from "../components/form/formErrors";
import { getT } from "../i18n";
import { sowingsCatalog } from "../i18n/catalogs/sowings";
import type { SowingFieldsState } from "./SowingFormFields";

const t = getT(sowingsCatalog);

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
