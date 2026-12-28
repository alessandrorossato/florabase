import { useId, useState } from "react";

import { getT } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import { ARTICLE_START, scrollToSection } from "./articleGroups";
import type { ContentsEntry } from "./types";
import "./article-reader.css";

const t = getT(identityAboutCatalog);

/** Narrow screens: the contents above the article. The CSS shows this one or the list. */
export function ArticleContentsSelect({
  entries,
}: {
  entries: ContentsEntry[];
}) {
  const id = useId();
  const [chosen, setChosen] = useState(ARTICLE_START);
  // Another article can lack the chosen section.
  const target = entries.some((entry) => entry.id === chosen)
    ? chosen
    : ARTICLE_START;
  return (
    <form
      className="article-reader__jump"
      onSubmit={(event) => {
        event.preventDefault();
        scrollToSection(target)?.focus({ preventScroll: true });
      }}
    >
      <label htmlFor={id}>{t("contents.heading")}</label>
      <select
        id={id}
        value={target}
        onChange={(event) => {
          setChosen(event.target.value);
        }}
      >
        {entries.map((entry) => (
          <option key={entry.id} value={entry.id}>
            {entry.label}
          </option>
        ))}
      </select>
      <button className="button--secondary" type="submit">
        {t("contents.go")}
      </button>
    </form>
  );
}

/** Wide screens: the contents list in the side column. */
export function ArticleContentsList({ entries }: { entries: ContentsEntry[] }) {
  const id = useId();
  return (
    <nav
      className="article-reader__box article-reader__box--contents"
      aria-labelledby={id}
    >
      <h2 id={id}>{t("contents.heading")}</h2>
      <ul className="article-reader__contents">
        {entries.map((entry) => (
          <li key={entry.id}>
            <button
              type="button"
              onClick={() => {
                scrollToSection(entry.id)?.focus({ preventScroll: true });
              }}
            >
              {entry.label}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
