import { getT, languageName } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import "./article-reader.css";

const t = getT(identityAboutCatalog);

/** Language switch for a saved article, shared by species About and taxon pages. */
export function ArticleLanguageSwitch({
  currentLanguage,
  languages,
  pendingLanguage = null,
  error = null,
  onSelect,
}: {
  currentLanguage: string;
  languages: string[];
  pendingLanguage?: string | null;
  error?: string | null;
  onSelect: (language: string) => void;
}) {
  if (languages.length < 2) return null;
  return (
    <div className="article-reader__languages">
      <div
        role="group"
        aria-label={t("languages.group")}
        className="article-reader__language-switch"
      >
        {languages.map((code) => {
          const isCurrent = code === currentLanguage;
          return (
            <button
              key={code}
              type="button"
              className="article-reader__language-button"
              aria-pressed={isCurrent}
              // Not `disabled`: a disabled button drops the keyboard focus.
              aria-disabled={pendingLanguage !== null || undefined}
              onClick={() => {
                if (isCurrent || pendingLanguage !== null) return;
                onSelect(code);
              }}
            >
              {pendingLanguage === code
                ? t("languages.fetching")
                : languageName(code)}
            </button>
          );
        })}
      </div>
      <p role="status" className="article-reader__meta">
        {error}
      </p>
    </div>
  );
}
