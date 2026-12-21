import type { components } from "../../api/schema";
import type { FormError } from "../../components/form/formErrors";
import { getT } from "../../i18n";
import { cuttingsCatalog } from "../../i18n/catalogs/cuttings";
import type { PartialDate } from "../../seed-lots/api";

const t = getT(cuttingsCatalog);
type Schema = components["schemas"];
type Setup = Schema["AttemptSetup"];

/** The API's own rule, checked before the request. */
export function setupErrors(setup: Setup, prefix = ""): FormError[] {
  const { temperature_min_c: minimum, temperature_max_c: maximum } = setup;
  return minimum != null && maximum != null && Number(minimum) > Number(maximum)
    ? [
        {
          field: `${prefix}temperature_max_c`,
          message: t("cuttingForm.maximumBelowMinimum"),
        },
      ]
    : [];
}

/** The API's own rules for how an attempt ended, checked before the request. */
export function outcomeErrors({
  quantity,
  started_on: started,
  lifecycle,
  rooted,
  ended,
}: Setup & {
  lifecycle: Schema["PropagationAttemptUpdate"]["lifecycle"];
  rooted: number | null;
  ended: PartialDate | null;
}): FormError[] {
  const errors: FormError[] = [];
  if (lifecycle === "failed" && rooted)
    errors.push({
      field: "rooted_count",
      message: t("cuttingDetails.failedAttemptHasSurvivors"),
    });
  else if (
    rooted != null &&
    quantity &&
    !quantity.is_approximate &&
    rooted > quantity.value
  )
    errors.push({
      field: "rooted_count",
      message: t("cuttingDetails.rootedCountExceedsStart"),
    });
  if (started && ended && lastDay(ended) < firstDay(started))
    errors.push({
      field: "ended_on",
      message: t("cuttingDetails.endDatePrecedesStart"),
    });
  return errors;
}

/** Comparable ends of the period a partial date covers. */
const dayNumber = (year: number, month: number, day: number) =>
  year * 10_000 + month * 100 + day;
const firstDay = (date: PartialDate) =>
  dayNumber(date.year, date.month ?? 1, date.day ?? 1);
const lastDay = (date: PartialDate) =>
  dayNumber(date.year, date.month ?? 12, date.day ?? 31);
