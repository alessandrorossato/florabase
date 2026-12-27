import type { ReactNode } from "react";

import { ArticleReader } from "../articles/ArticleReader";
import { getT } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import type { SpeciesArticle } from "./aboutApi";

const t = getT(identityAboutCatalog);

export function IdentityAboutArticle({
  article,
  speciesLevel,
  figure,
}: {
  article: SpeciesArticle;
  speciesLevel: boolean;
  figure: ReactNode;
}) {
  return (
    <ArticleReader
      article={article}
      figure={figure}
      note={
        speciesLevel ? (
          <p className="article-reader__meta">{t("article.speciesLevel")}</p>
        ) : undefined
      }
    />
  );
}
