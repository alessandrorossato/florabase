import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  isExpectedAuthCancellation,
  type ProtectedRequestCapability,
} from "../auth/api";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import {
  getBotanicalIdentityUsage,
  type BotanicalIdentityUsageResponse,
  type IdentityUsageGroup,
} from "./api";
import { usageDispositionBadge, usageKindLabel } from "./identityUsageLabels";
import "./identity-usage.css";

const t = getT(botanicalIdentitiesCatalog);

export function IdentityUsageGroupList({
  groups,
  onNavigate,
}: {
  groups: readonly IdentityUsageGroup[];
  onNavigate?: () => void;
}) {
  return (
    <div className="identity-usage-section__body">
      {groups.map((group) => {
        const items = group.items ?? [];
        return (
          <div
            key={group.kind}
            className="identity-usage-group"
            data-usage-kind={group.kind}
            data-usage-category={group.category}
          >
            <div className="identity-usage-group__header">
              <span>{usageKindLabel(group.kind)}</span>
              <span className="identity-usage-group__count">
                ({group.count})
              </span>
              <span className="identity-usage-group__badge">
                {usageDispositionBadge(group.disposition)}
              </span>
            </div>
            {items.length > 0 && (
              <ul className="identity-usage-group__items">
                {items.map((item) => (
                  <li key={`${group.kind}-${item.id}`}>
                    {item.link_path ? (
                      <a
                        href={item.link_path}
                        onClick={() => {
                          onNavigate?.();
                        }}
                      >
                        {item.display_label}
                      </a>
                    ) : (
                      item.display_label
                    )}
                  </li>
                ))}
                {group.truncated && (
                  <li className="identity-usage-section__meta">
                    {t("identityUsage.moreItems", {
                      count: group.count - items.length,
                    })}
                  </li>
                )}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

type UsageLoadState =
  | { status: "loading"; key: string }
  | { status: "error"; key: string }
  | { status: "ready"; key: string; usage: BotanicalIdentityUsageResponse };

export function IdentityUsageSection({
  identityId,
  capability,
  onSessionExpired,
  refreshKey = 0,
}: {
  identityId: string;
  capability: ProtectedRequestCapability;
  onSessionExpired: () => void;
  refreshKey?: number;
}) {
  const [reloadTick, setReloadTick] = useState(0);
  const requestKey = `${identityId}:${String(refreshKey)}:${String(reloadTick)}`;
  const [state, setState] = useState<UsageLoadState>({
    status: "loading",
    key: requestKey,
  });

  const retry = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    getBotanicalIdentityUsage(identityId, capability, controller.signal)
      .then((usage) => {
        if (!controller.signal.aborted) {
          setState({ status: "ready", key: requestKey, usage });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error)) {
          return;
        }
        if (error instanceof ApiError && error.status === 401) {
          onSessionExpired();
          return;
        }
        setState({ status: "error", key: requestKey });
      });
    return () => {
      controller.abort();
    };
  }, [identityId, capability, onSessionExpired, requestKey]);

  const effectiveState: UsageLoadState =
    state.key === requestKey ? state : { status: "loading", key: requestKey };
  const groups =
    effectiveState.status === "ready"
      ? (effectiveState.usage.groups ?? [])
      : [];
  const totalCount = groups.reduce((sum, group) => sum + group.count, 0);
  const hasUsage = effectiveState.status === "ready" && groups.length > 0;

  return (
    <section
      className="identity-usage-section"
      aria-labelledby="identity-usage-heading"
    >
      <details
        key={`${identityId}-${effectiveState.status}-${hasUsage ? "used" : "unused"}`}
        className="identity-usage-section__disclosure"
        open={effectiveState.status !== "ready" || hasUsage}
      >
        <summary
          id="identity-usage-heading"
          className="identity-usage-section__summary"
        >
          <span>{t("identityUsage.heading")}</span>
          <span className="identity-usage-section__meta">
            {effectiveState.status === "loading" && t("identityUsage.loading")}
            {effectiveState.status === "error" && t("identityUsage.loadError")}
            {effectiveState.status === "ready" &&
              (hasUsage
                ? t("identityUsage.usedSummary", { count: totalCount })
                : t("identityUsage.unusedSummary"))}
          </span>
        </summary>

        {effectiveState.status === "error" && (
          <div className="identity-usage-section__body">
            <p className="notice notice--error" role="alert">
              {t("identityUsage.loadError")}
            </p>
            <div>
              <button
                type="button"
                className="button--secondary"
                onClick={retry}
              >
                {t("identityUsage.retry")}
              </button>
            </div>
          </div>
        )}

        {effectiveState.status === "ready" && !hasUsage && (
          <p className="identity-usage-section__meta identity-usage-section__body">
            {t("identityUsage.unusedSummary")}
          </p>
        )}

        {effectiveState.status === "ready" && hasUsage && (
          <IdentityUsageGroupList groups={groups} />
        )}
      </details>
    </section>
  );
}
