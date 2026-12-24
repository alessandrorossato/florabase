import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";

export type IdentityAbout = components["schemas"]["IdentityAboutResponse"];
export type SpeciesArticle = components["schemas"]["SpeciesArticleResponse"];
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
