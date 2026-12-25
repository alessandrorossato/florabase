import { useCanWrite } from "../auth/useCanWrite";
import { getT, languageName } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import type { IdentityAbout, SpeciesArticle } from "./aboutApi";
import { useArticleChoice } from "./useArticleChoice";

const t = getT(identityAboutCatalog);

/** Language switch for the article: saved languages open at once, others are fetched once. */
export function IdentityArticleLanguages({
  identityId,
  csrfToken,
  article,
  saved,
  languages,
  available,
  onRead,
  onChosen,
}: {
  identityId: string;
  csrfToken: string;
  article: SpeciesArticle;
  saved: SpeciesArticle[];
  languages: string[];
  available: string[];
  onRead: (language: string) => void;
  onChosen: (about: IdentityAbout, language: string | null) => void;
}) {
  const canWrite = useCanWrite();
  const { choose, pending, error } = useArticleChoice(
    identityId,
    csrfToken,
    onChosen,
  );
  const savedSet = new Set(saved.map((item) => item.language));
  const fetchable = canWrite
    ? available.filter((code) => !savedSet.has(code))
    : [];
  const visible = new Set([...savedSet, ...fetchable]);
  const ordered = [
    ...languages.filter((code) => visible.has(code)),
    ...[...visible].filter((code) => !languages.includes(code)),
  ];
  if (ordered.length < 2) return null;
  return (
    <div className="identity-about__languages">
      <div
        role="group"
        aria-label={t("languages.group")}
        className="identity-about__language-switch"
      >
        {ordered.map((code) => {
          const isCurrent = code === article.language;
          const isSaved = savedSet.has(code);
          return (
            <button
              key={code}
              type="button"
              className="identity-about__language-button"
              aria-pressed={isCurrent}
              // Not `disabled`: a disabled button drops the keyboard focus.
              aria-disabled={pending !== null || undefined}
              onClick={() => {
                if (isCurrent || pending !== null) return;
                if (isSaved) {
                  onRead(code);
                } else {
                  void choose(code, null);
                }
              }}
            >
              {pending === code ? t("languages.fetching") : languageName(code)}
            </button>
          );
        })}
      </div>
      <p role="status" className="identity-about__meta">
        {error}
      </p>
    </div>
  );
}
