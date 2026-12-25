import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";

export type IdentityAbout = components["schemas"]["IdentityAboutResponse"];
export type SpeciesArticle = components["schemas"]["SpeciesArticleResponse"];
export type LineageTaxon = components["schemas"]["LineageTaxonResponse"];
export type ArticleGroup = components["schemas"]["ArticleGroupResponse"];
export type ArticleSection = components["schemas"]["ArticleSectionResponse"];

const aboutPath = (id: string) =>
  `/api/v1/botanical-identities/${encodeURIComponent(id)}/about`;

export function getIdentityAbout(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<IdentityAbout> {
  return requestJson(aboutPath(id), { capability, signal });
}

export function putIdentityNotes(
  id: string,
  text: string,
  expectedUpdatedAt: string | null,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentityAbout> {
  return requestJson(`${aboutPath(id)}/notes`, {
    capability,
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify({ text, expected_updated_at: expectedUpdatedAt }),
  });
}

/** Every saved article, the one to open first in front. */
export function articlesOf(about: IdentityAbout): SpeciesArticle[] {
  return about.article ? [about.article, ...about.other_articles] : [];
}

/** Reads another article; null goes back to the one Wikidata names in that language. */
export function putIdentityArticle(
  id: string,
  language: string,
  article: string | null,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentityAbout> {
  return requestJson(`${aboutPath(id)}/article`, {
    capability,
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify({ language, article }),
  });
}
