import { ApiError, isExpectedAuthCancellation } from "../../auth/api";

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

/** Longest wait a try can have asked for, with some room. */
const LONGEST_WAIT_MS = 2 * MAX_BACKOFF_MS;

/** Later than any try can have asked for: the clock was set back, and the wait is over. */
export function nextAttemptMs(
  nextAttemptAt: string | null,
  now = Date.now(),
): number {
  const at = nextAttemptAt === null ? Number.NaN : Date.parse(nextAttemptAt);
  return Number.isNaN(at) || at - now > LONGEST_WAIT_MS ? now : at;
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
