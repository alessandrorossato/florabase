import { useState } from "react";

import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { getT } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import { putIdentityArticle, type IdentityAbout } from "./aboutApi";

const t = getT(identityAboutCatalog);

function codeOf(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const body = error.body as { detail?: { code?: string } } | undefined;
  return body?.detail?.code;
}

function reason(error: unknown): string {
  switch (codeOf(error)) {
    case "article_not_found":
      return t("choice.notFound");
    case "disambiguation_page":
      return t("choice.disambiguation");
    case "article_title_invalid":
      return t("choice.titleInvalid");
    case "article_address_invalid":
      return t("choice.addressInvalid");
    case "article_language_not_configured":
      return t("choice.languageNotConfigured");
    case "online_disabled":
      return t("check.turnedOff");
    case "rate_limited":
      return t("choice.busy");
    default:
      return t("choice.failed");
  }
}

/** Asks the server for another article. The answer comes at once, not from the queue. */
export function useArticleChoice(
  identityId: string,
  csrfToken: string,
  onChosen: (about: IdentityAbout, language: string | null) => void,
) {
  const { capability, sessionExpired } = useAuth();
  // The language being fetched.
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Without `article`, the one Wikidata names. Resolves to whether it was saved. */
  async function choose(
    language: string,
    article: string | null,
  ): Promise<boolean> {
    if (pending) return false;
    setPending(language);
    setError(null);
    try {
      const about = await putIdentityArticle(
        identityId,
        language,
        article,
        csrfToken,
        capability,
      );
      // An address can name another language than the one asked for: then the page finds it.
      onChosen(about, article === null ? language : null);
      return true;
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return false;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else setError(reason(failure));
      return false;
    } finally {
      setPending(null);
    }
  }

  return { choose, pending, error, setError };
}
