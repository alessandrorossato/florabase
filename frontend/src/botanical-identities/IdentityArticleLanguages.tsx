import { ArticleLanguageSwitch } from "../articles/ArticleLanguageSwitch";
import { useCanWrite } from "../auth/useCanWrite";
import type { IdentityAbout, SpeciesArticle } from "./aboutApi";
import { useArticleChoice } from "./useArticleChoice";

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
  return (
    <ArticleLanguageSwitch
      currentLanguage={article.language}
      languages={ordered}
      pendingLanguage={pending}
      error={error}
      onSelect={(code) => {
        if (savedSet.has(code)) {
          onRead(code);
        } else {
          void choose(code, null);
        }
      }}
    />
  );
}
