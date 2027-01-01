import { ApiError } from "../auth/api";
export const WFO_UNAVAILABLE_CODES = [
  "taxonomy_unavailable",
  "taxonomy_preparing",
] as const;

export function wfoUnavailable(
  error: unknown,
): { preparing: boolean; requestId: string | null } | null {
  if (!(error instanceof ApiError) || error.status !== 503) return null;
  const body = error.body as { detail?: { code?: unknown } } | null;
  const code = body?.detail?.code;
  if (code !== "taxonomy_unavailable" && code !== "taxonomy_preparing")
    return null;
  return {
    preparing: code === "taxonomy_preparing",
    requestId: error.requestId,
  };
}
