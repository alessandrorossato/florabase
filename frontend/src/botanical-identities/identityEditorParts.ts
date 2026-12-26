export const identityEditorParts = [
  "identity",
  "reference",
  "native-range",
  "media",
] as const;
export type IdentityEditorPart = (typeof identityEditorParts)[number];

/** `?tab=edit&part=native-range` opens the editor at that part. */
export function editorPartFromRoute(): IdentityEditorPart {
  const query = window.location.hash.split("?")[1];
  const part = new URLSearchParams(query).get("part");
  return identityEditorParts.find((id) => id === part) ?? "identity";
}

/** `&review=wcvp` also starts the Kew name search in the native range part. */
export function wcvpReviewFromRoute(): boolean {
  const query = window.location.hash.split("?")[1];
  return new URLSearchParams(query).get("review") === "wcvp";
}
