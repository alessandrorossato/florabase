import { useState, type ReactNode } from "react";

import { Icon } from "../components/Icon";
import { activeLocale, getT, languageName } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import { ARTICLE_START, groupAnchor, groupTitle } from "./articleGroups";
import type { ArticleGroup, ArticleSection, ReadableArticle } from "./types";
import "./article-reader.css";

const t = getT(identityAboutCatalog);

/** A section longer than this opens on its first paragraphs. */
const LONG_SECTION = 1400;
const OPENING = 900;

function openingParagraphs(paragraphs: string[]): number {
  let length = 0;
  const index = paragraphs.findIndex((paragraph) => {
    length += paragraph.length;
    return length >= OPENING;
  });
  return index + 1;
}

export function ArticleParagraphs({ text }: { text: string }) {
  return text
    .split("\n")
    .map((paragraph, index) => <p key={index}>{paragraph}</p>);
}

function SectionText({ text, name }: { text: string; name: string }) {
  const [open, setOpen] = useState(false);
  const paragraphs = text.split("\n");
  const shown =
    text.length > LONG_SECTION
      ? openingParagraphs(paragraphs)
      : paragraphs.length;
  if (shown >= paragraphs.length) return <ArticleParagraphs text={text} />;
  return (
    <>
      <ArticleParagraphs
        text={open ? text : paragraphs.slice(0, shown).join("\n")}
      />
      <button
        type="button"
        className="article-reader__more"
        lang={activeLocale()}
        aria-expanded={open}
        aria-label={
          open
            ? t("article.showLessLabel", { section: name })
            : t("article.showWholeLabel", { section: name })
        }
        onClick={() => {
          setOpen(!open);
        }}
      >
        {open ? t("article.showLess") : t("article.showWhole")}
      </button>
    </>
  );
}

function Section({
  section,
  title,
}: {
  section: ArticleSection;
  title: string;
}) {
  const Heading = section.depth > 1 ? "h4" : "h3";
  return (
    <>
      {section.heading && <Heading>{section.heading}</Heading>}
      {section.text && (
        <SectionText text={section.text} name={section.heading ?? title} />
      )}
    </>
  );
}

/** Each unknown section with the ones below it, under the article's own heading. */
function blocksOf(sections: ArticleSection[]) {
  const blocks: { first: ArticleSection; below: ArticleSection[] }[] = [];
  for (const section of sections) {
    const last = blocks.at(-1);
    if (section.depth === 1 || !last)
      blocks.push({ first: section, below: [] });
    else last.below.push(section);
  }
  return blocks;
}

function MoreSections({ sections }: { sections: ArticleSection[] }) {
  return blocksOf(sections).map(({ first, below }, index) => {
    const title = first.heading ?? groupTitle("more");
    return (
      <details key={index} className="article-reader__disclosure">
        <summary>{title}</summary>
        {first.text && <SectionText text={first.text} name={title} />}
        {below.map((section, at) => (
          <Section key={at} section={section} title={title} />
        ))}
      </details>
    );
  });
}

function Group({ group, language }: { group: ArticleGroup; language: string }) {
  const title = groupTitle(group.key);
  const id = groupAnchor(group.key);
  return (
    <section aria-labelledby={id} className="article-reader__group">
      <h2 id={id} tabIndex={-1}>
        {title}
      </h2>
      {group.health_caution && (
        <p className="article-reader__caution">
          <Icon name="warning" />
          <span>{t("article.caution")}</span>
        </p>
      )}
      <div lang={language} dir="auto">
        {group.key === "more" ? (
          <MoreSections sections={group.sections} />
        ) : (
          group.sections.map((section, index) => (
            <Section key={index} section={section} title={title} />
          ))
        )}
      </div>
    </section>
  );
}

/** Shared reading view for shortened Wikipedia articles grouped by topic. */
export function ArticleReader({
  article,
  figure,
  note,
  onlyIntroductionTitle,
  onlyIntroductionHint,
}: {
  article: ReadableArticle;
  figure?: ReactNode;
  note?: ReactNode;
  onlyIntroductionTitle?: string;
  onlyIntroductionHint?: string;
}) {
  return (
    <article
      className="article-reader__article"
      aria-label={t("article.label", { title: article.title })}
    >
      {figure}
      {note}
      <div
        id={ARTICLE_START}
        tabIndex={-1}
        lang={article.language}
        dir="auto"
        className="article-reader__introduction"
      >
        <ArticleParagraphs text={article.introduction} />
      </div>
      {article.groups.length === 0 && (
        <div className="article-reader__empty">
          <p className="article-reader__empty-title">
            {onlyIntroductionTitle ??
              t("article.onlyIntroduction", {
                language: languageName(article.language),
              })}
          </p>
          {onlyIntroductionHint !== undefined ? (
            onlyIntroductionHint ? (
              <p>{onlyIntroductionHint}</p>
            ) : null
          ) : (
            <p>{t("article.onlyIntroductionHint")}</p>
          )}
        </div>
      )}
      {article.groups.map((group) => (
        <Group key={group.key} group={group} language={article.language} />
      ))}
    </article>
  );
}
