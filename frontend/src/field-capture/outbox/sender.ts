import {
  ApiError,
  isExpectedAuthCancellation,
  type ProtectedRequestCapability,
} from "../../auth/api";
import { getT } from "../../i18n";
import { fieldCaptureCatalog } from "../../i18n/catalogs/fieldCapture";
import { offlineActionsCatalog } from "../../i18n/catalogs/offlineActions";
import {
  hasServerCapability,
  type ServerCapabilityName,
} from "../../mobile/capabilities";
import { requiredCapabilityForAction } from "../../offline-actions/api";
import {
  dependentLaterMoves,
  unsettledMoveKeys,
} from "../../offline-actions/moveOrder";
import {
  attachFieldCapturePhoto,
  createFieldCapture,
  createFieldCaptureDraft,
  uploadFieldCaptureDraftPhoto,
  type FieldCaptureMaterial,
} from "../api";
import {
  claimOutboxEntry,
  getOutboxEntry,
  getOutboxPhotoBlob,
  listOutboxEntries,
  pruneSentEntriesForScope,
  recoverStuckSendingEntries,
  updateOutboxEntry,
} from "./db";
import {
  CREATE_TIMEOUT_MS,
  PHOTO_TIMEOUT_MS,
  TAXONOMY_UNAVAILABLE_ESCALATION_MS,
  computeBackoffMs,
  createTimeoutSignal,
  extractApiDetail,
  nextAttemptMs,
} from "./failures";
import { sendQueuedAction } from "../../offline-actions/send";
import { notifyOutboxChanged, withOutboxSenderLock } from "./lock";
import {
  makeScopeKey,
  normalizeServerUrl,
  type ActionOutboxEntry,
  type CaptureOutboxEntry,
  type DraftOutboxEntry,
  type OutboxEntry,
  type OutboxLastError,
  type OutboxScope,
} from "./types";

const t = getT(fieldCaptureCatalog);
const tOffline = getT(offlineActionsCatalog);

interface Step1Result {
  remoteId: string;
  remoteRecordKind?: FieldCaptureMaterial;
  remoteRecordId?: string;
}

interface OutboxKindAdapter<T extends OutboxEntry> {
  requiredCapability: ServerCapabilityName;
  create: (
    entry: T,
    csrfToken: string,
    capability: ProtectedRequestCapability,
    signal: AbortSignal,
  ) => Promise<Step1Result>;
  uploadPhoto: (
    entry: T,
    file: File,
    csrfToken: string,
    capability: ProtectedRequestCapability,
    signal: AbortSignal,
  ) => Promise<void>;
  classifyPhotoApiError: (error: ApiError) => OutboxLastError | null;
}

function defaultServerMessage(
  error: ApiError,
  fallback: string,
): { code: string | null; message: string } {
  const { code, message } = extractApiDetail(error);
  return { code, message: message ?? fallback };
}

const captureAdapter: OutboxKindAdapter<CaptureOutboxEntry> = {
  requiredCapability: "field-capture",
  async create(entry, csrfToken, capability, signal) {
    const result = await createFieldCapture(
      entry.payload,
      entry.idempotencyKey,
      csrfToken,
      capability,
      signal,
    );
    return {
      remoteId: result.capture_id,
      remoteRecordKind: result.record_kind,
      remoteRecordId: result.record_id,
    };
  },
  async uploadPhoto(entry, file, csrfToken, capability, signal) {
    if (!entry.remoteId) {
      throw new Error("Missing capture remoteId for photo upload.");
    }
    await attachFieldCapturePhoto(
      entry.remoteId,
      file,
      csrfToken,
      capability,
      undefined,
      signal,
    );
  },
  classifyPhotoApiError(error) {
    const { code, message } = defaultServerMessage(
      error,
      "Could not upload the field capture photo.",
    );
    if (error.status === 410 || code === "capture_record_gone") {
      return {
        kind: "record_gone",
        status: error.status,
        code: code ?? "capture_record_gone",
        message:
          message ||
          "The saved record was deleted before the photo arrived, so this photo cannot be attached.",
      };
    }
    if (error.status === 404) {
      return {
        kind: "record_gone",
        status: 404,
        code: code ?? "field_capture_not_found",
        message:
          message ||
          "The saved record could not be found on the server, so this photo cannot be attached.",
      };
    }
    if (error.status === 409 || code === "capture_photo_conflict") {
      return {
        kind: "conflict",
        status: error.status,
        code: code ?? "capture_photo_conflict",
        message:
          message ||
          "A different photo is already attached to this field capture.",
      };
    }
    if (error.status === 413 || error.status === 415 || error.status === 422) {
      return {
        kind: "validation",
        status: error.status,
        code,
        message,
      };
    }
    return null;
  },
};

const draftAdapter: OutboxKindAdapter<DraftOutboxEntry> = {
  requiredCapability: "field-capture-drafts",
  async create(entry, csrfToken, capability, signal) {
    const result = await createFieldCaptureDraft(
      entry.payload,
      entry.idempotencyKey,
      csrfToken,
      capability,
      signal,
    );
    return { remoteId: result.id };
  },
  async uploadPhoto(entry, file, csrfToken, capability, signal) {
    if (!entry.remoteId) {
      throw new Error("Missing draft remoteId for photo upload.");
    }
    await uploadFieldCaptureDraftPhoto(
      entry.remoteId,
      file,
      csrfToken,
      capability,
      signal,
    );
  },
  classifyPhotoApiError(error) {
    const { code, message } = defaultServerMessage(
      error,
      "Could not upload the draft photo.",
    );
    if (
      error.status === 404 ||
      (error.status === 409 && code === "draft_not_open")
    ) {
      return {
        kind: "record_gone",
        status: error.status,
        code:
          code ??
          (error.status === 404
            ? "field_capture_draft_not_found"
            : "draft_not_open"),
        message:
          message ||
          "This draft was already completed or discarded on the server.",
      };
    }
    if (error.status === 409 || code === "capture_photo_conflict") {
      return {
        kind: "conflict",
        status: error.status,
        code: code ?? "capture_photo_conflict",
        message:
          message || "A different photo is already attached to this draft.",
      };
    }
    if (error.status === 413 || error.status === 415 || error.status === 422) {
      return {
        kind: "validation",
        status: error.status,
        code,
        message,
      };
    }
    return null;
  },
};

export interface FlushOutboxOptions {
  scope: OutboxScope;
  csrfToken: string;
  capability: ProtectedRequestCapability;
  onUnauthorized: () => void;
  /** Manual Send now / Retry ignores backoff timers. */
  ignoreBackoff?: boolean;
  /** Optional single entry id for per-item Retry. */
  onlyEntryId?: string;
  /** Optional override for capability checks in tests. */
  checkCapability?: (name: ServerCapabilityName) => boolean;
  now?: () => number;
  random?: () => number;
  forceLockFallback?: boolean;
  onProgress?: () => void;
}

export interface FlushOutboxResult {
  acquiredLock: boolean;
  sentCount: number;
  pausedForAuth: boolean;
  stoppedOnNetwork: boolean;
}

function classifyStep1ApiError(error: ApiError): OutboxLastError | null {
  const { code, message } = defaultServerMessage(
    error,
    "Florabase could not accept this capture.",
  );
  if (error.status === 409) {
    return {
      kind: "conflict",
      status: 409,
      code: code ?? "idempotency_key_conflict",
      message,
    };
  }
  if (error.status === 422 || error.status === 400) {
    return {
      kind: "validation",
      status: error.status,
      code,
      message,
    };
  }
  if (error.status === 404) {
    return {
      kind: "validation",
      status: 404,
      code: code ?? "reference_not_found",
      message,
    };
  }
  if (error.status === 403) {
    return {
      kind: "forbidden",
      status: 403,
      code,
      message,
    };
  }
  return null;
}

function isTaxonomyUnavailableError(error: ApiError): boolean {
  if (error.status !== 503) return false;
  const { code } = extractApiDetail(error);
  return code === "taxonomy_unavailable";
}

function makeFileFromBlob(
  blob: Blob,
  filename: string,
  mediaType: string,
): File {
  return new File([blob], filename, { type: mediaType });
}

/**
 * Run one locked flush pass for `(serverUrl, userId)`.
 *
 * - Recovers any `sending` rows left behind by a previous crash under the lock.
 * - Prunes expired `sent` rows (>24h or >20 per scope).
 * - Processes due `pending` and `photo_pending` entries sequentially.
 * - Re-checks `(serverUrl, userId)` scope before every HTTP request.
 */
export async function flushFieldOutbox(
  options: FlushOutboxOptions,
): Promise<FlushOutboxResult> {
  const normalizedScope: OutboxScope = {
    serverUrl: normalizeServerUrl(options.scope.serverUrl),
    userId: options.scope.userId,
  };
  const scopeKey = makeScopeKey(normalizedScope);
  const now = options.now ?? (() => Date.now());
  const random = options.random ?? Math.random;
  const checkCap = options.checkCapability ?? hasServerCapability;

  const lockResult = await withOutboxSenderLock<
    Omit<FlushOutboxResult, "acquiredLock">
  >(
    scopeKey,
    async (renewLease) => {
      const nowIso = new Date(now()).toISOString();
      await recoverStuckSendingEntries(normalizedScope, nowIso);
      await pruneSentEntriesForScope(normalizedScope, { nowMs: now() });

      const entries = await listOutboxEntries(normalizedScope);
      let sentCount = 0;
      let pausedForAuth = false;
      let stoppedOnNetwork = false;

      const emit = () => {
        notifyOutboxChanged(scopeKey);
        options.onProgress?.();
      };

      const blockedMoveRecords = new Set<string>();
      const refusedMoveRecords = new Set<string>();

      const flagDependentMoves = async (
        source: ActionOutboxEntry,
      ): Promise<void> => {
        const dependents = dependentLaterMoves(entries, source);
        let flagged = false;
        for (const dep of dependents) {
          for (const key of unsettledMoveKeys(dep)) {
            blockedMoveRecords.add(key);
            refusedMoveRecords.add(key);
          }
          if (dep.status !== "pending") continue;
          const updated = await updateOutboxEntry(
            {
              ...dep,
              status: "needs_attention",
              nextAttemptAt: null,
              updatedAt: new Date(now()).toISOString(),
              lastError: {
                kind: "conflict",
                status: null,
                code: "earlier_move_failed",
                message: tOffline("queue.earlierMoveFailed"),
              },
            },
            { onlyIf: (stored) => stored.status === "pending" },
          );
          if (updated) flagged = true;
        }
        if (flagged) emit();
      };

      for (const initialEntry of entries) {
        const entryMoveKeys = unsettledMoveKeys(initialEntry);
        if (
          initialEntry.status !== "pending" &&
          initialEntry.status !== "photo_pending"
        ) {
          for (const key of entryMoveKeys) {
            blockedMoveRecords.add(key);
            if (initialEntry.status === "needs_attention") {
              refusedMoveRecords.add(key);
            }
          }
          continue;
        }
        if (options.onlyEntryId && initialEntry.id !== options.onlyEntryId) {
          for (const key of entryMoveKeys) blockedMoveRecords.add(key);
          continue;
        }
        // Defense-in-depth scope check before every single entry.
        if (
          initialEntry.serverUrl !== normalizedScope.serverUrl ||
          initialEntry.userId !== normalizedScope.userId
        ) {
          continue;
        }
        if (!options.capability.isAuthorized() || !options.csrfToken) {
          pausedForAuth = true;
          break;
        }
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          stoppedOnNetwork = true;
          break;
        }

        if (
          entryMoveKeys.length > 0 &&
          entryMoveKeys.some((key) => blockedMoveRecords.has(key))
        ) {
          for (const key of entryMoveKeys) blockedMoveRecords.add(key);
          if (entryMoveKeys.some((key) => refusedMoveRecords.has(key))) {
            for (const key of entryMoveKeys) refusedMoveRecords.add(key);
            const updated = await updateOutboxEntry(
              {
                ...initialEntry,
                status: "needs_attention",
                nextAttemptAt: null,
                updatedAt: new Date(now()).toISOString(),
                lastError: {
                  kind: "conflict",
                  status: null,
                  code: "earlier_move_failed",
                  message: tOffline("queue.earlierMoveFailed"),
                },
              },
              { onlyIf: (stored) => stored.status === "pending" },
            );
            if (updated) emit();
          }
          continue;
        }

        const nowMs = now();
        if (
          !options.ignoreBackoff &&
          nextAttemptMs(initialEntry.nextAttemptAt, nowMs) > nowMs
        ) {
          for (const key of entryMoveKeys) blockedMoveRecords.add(key);
          continue;
        }

        const requiredCap: ServerCapabilityName =
          initialEntry.kind === "action"
            ? requiredCapabilityForAction(initialEntry.payload.action)
            : initialEntry.kind === "capture"
              ? captureAdapter.requiredCapability
              : draftAdapter.requiredCapability;
        if (!checkCap(requiredCap)) {
          for (const key of entryMoveKeys) blockedMoveRecords.add(key);
          if (initialEntry.lastError?.kind !== "capability") {
            await updateOutboxEntry({
              ...initialEntry,
              updatedAt: new Date(now()).toISOString(),
              lastError: {
                kind: "capability",
                status: null,
                code: "server_unsupported",
                message: t("fieldCaptureOutbox.serverUnsupportedHold"),
              },
            });
            emit();
          }
          continue;
        }

        await renewLease();
        if (initialEntry.kind === "action") {
          const outcome = await sendQueuedAction(initialEntry, {
            csrfToken: options.csrfToken,
            capability: options.capability,
            now,
            random,
            onProgress: emit,
          });
          if (outcome === "done") {
            sentCount += 1;
          } else if (outcome === "refused" || outcome === "attention") {
            // As it is with the answer: what did move holds nothing back.
            const stored = await getOutboxEntry(initialEntry.id);
            const refused = stored?.kind === "action" ? stored : initialEntry;
            for (const key of unsettledMoveKeys(refused)) {
              blockedMoveRecords.add(key);
              refusedMoveRecords.add(key);
            }
            await flagDependentMoves(refused);
          } else {
            for (const key of entryMoveKeys) blockedMoveRecords.add(key);
          }
          if (outcome === "signed-out") {
            pausedForAuth = true;
            options.onUnauthorized();
            break;
          }
          if (outcome === "no-connection") {
            stoppedOnNetwork = true;
            break;
          }
          continue;
        }
        let current: CaptureOutboxEntry | DraftOutboxEntry = initialEntry;

        // Step 1: Create capture or draft (skipped if remoteId is already stored).
        if (!current.remoteId) {
          const sendingEntry: CaptureOutboxEntry | DraftOutboxEntry = {
            ...current,
            status: "sending",
            updatedAt: new Date(now()).toISOString(),
          };
          if (!(await claimOutboxEntry(initialEntry, sendingEntry))) continue;
          current = sendingEntry;
          emit();

          // Re-check scope & authorization immediately before HTTP request.
          if (
            current.serverUrl !== normalizedScope.serverUrl ||
            current.userId !== normalizedScope.userId ||
            !options.capability.isAuthorized()
          ) {
            await updateOutboxEntry({
              ...current,
              status: "pending",
              updatedAt: new Date(now()).toISOString(),
            });
            pausedForAuth = true;
            emit();
            break;
          }

          const timeout = createTimeoutSignal(CREATE_TIMEOUT_MS);
          try {
            const step1 =
              current.kind === "capture"
                ? await captureAdapter.create(
                    current,
                    options.csrfToken,
                    options.capability,
                    timeout.signal,
                  )
                : await draftAdapter.create(
                    current,
                    options.csrfToken,
                    options.capability,
                    timeout.signal,
                  );

            const hasPhoto = current.photo !== undefined;
            const afterStep1Iso = new Date(now()).toISOString();
            const updated: CaptureOutboxEntry | DraftOutboxEntry =
              current.kind === "capture"
                ? {
                    ...current,
                    remoteId: step1.remoteId,
                    remoteRecordKind: step1.remoteRecordKind,
                    remoteRecordId: step1.remoteRecordId,
                    status: hasPhoto ? "photo_pending" : "sent",
                    nextAttemptAt: null,
                    taxonomyUnavailableSince: null,
                    lastError: null,
                    updatedAt: afterStep1Iso,
                  }
                : {
                    ...current,
                    remoteId: step1.remoteId,
                    status: hasPhoto ? "photo_pending" : "sent",
                    nextAttemptAt: null,
                    taxonomyUnavailableSince: null,
                    lastError: null,
                    updatedAt: afterStep1Iso,
                  };
            await updateOutboxEntry(updated, { deletePhoto: !hasPhoto });
            current = updated;
            if (!hasPhoto) {
              sentCount += 1;
            }
            emit();
          } catch (failure: unknown) {
            const failNowMs = now();
            const failNowIso = new Date(failNowMs).toISOString();

            if (
              (failure instanceof ApiError && failure.status === 401) ||
              isExpectedAuthCancellation(failure)
            ) {
              await updateOutboxEntry({
                ...current,
                status: "pending",
                updatedAt: failNowIso,
                lastError: {
                  kind: "auth",
                  status: 401,
                  code: "unauthorized",
                  message: "Sign in again to send waiting captures.",
                },
              });
              pausedForAuth = true;
              emit();
              if (failure instanceof ApiError && failure.status === 401) {
                options.onUnauthorized();
              }
              break;
            }

            if (failure instanceof ApiError) {
              // Ruling #6: 503 taxonomy_unavailable retries with backoff for 24h, then needs_attention.
              if (isTaxonomyUnavailableError(failure)) {
                const { code, message } = defaultServerMessage(
                  failure,
                  "The WFO index is not available. Edit to save without the WFO link.",
                );
                const sinceIso = current.taxonomyUnavailableSince ?? failNowIso;
                const elapsed = failNowMs - Date.parse(sinceIso);
                const nextAttempts = current.attempts + 1;
                if (elapsed >= TAXONOMY_UNAVAILABLE_ESCALATION_MS) {
                  await updateOutboxEntry({
                    ...current,
                    status: "needs_attention",
                    attempts: nextAttempts,
                    nextAttemptAt: null,
                    taxonomyUnavailableSince: sinceIso,
                    updatedAt: failNowIso,
                    lastError: {
                      kind: "taxonomy_unavailable",
                      status: 503,
                      code: code ?? "taxonomy_unavailable",
                      message,
                    },
                  });
                } else {
                  const backoff = computeBackoffMs(nextAttempts, random);
                  await updateOutboxEntry({
                    ...current,
                    status: "pending",
                    attempts: nextAttempts,
                    nextAttemptAt: new Date(failNowMs + backoff).toISOString(),
                    taxonomyUnavailableSince: sinceIso,
                    updatedAt: failNowIso,
                    lastError: {
                      kind: "taxonomy_unavailable",
                      status: 503,
                      code: code ?? "taxonomy_unavailable",
                      message,
                    },
                  });
                }
                emit();
                continue;
              }

              const terminalError = classifyStep1ApiError(failure);
              if (terminalError !== null) {
                await updateOutboxEntry({
                  ...current,
                  status: "needs_attention",
                  attempts: current.attempts + 1,
                  nextAttemptAt: null,
                  updatedAt: failNowIso,
                  lastError: terminalError,
                });
                emit();
                continue;
              }

              // Other 5xx or 429: transient backoff.
              const nextAttempts = current.attempts + 1;
              const backoff = computeBackoffMs(nextAttempts, random);
              const { code, message } = defaultServerMessage(
                failure,
                `Server returned HTTP ${String(failure.status)}.`,
              );
              await updateOutboxEntry({
                ...current,
                status: "pending",
                attempts: nextAttempts,
                nextAttemptAt: new Date(failNowMs + backoff).toISOString(),
                updatedAt: failNowIso,
                lastError: {
                  kind: "server",
                  status: failure.status,
                  code,
                  message,
                },
              });
              emit();
              continue;
            }

            // Network or timeout failure: backoff and stop this pass.
            const nextAttempts = current.attempts + 1;
            const backoff = computeBackoffMs(nextAttempts, random);
            await updateOutboxEntry({
              ...current,
              status: "pending",
              attempts: nextAttempts,
              nextAttemptAt: new Date(failNowMs + backoff).toISOString(),
              updatedAt: failNowIso,
              lastError: {
                kind: "network",
                status: null,
                code: timeout.didTimeout() ? "timeout" : "network_error",
                message: "Waiting for connection.",
              },
            });
            stoppedOnNetwork = true;
            emit();
            break;
          } finally {
            timeout.cleanup();
          }
        }

        // Step 2: Upload photo if still pending.
        if (current.status === "photo_pending" && current.photo) {
          const photoMeta = current.photo;
          await renewLease();
          const blob = await getOutboxPhotoBlob(current.id);
          if (!blob) {
            await updateOutboxEntry({
              ...current,
              status: "needs_attention",
              nextAttemptAt: null,
              updatedAt: new Date(now()).toISOString(),
              lastError: {
                kind: "validation",
                status: null,
                code: "photo_missing",
                message:
                  "The locally saved photo could not be found on this device. Discard this entry or add the photo from the record page.",
              },
            });
            emit();
            continue;
          }

          const sendingPhoto: CaptureOutboxEntry | DraftOutboxEntry = {
            ...current,
            status: "sending",
            updatedAt: new Date(now()).toISOString(),
          };
          if (!(await claimOutboxEntry(current, sendingPhoto))) continue;
          current = sendingPhoto;
          emit();

          // Re-check scope & authorization immediately before HTTP request.
          if (
            current.serverUrl !== normalizedScope.serverUrl ||
            current.userId !== normalizedScope.userId ||
            !options.capability.isAuthorized()
          ) {
            await updateOutboxEntry({
              ...current,
              status: "photo_pending",
              updatedAt: new Date(now()).toISOString(),
            });
            pausedForAuth = true;
            emit();
            break;
          }

          const file = makeFileFromBlob(
            blob,
            photoMeta.filename,
            photoMeta.mediaType,
          );
          const timeout = createTimeoutSignal(PHOTO_TIMEOUT_MS);
          try {
            if (current.kind === "capture") {
              await captureAdapter.uploadPhoto(
                current,
                file,
                options.csrfToken,
                options.capability,
                timeout.signal,
              );
            } else {
              await draftAdapter.uploadPhoto(
                current,
                file,
                options.csrfToken,
                options.capability,
                timeout.signal,
              );
            }

            await updateOutboxEntry(
              {
                ...current,
                status: "sent",
                nextAttemptAt: null,
                lastError: null,
                updatedAt: new Date(now()).toISOString(),
              },
              { deletePhoto: true },
            );
            sentCount += 1;
            emit();
          } catch (failure: unknown) {
            const failNowMs = now();
            const failNowIso = new Date(failNowMs).toISOString();

            if (
              (failure instanceof ApiError && failure.status === 401) ||
              isExpectedAuthCancellation(failure)
            ) {
              await updateOutboxEntry({
                ...current,
                status: "photo_pending",
                updatedAt: failNowIso,
                lastError: {
                  kind: "auth",
                  status: 401,
                  code: "unauthorized",
                  message: "Sign in again to upload waiting photos.",
                },
              });
              pausedForAuth = true;
              emit();
              if (failure instanceof ApiError && failure.status === 401) {
                options.onUnauthorized();
              }
              break;
            }

            if (failure instanceof ApiError) {
              const classified =
                current.kind === "capture"
                  ? captureAdapter.classifyPhotoApiError(failure)
                  : draftAdapter.classifyPhotoApiError(failure);
              if (classified !== null) {
                await updateOutboxEntry({
                  ...current,
                  status: "needs_attention",
                  attempts: current.attempts + 1,
                  nextAttemptAt: null,
                  updatedAt: failNowIso,
                  lastError: classified,
                });
                emit();
                continue;
              }

              const nextAttempts = current.attempts + 1;
              const backoff = computeBackoffMs(nextAttempts, random);
              const { code, message } = defaultServerMessage(
                failure,
                `Server returned HTTP ${String(failure.status)}.`,
              );
              await updateOutboxEntry({
                ...current,
                status: "photo_pending",
                attempts: nextAttempts,
                nextAttemptAt: new Date(failNowMs + backoff).toISOString(),
                updatedAt: failNowIso,
                lastError: {
                  kind: "server",
                  status: failure.status,
                  code,
                  message,
                },
              });
              emit();
              continue;
            }

            const nextAttempts = current.attempts + 1;
            const backoff = computeBackoffMs(nextAttempts, random);
            await updateOutboxEntry({
              ...current,
              status: "photo_pending",
              attempts: nextAttempts,
              nextAttemptAt: new Date(failNowMs + backoff).toISOString(),
              updatedAt: failNowIso,
              lastError: {
                kind: "network",
                status: null,
                code: timeout.didTimeout() ? "timeout" : "network_error",
                message: "Waiting for connection.",
              },
            });
            stoppedOnNetwork = true;
            emit();
            break;
          } finally {
            timeout.cleanup();
          }
        }
      }

      await pruneSentEntriesForScope(normalizedScope, { nowMs: now() });
      return { sentCount, pausedForAuth, stoppedOnNetwork };
    },
    { now, forceFallback: options.forceLockFallback },
  );

  if (!lockResult.acquired || !lockResult.value) {
    return {
      acquiredLock: false,
      sentCount: 0,
      pausedForAuth: false,
      stoppedOnNetwork: false,
    };
  }

  return {
    acquiredLock: true,
    ...lockResult.value,
  };
}
