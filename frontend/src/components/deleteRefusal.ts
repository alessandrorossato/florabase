import { ApiError } from "../auth/api";

export interface DeleteRefusalBlocker {
  label: string;
  href?: string;
}

export interface DeleteRefusal {
  message: string;
  blockers?: DeleteRefusalBlocker[];
}

export interface ApiConflictDetail {
  code?: string;
  message?: string;
  raw?: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Extract structured 409 conflict detail from an ApiError, if present. */
export function extractApiConflictDetail(
  error: unknown,
): ApiConflictDetail | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  if (!isRecord(error.body)) return null;
  const detail = error.body.detail;
  if (typeof detail === "string") return { message: detail };
  if (!isRecord(detail)) return null;
  return {
    code: typeof detail.code === "string" ? detail.code : undefined,
    message: typeof detail.message === "string" ? detail.message : undefined,
    raw: detail,
  };
}
