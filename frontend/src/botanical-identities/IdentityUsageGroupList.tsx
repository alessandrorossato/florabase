import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import type { IdentityUsageGroup } from "./api";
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
