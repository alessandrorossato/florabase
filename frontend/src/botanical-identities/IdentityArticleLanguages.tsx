import { WriteOnly } from "../components/WriteOnly";
import { getT } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import type { IdentityAbout, SpeciesArticle } from "./aboutApi";
import { languageName } from "./aboutLanguage";
import { useArticleChoice } from "./useArticleChoice";

const t = getT(identityAboutCatalog);

/** The article in the other configured languages: saved ones open, the rest are fetched once. */
export function IdentityArticleLanguages({
  identityId,
  csrfToken,
  article,
  saved,
  available,
  onRead,
  onChosen,
}: {
  identityId: string;
  csrfToken: string;
  article: SpeciesArticle;
  saved: SpeciesArticle[];
  available: string[];
  onRead: (language: string) => void;
  onChosen: (about: IdentityAbout, language: string | null) => void;
}) {
  const { choose, pending, error } = useArticleChoice(
    identityId,
    csrfToken,
    onChosen,
  );
  const others = saved.filter((item) => item.language !== article.language);
  if (others.length + available.length === 0) return null;
  return (
    <div className="identity-about__languages">
      {others.map((item) => (
        <button
          key={item.language}
          type="button"
          className="button--secondary"
          disabled={pending !== null}
          onClick={() => {
            onRead(item.language);
          }}
        >
          {t("languages.read", { language: languageName(item.language) })}
        </button>
      ))}
      <WriteOnly>
        {available.map((language) => (
          <button
            key={language}
            type="button"
            className="button--secondary"
            disabled={pending !== null}
            onClick={() => void choose(language, null)}
          >
            {pending === language
              ? t("languages.fetching")
              : t("languages.read", { language: languageName(language) })}
          </button>
        ))}
      </WriteOnly>
      <p role="status" className="identity-about__meta">
        {error}
      </p>
    </div>
  );
}
