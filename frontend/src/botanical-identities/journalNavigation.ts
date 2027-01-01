import { identitySection } from "./identitySections";

export function currentHashParams(): { base: string; params: URLSearchParams } {
  const hash = window.location.hash || "";
  const queryIndex = hash.indexOf("?");
  const base = queryIndex >= 0 ? hash.slice(0, queryIndex) : hash;
  const params = new URLSearchParams(
    queryIndex >= 0 ? hash.slice(queryIndex + 1) : "",
  );
  return { base, params };
}

export function isJournalRoute(identityId: string): boolean {
  const { base, params } = currentHashParams();
  return (
    base === `#/identities/${identityId}` &&
    identitySection(params.get("tab") ?? undefined) === "activity"
  );
}

/** Forgets the saved position, so that a later, unrelated return does not use it again. */
export function forgetJournalReturn(): void {
  const state = { ...(window.history.state as Record<string, unknown>) };
  delete state.identityJournalReturn;
  window.history.replaceState(state, "", window.location.hash);
}

export function journalReturnTop(identityId: string): number | null {
  const state: unknown = window.history.state;
  if (
    !isJournalRoute(identityId) ||
    !state ||
    typeof state !== "object" ||
    !("identityJournalReturn" in state)
  )
    return null;
  const position = state.identityJournalReturn;
  if (
    !position ||
    typeof position !== "object" ||
    !("hash" in position) ||
    position.hash !== window.location.hash ||
    !("top" in position) ||
    typeof position.top !== "number" ||
    !Number.isFinite(position.top) ||
    position.top <= 0
  )
    return null;
  return position.top;
}
