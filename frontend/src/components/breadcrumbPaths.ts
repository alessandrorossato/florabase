import type { MouseEventHandler } from "react";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
const t = getT(componentsCatalog);

export interface BreadcrumbItem {
  label: string;
  href?: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
}
export const breadcrumbGroups = new Set([
  t("breadcrumbPaths.collection"),
  t("breadcrumbPaths.activity"),
  t("breadcrumbPaths.explore"),
  t("breadcrumbPaths.sourcing"),
  t("breadcrumbPaths.reference"),
  t("breadcrumbPaths.tools"),
  t("breadcrumbPaths.application"),
  t("breadcrumbPaths.settings"),
]);

/** Root workspaces share the same group/current-page convention; record/task paths own theirs. */
export function workspaceBreadcrumbs(
  title: string,
  group: string,
  hash: string,
): BreadcrumbItem[] | null {
  const [path, query = ""] = hash.split("?", 2);
  if (
    !breadcrumbGroups.has(group) ||
    path.replace(/^#/, "").split("/").filter(Boolean).length !== 1 ||
    new URLSearchParams(query).has("action")
  )
    return null;
  return [{ label: group, href: workspaceHomeHref(group) }, { label: title }];
}

/** A workspace group with its own home page links there (#/collection …). */
export function workspaceHomeHref(group: string): string | undefined {
  return [
    t("breadcrumbPaths.collection"),
    t("breadcrumbPaths.activity"),
    t("breadcrumbPaths.explore"),
    t("breadcrumbPaths.sourcing"),
  ].includes(group)
    ? `#/${group.toLowerCase()}`
    : undefined;
}
