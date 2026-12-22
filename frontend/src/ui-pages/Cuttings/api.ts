import type { components } from "../../api/schema";
import type { FormErrorSpec } from "../../components/form/formErrors";
import {
  ApiError,
  isExpectedAuthCancellation,
  requestJson,
  type ProtectedRequestCapability,
} from "../../auth/api";
import { useAuth } from "../../auth/context";
import { useEffect, useState } from "react";
import { getT } from "../../i18n";
import { cuttingsCatalog } from "../../i18n/catalogs/cuttings";
import { formatNumber } from "../../i18n/format";
const t = getT(cuttingsCatalog);

type Schema = components["schemas"];
export type Lot = Schema["VegetativeLotResponse"];
export type LotDetail = Schema["VegetativeLotDetail"];
export type AttemptListItem = Schema["PropagationAttemptListItem"];
export type Attempt = Schema["PropagationAttemptResponse"];
export type AttemptDetail = Schema["PropagationAttemptDetail"];
export type AttemptSummary = Schema["CuttingPropagationSummary"];
export type ReceiptEligibility = Schema["PropagationReversalEligibility"];
export type CuttingQuantity = Schema["CuttingQuantity"];
export type LotWrite = Schema["VegetativeLotCreate"];
export type AttemptWrite = Schema["AttemptCreate"];
export type RootingObservation = Schema["RootingObservationResponse"];
export const lots = "/api/v1/vegetative-lots";
export const attempts = "/api/v1/propagation-attempts";

export function deleteVegetativeLot(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(`${lots}/${encodeURIComponent(id)}`, {
    capability,
    method: "DELETE",
    headers: { "X-CSRF-Token": csrfToken },
  });
}

type Resource<T> =
  | { state: "loading" }
  | { state: "ready"; value: T; failures?: number }
  | { state: "error"; error: unknown };

/**
 * With `keepOnRefresh` a re-read of the same path keeps the last value, also when it fails.
 * Leave it off where an old answer must not be used, such as an undo check.
 */
export function useCuttingData<T>(path: string, keepOnRefresh = false) {
  const { state, capability, sessionExpired } = useAuth();
  const authorized =
    state.status === "authenticated" && capability.isAuthorized();
  const [version, setVersion] = useState(0);
  const key = `${path}:${String(version)}`;
  const [result, setResult] = useState<{
    key: string;
    path: string;
    data: Resource<T>;
  }>();
  useEffect(() => {
    if (!path || !authorized) return;
    const controller = new AbortController();
    void requestJson<T>(path, { capability, signal: controller.signal }).then(
      (value) => {
        if (!controller.signal.aborted)
          setResult({ key, path, data: { state: "ready", value } });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else
          setResult((previous) =>
            keepOnRefresh &&
            previous?.path === path &&
            previous.data.state === "ready" &&
            !(error instanceof ApiError && error.status === 404)
              ? {
                  key,
                  path,
                  data: {
                    ...previous.data,
                    failures: (previous.data.failures ?? 0) + 1,
                  },
                }
              : { key, path, data: { state: "error", error } },
          );
      },
    );
    return () => {
      controller.abort();
    };
  }, [authorized, capability, keepOnRefresh, key, path, sessionExpired]);
  const data: Resource<T> =
    result && (result.key === key || (keepOnRefresh && result.path === path))
      ? result.data
      : { state: "loading" };
  return [
    data,
    () => {
      setVersion((current) => current + 1);
    },
  ] as const;
}

export function useSaveCutting(token: string) {
  const { capability, sessionExpired } = useAuth();
  return async function saveCutting<T>(
    path: string,
    body: object,
    method = "POST",
  ): Promise<T> {
    try {
      return await requestJson<T>(path, {
        capability,
        method,
        headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
        body: JSON.stringify(body),
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) sessionExpired();
      throw error;
    }
  };
}

/** Codes that name a location are added by the forms with a single one. */
export const cuttingErrorSpec: FormErrorSpec = {
  aliases: {
    vegetative_lot: "",
    mother_plant_id: "mother",
    mother_plant_group_id: "mother",
    "vegetative_lot.mother_plant_id": "mother",
    "vegetative_lot.mother_plant_group_id": "mother",
  },
  codes: {
    botanical_identity_not_found: "botanical_identity_id",
    mother_not_found: "mother",
    historical_mother: "mother",
    supplier_not_found: "supplier_id",
    order_not_found: "order_id",
    order_supplier_mismatch: "order_id",
    geographic_place_not_found: "material_provenance_place_id",
    provenance_site_not_found: "provenance_site_id",
    accession_number_taken: "acquisition.accession_number",
    accession_allocation_failed: "acquisition.accession_number",
    attempt_quantity_required: "propagation_attempt.quantity",
    exact_stock_requires_exact_use: "propagation_attempt.quantity",
    insufficient_stock: "propagation_attempt.quantity",
    use_all_quantity_mismatch: "propagation_attempt.quantity",
    approximate_remainder_required: "source_adjustment.resulting_quantity",
    unknown_stock: "source_adjustment.resulting_quantity",
    rooted_count_exceeded: "quantity",
  },
  fallback: t("api.florabaseCouldNotCompleteThe"),
};

export function withCodes(codes: Record<string, string>): FormErrorSpec {
  return {
    ...cuttingErrorSpec,
    codes: { ...cuttingErrorSpec.codes, ...codes },
  };
}

export const oneLocation = {
  location_not_found: "location_id",
  location_scope_not_supported: "location_id",
};

export function cuttingError(error: unknown): string {
  if (error instanceof ApiError) {
    const body = error.body as
      { detail?: { message?: string } | { msg?: string }[] } | undefined;
    const detail = body?.detail;
    if (Array.isArray(detail)) {
      const messages = detail.map((item) => item.msg).filter(Boolean);
      if (messages.length) return messages.join(" ");
    } else if (detail?.message) return detail.message;
    if (error.status === 404) return t("api.theRequestedCuttingRecordCould");
  }
  return t("api.florabaseCouldNotCompleteThe");
}

export const materialLabels = {
  stem_cutting: t("api.stemCutting"),
  leaf_cutting: t("api.leafCutting"),
  root_cutting: t("api.rootCutting"),
} as const;

export const sourceLabels = {
  collection_produced: t("api.fromTheCollection"),
  purchased: t("api.purchased"),
  gift_exchange: t("api.giftOrExchange"),
  self_collected: "Self-collected",
  other: t("api.other"),
  unknown: t("api.unknown"),
} as const;

export function countLabel(count?: CuttingQuantity | null) {
  return count
    ? `${count.is_approximate ? t("api.about") : ""}${String(count.value)}`
    : t("api.unknown");
}

export function rootingLabel(attempt: Attempt) {
  if (attempt.rooted_count == null)
    return attempt.lifecycle === "active"
      ? t("api.rootingPending")
      : t("api.rootedCountUnrecorded");
  const count = `${String(attempt.rooted_count)} rooted`;
  if (!attempt.quantity) return t("api.startingCountUnknown", { count });
  return `${count} of ${countLabel(attempt.quantity).toLowerCase()}${
    attempt.rooting_rate_percent == null
      ? ""
      : ` (${formatNumber(attempt.rooting_rate_percent, { maximumFractionDigits: 1 }, "device")}%)`
  }`;
}
