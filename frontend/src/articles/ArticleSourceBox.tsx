import { type ReactNode, useId } from "react";

import { getT } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import { formatDate } from "../i18n/format";
import type { ReadableArticle } from "./types";
import "./article-reader.css";

const t = getT(identityAboutCatalog);

/** Source attribution box for a shortened Wikipedia article. */
export function ArticleSourceBox({
  article,
  extra,
  children,
}: {
  article: ReadableArticle;
  extra?: ReactNode;
  children?: ReactNode;
}) {
  const id = useId();
  const external = { target: "_blank", rel: "noreferrer" } as const;
  return (
    <section className="article-reader__box" aria-labelledby={id}>
      <h2 id={id}>{t("source.heading")}</h2>
      <p>
        {t.rich("source.text", {
          title: article.title,
          language: article.language.toUpperCase(),
          licence: article.licence_label,
          articleLink: (chunks) => (
            <a href={article.source_url} {...external}>
              {chunks}
            </a>
          ),
          authorsLink: (chunks) => (
            <a href={`${article.source_url}?action=history`} {...external}>
              {chunks}
            </a>
          ),
          licenceLink: (chunks) => (
            <a href={article.licence_url} {...external}>
              {chunks}
            </a>
          ),
        })}
      </p>
      <p className="article-reader__meta">
        {t("source.version", {
          version: formatDate(new Date(article.revision_at)),
          saved: formatDate(new Date(article.retrieved_at)),
        })}
      </p>
      {extra}
      {children}
    </section>
  );
}
