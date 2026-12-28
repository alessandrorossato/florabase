import { getT } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import type { ArticleGroup, ContentsEntry, ReadableArticle } from "./types";

const t = getT(identityAboutCatalog);

export const ARTICLE_START = "about-start";
export const ARTICLE_EMPTY = "about-empty";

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

export function articleContentsOf(
  article: ReadableArticle,
  extra: ContentsEntry[] = [],
): ContentsEntry[] {
  return [
    { id: ARTICLE_START, label: t("contents.introduction") },
    ...article.groups.map((group) => ({
      id: groupAnchor(group.key),
      label: groupTitle(group.key),
    })),
    ...extra,
  ];
}

/** The router owns the address hash, so in-page jumps scroll directly. */
export function scrollToSection(id: string): HTMLElement | null {
  const target = document.getElementById(id);
  if (typeof target?.scrollIntoView === "function")
    target.scrollIntoView({ block: "start" });
  return target;
}
