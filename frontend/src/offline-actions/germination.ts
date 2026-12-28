import type { ApiError } from "../auth/api";
import type {
  ActionOutboxEntry,
  OutboxLastError,
} from "../field-capture/outbox/types";
import { formatPartialDate } from "../events/eventData";
import { getT } from "../i18n";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import type { GerminationAddAction } from "./api";
import { dayOf } from "./describe";

const t = getT(offlineActionsCatalog);

/** The largest count the server can keep. */
export const MAX_GERMINATION_COUNT = 2_147_483_647;

/** What the server says with a refused count, so that it can be explained without asking again. */
export interface GerminationRefusal {
  /** The count of that day on the server; null when it is no longer there. */
  readonly existingCount?: number | null;
  readonly sowingDate?: string;
  readonly exactSeedCount?: number;
  readonly countedBefore?: number;
}

export function germinationRefusal(
  error: ApiError,
): GerminationRefusal | undefined {
  if (typeof error.body !== "object" || error.body === null) return undefined;
  const { detail } = error.body as { detail?: unknown };
  if (typeof detail !== "object" || detail === null) return undefined;
  const said = detail as Record<string, unknown>;
  const existing = said.existing_count;
  return {
    ...(typeof existing === "number" || existing === null
      ? { existingCount: existing }
      : {}),
    ...(typeof said.sowing_date === "string"
      ? { sowingDate: said.sowing_date }
      : {}),
    ...(typeof said.exact_seed_count === "number"
      ? { exactSeedCount: said.exact_seed_count }
      : {}),
    ...(typeof said.observed_cumulative_count === "number"
      ? { countedBefore: said.observed_cumulative_count }
      : {}),
  };
}

/** The refusal with its limit in it, or undefined when the server did not say the limit. */
export function germinationLimitText(
  code: string | null,
  refusal: GerminationRefusal | undefined,
): string | undefined {
  if (code === "observation_before_sowing" && refusal?.sowingDate)
    return t("queue.observationBeforeSowingDate", {
      date: formatPartialDate(dayOf(refusal.sowingDate)),
    });
  if (
    code === "observations_exceed_seeds" &&
    refusal?.exactSeedCount !== undefined &&
    refusal.countedBefore !== undefined
  )
    return t("queue.observationsExceedSeedsBy", {
      sown: refusal.exactSeedCount,
      counted: refusal.countedBefore,
      left: Math.max(0, refusal.exactSeedCount - refusal.countedBefore),
    });
  return undefined;
}

/** What is wrong with a count before it is saved, or null. */
export function germinationInputError(
  observedOn: string,
  count: string,
): "incomplete" | "too-large" | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(observedOn) || !/^(0|[1-9]\d*)$/.test(count))
    return "incomplete";
  return Number(count) > MAX_GERMINATION_COUNT ? "too-large" : null;
}

/**
 * The count of that day which is on the server, when the person has to choose between it and their
 * own; null when it was deleted meanwhile, undefined when there is nothing to choose.
 */
export function countToDecide(
  error: OutboxLastError | null,
): number | null | undefined {
  return error?.code === "observation_date_exists" ||
    error?.code === "observation_changed"
    ? error.germination?.existingCount
    : undefined;
}

/** The same count, to be added to the number the person has just seen, or on its own if it is gone. */
export function addedTo(
  action: GerminationAddAction,
  existingCount: number | null,
): GerminationAddAction {
  return { ...action, expected_existing_count: existingCount };
}

/** Another day has another count: what the person agreed to add to is only true for the first. */
export function correctedCount(
  action: GerminationAddAction,
  observedOn: string,
  count: number,
): GerminationAddAction {
  return {
    ...action,
    observed_on: observedOn,
    newly_germinated_count: count,
    expected_existing_count:
      observedOn === action.observed_on ? action.expected_existing_count : null,
  };
}

export interface WaitingCount {
  readonly id: string;
  readonly status: ActionOutboxEntry["status"];
  readonly action: GerminationAddAction;
}
