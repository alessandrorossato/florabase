import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import {
  computeBackoffMs,
  extractApiDetail,
} from "../field-capture/outbox/failures";
import type {
  ActionOutboxEntry,
  OutboxLastError,
} from "../field-capture/outbox/types";
import { getT } from "../i18n";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import type {
  MoveActionRecord,
  OfflineAction,
  OfflineActionResult,
} from "./api";
import { germinationLimitText, germinationRefusal } from "./germination";

const t = getT(offlineActionsCatalog);

const REFUSALS: Record<string, string> = {
  record_gone: t("queue.recordGone"),
  activity_gone: t("queue.activityGone"),
  activity_cancelled: t("queue.activityCancelled"),
  activity_target_changed: t("queue.activityTargetChanged"),
  schedule_target_inactive: t("queue.activityTargetInactive"),
  nothing_to_log: t("queue.nothingToLog"),
  idempotency_key_conflict: t("queue.savedBefore"),
  target_location_gone: t("queue.targetLocationGone"),
  location_scope_not_supported: t("queue.locationScopeNotSupported"),
  move_conflict: t("queue.moveConflict"),
  nothing_to_move: t("queue.nothingToMove"),
  seed_lot_gone: t("queue.seedLotGone"),
  seed_lot_reversed: t("queue.seedLotReversed"),
  location_gone: t("queue.locationGone"),
  sowing_gone: t("queue.sowingGone"),
  observation_date_exists: t("queue.observationDateExists"),
  observation_changed: t("queue.observationChanged"),
  observation_before_sowing: t("queue.observationBeforeSowing"),
  observations_exceed_seeds: t("queue.observationsExceedSeeds"),
  value_out_of_range: t("queue.valueOutOfRange"),
};

/** The same refusal in the words of one action, where the general ones are about something else. */
const REFUSALS_OF: Partial<
  Record<OfflineAction["type"], Record<string, string>>
> = {
  sowing_create: {
    idempotency_key_conflict: t("queue.sowingSavedBefore"),
    location_scope_not_supported: t("queue.sowingLocationNotSupported"),
  },
  germination_add: {
    idempotency_key_conflict: t("queue.countSavedBefore"),
    value_out_of_range: t("queue.countTooLarge"),
  },
};

function extractMoveRecords(
  error: ApiError,
): readonly MoveActionRecord[] | undefined {
  if (typeof error.body !== "object" || error.body === null) return undefined;
  const detail = (error.body as { detail?: unknown }).detail;
  if (typeof detail !== "object" || detail === null) return undefined;
  const records = (detail as { records?: unknown }).records;
  if (!Array.isArray(records)) return undefined;
  return records as MoveActionRecord[];
}

/** What a queued action becomes once the server has answered. */
export function answered(
  entry: ActionOutboxEntry,
  result: OfflineActionResult,
  now: number,
): ActionOutboxEntry {
  const { action } = entry.payload;
  // Words the person wrote are never dropped in silence.
  const lost =
    result.entry_not_saved &&
    action.type === "schedule_complete" &&
    Boolean(action.event?.notes);
  const moveNeedsDecision =
    action.type === "move" &&
    result.outcome === "partly_applied" &&
    result.move_records.some((record) => record.status === "location_changed");
  const needsAttention = lost || moveNeedsDecision;
  return {
    ...entry,
    status: needsAttention ? "needs_attention" : "sent",
    heldUntil: null,
    result,
    remoteId: result.id,
    nextAttemptAt: null,
    updatedAt: new Date(now).toISOString(),
    lastError: lost
      ? {
          kind: "conflict",
          status: null,
          code: "entry_not_saved",
          message: t("queue.entryNotSaved"),
        }
      : moveNeedsDecision
        ? {
            kind: "conflict",
            status: null,
            code: "move_partly_applied",
            message: t("queue.movePartlyApplied"),
          }
        : null,
  };
}

/** The server refused it, and will refuse it again: the person has to decide. */
export function refusal(
  error: unknown,
  type: OfflineAction["type"],
): OutboxLastError | null {
  if (!(error instanceof ApiError)) return null;
  const { code, message } = extractApiDetail(error);
  const germination =
    type === "germination_add" ? germinationRefusal(error) : undefined;
  const known =
    code === null
      ? undefined
      : (germinationLimitText(code, germination) ??
        REFUSALS_OF[type]?.[code] ??
        REFUSALS[code]);
  const records = extractMoveRecords(error);
  const answer = (
    kind: OutboxLastError["kind"],
    fallback: string,
  ): OutboxLastError => ({
    kind,
    status: error.status,
    code,
    message: known ?? message ?? fallback,
    ...(records ? { records } : {}),
    ...(germination ? { germination } : {}),
  });
  switch (error.status) {
    case 410:
      return answer("record_gone", t("queue.recordGone"));
    case 409:
      return answer("conflict", t("queue.invalid"));
    case 400:
    case 404:
    case 413:
    case 422:
      return answer("validation", t("queue.invalid"));
    case 403:
      return answer("forbidden", t("queue.notAllowed"));
    default:
      return null;
  }
}

/**
 * Florabase itself said no, so nothing was added with this key. A gateway may refuse a second try of
 * something the server already has, and a used key says just that.
 */
export function isFinalRefusal(error: OutboxLastError | null): boolean {
  if (!error || error.code === "idempotency_key_conflict") return false;
  return (
    error.status === 422 ||
    // Answered: the activity was already done, and the words are only on this device.
    error.code === "entry_not_saved" ||
    error.code === "move_partly_applied" ||
    error.code === "earlier_move_failed" ||
    error.code === "earlier_move_discarded" ||
    (error.code !== null && error.code in REFUSALS)
  );
}

/** Refused by something that may pass, such as a gateway or a sign-in in another tab. */
export function mayTryAgain(error: OutboxLastError | null): boolean {
  return (
    error?.kind === "forbidden" ||
    (error?.kind === "validation" && error.status !== 422) ||
    error?.code === "earlier_move_discarded" ||
    error?.code === "earlier_move_failed"
  );
}

export function isSignInProblem(error: unknown): boolean {
  return (
    (error instanceof ApiError && error.status === 401) ||
    isExpectedAuthCancellation(error)
  );
}

/** It stays in the queue and is tried again later. */
export function retriedLater(
  entry: ActionOutboxEntry,
  error: unknown,
  now: number,
  random?: () => number,
): ActionOutboxEntry {
  const attempts = entry.attempts + 1;
  const updatedAt = new Date(now).toISOString();
  const waiting = {
    ...entry,
    status: "pending" as const,
    heldUntil: null,
    updatedAt,
  };
  if (isSignInProblem(error))
    return {
      ...waiting,
      lastError: {
        kind: "auth",
        status: 401,
        code: "unauthorized",
        message: t("queue.signInAgain"),
      },
    };
  return {
    ...waiting,
    attempts,
    nextAttemptAt: new Date(
      now + computeBackoffMs(attempts, random),
    ).toISOString(),
    lastError:
      error instanceof ApiError
        ? {
            kind: "server",
            status: error.status,
            code: extractApiDetail(error).code,
            message: t("queue.serverProblem"),
          }
        : {
            kind: "network",
            status: null,
            code: "network_error",
            message: t("queue.noConnection"),
          },
  };
}

/** Nothing was decided: no connection, no answer in time, or a server that is not itself. */
export function isUndecided(error: unknown, timedOut: boolean): boolean {
  if (error instanceof ApiError)
    return error.status >= 500 || error.status === 429;
  return (
    timedOut ||
    error instanceof TypeError ||
    (error instanceof DOMException && error.name === "TimeoutError")
  );
}
