import {
  ApiError,
  isExpectedAuthCancellation,
  type ProtectedRequestCapability,
} from "../../auth/api";
import { getT } from "../../i18n";
import { fieldCaptureCatalog } from "../../i18n/catalogs/fieldCapture";
import {
  hasServerCapability,
  type ServerCapabilityName,
} from "../../mobile/capabilities";
import {
  attachFieldCapturePhoto,
  createFieldCapture,
  createFieldCaptureDraft,
  uploadFieldCaptureDraftPhoto,
  type FieldCaptureMaterial,
} from "../api";
import {
  getOutboxPhotoBlob,
  listOutboxEntries,
  pruneSentEntriesForScope,
  recoverStuckSendingEntries,
  updateOutboxEntry,
} from "./db";
import { notifyOutboxChanged, withOutboxSenderLock } from "./lock";
import {
  makeScopeKey,
  normalizeServerUrl,
  type CaptureOutboxEntry,
  type DraftOutboxEntry,
  type OutboxEntry,
  type OutboxLastError,
  type OutboxScope,
} from "./types";

const t = getT(fieldCaptureCatalog);

export const CREATE_TIMEOUT_MS = 15_000;
export const PHOTO_TIMEOUT_MS = 60_000;
export const BASE_BACKOFF_MS = 30_000;
export const MAX_BACKOFF_MS = 30 * 60 * 1000;
export const TAXONOMY_UNAVAILABLE_ESCALATION_MS = 24 * 60 * 60 * 1000;

export interface TimeoutSignalHandle {
  signal: AbortSignal;
  didTimeout: () => boolean;
  cleanup: () => void;
}

export function createTimeoutSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): TimeoutSignalHandle {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("Request timed out", "TimeoutError"));
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      globalThis.clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

export function isNetworkOrTimeoutFailure(
  error: unknown,
  timedOut = false,
): boolean {
  if (timedOut) return true;
  if (error instanceof ApiError) return false;
  if (isExpectedAuthCancellation(error)) return false;
  if (error instanceof TypeError) return true;
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return true;
  }
  return false;
}

export function computeBackoffMs(
  attempts: number,
  random: () => number = Math.random,
): number {
  const exponent = Math.max(0, attempts - 1);
  const raw = Math.min(BASE_BACKOFF_MS * 2 ** exponent, MAX_BACKOFF_MS);
  const jitter = 0.8 + random() * 0.4;
  return Math.round(raw * jitter);
}

export function extractApiDetail(failure: unknown): {
  code: string | null;
  message: string | null;
} {
  if (!(failure instanceof ApiError)) {
    return { code: null, message: null };
  }
  const detail = (failure.body as { detail?: unknown } | undefined)?.detail;
  if (detail && typeof detail === "object" && !Array.isArray(detail)) {
    const code =
      "code" in detail &&
      typeof (detail as { code?: unknown }).code === "string"
        ? (detail as { code: string }).code || null
        : null;
    const message =
      "message" in detail &&
      typeof (detail as { message?: unknown }).message === "string"
        ? (detail as { message: string }).message || null
        : null;
    return { code, message };
  }
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { msg?: unknown } | undefined;
    if (first && typeof first.msg === "string" && first.msg.trim() !== "") {
      return { code: "validation_error", message: first.msg };
    }
  }
  return { code: null, message: null };
}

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

      for (const initialEntry of entries) {
        if (options.onlyEntryId && initialEntry.id !== options.onlyEntryId) {
          continue;
        }
        if (
          initialEntry.status !== "pending" &&
          initialEntry.status !== "photo_pending"
        ) {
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

        const nowMs = now();
        if (
          !options.ignoreBackoff &&
          initialEntry.nextAttemptAt !== null &&
          Date.parse(initialEntry.nextAttemptAt) > nowMs
        ) {
          continue;
        }

        const requiredCap: ServerCapabilityName =
          initialEntry.kind === "capture"
            ? captureAdapter.requiredCapability
            : draftAdapter.requiredCapability;
        if (!checkCap(requiredCap)) {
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

        let current: OutboxEntry = initialEntry;
        await renewLease();

        // Step 1: Create capture or draft (skipped if remoteId is already stored).
        if (!current.remoteId) {
          const sendingEntry: OutboxEntry = {
            ...current,
            status: "sending",
            updatedAt: new Date(now()).toISOString(),
          };
          await updateOutboxEntry(sendingEntry);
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
            const updated: OutboxEntry =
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

          const sendingPhoto: OutboxEntry = {
            ...current,
            status: "sending",
            updatedAt: new Date(now()).toISOString(),
          };
          await updateOutboxEntry(sendingPhoto);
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
