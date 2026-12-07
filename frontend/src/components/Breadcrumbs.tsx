import "./breadcrumbs.css";
import { breadcrumbGroups, type BreadcrumbItem } from "./breadcrumbPaths";
export type { BreadcrumbItem };
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
const t = getT(componentsCatalog);

/** Group labels have no landing route; never send a group crumb to Dashboard. */
export function Breadcrumbs({ items }: { items: BreadcrumbItem[] }) {
  const first = items[0]?.label ?? "";
  const group = [
    t("breadcrumbs.botanicalIdentities"),
    t("breadcrumbs.media"),
  ].includes(first)
    ? t("breadcrumbs.explore")
    : [t("breadcrumbs.harvests"), t("breadcrumbs.locations")].includes(first)
      ? t("breadcrumbs.collection")
      : null;
  const path = group ? [{ label: group }, ...items] : items;
  return (
    <nav aria-label={t("breadcrumbs.breadcrumb")} className="breadcrumbs">
      <ol>
        {path.map((item, index) => {
          const href =
            breadcrumbGroups.has(item.label) && item.href === "#/dashboard"
              ? undefined
              : item.href;
          return (
            <li
              key={`${item.label}:${String(index)}`}
              aria-current={
                index === path.length - 1 && !href ? "page" : undefined
              }
            >
              {href ? (
                <a href={href} onClick={item.onClick}>
                  {item.label}
                </a>
              ) : (
                item.label
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
