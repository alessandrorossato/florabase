import { getT } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import type { ArticleGroup } from "./aboutApi";

const t = getT(identityAboutCatalog);

export const ABOUT_START = "about-start";
export const ABOUT_EMPTY = "about-empty";
export const ABOUT_LINEAGE = "about-lineage";

export function groupAnchor(key: ArticleGroup["key"]): string {
  return `about-${key}`;
}

export function groupTitle(key: ArticleGroup["key"]): string {
  switch (key) {
    case "history":
      return t("group.history");
    case "uses":
      return t("group.uses");
    case "features":
      return t("group.features");
    case "description":
      return t("group.description");
    case "cultivation":
      return t("group.cultivation");
    case "distribution":
      return t("group.distribution");
    case "taxonomy":
      return t("group.taxonomy");
    case "more":
      return t("group.more");
  }
}
