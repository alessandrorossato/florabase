import { useEffect, useRef, useState } from "react";

import {
  ArticleContentsList,
  ArticleContentsSelect,
} from "../articles/ArticleContents";
import { articleContentsOf } from "../articles/articleGroups";
import { ArticleSourceBox } from "../articles/ArticleSourceBox";
import { AsyncBoundary } from "../components/async/AsyncBoundary";
import { Skeleton, SkeletonText } from "../components/async/Skeleton";
import { useAsyncResource } from "../components/async/useAsyncResource";
import { getT, languageName } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import {
  articlesOf,
  getIdentityAbout,
  type IdentityAbout as About,
} from "./aboutApi";
import type { BotanicalIdentityResponse } from "./api";
import { ABOUT_EMPTY, ABOUT_LINEAGE, ABOUT_START } from "./aboutGroups";
import { IdentityAboutArticle } from "./IdentityAboutArticle";
import { IdentityAboutFigure } from "./IdentityAboutFigure";
import { IdentityArticleCheck } from "./IdentityArticleCheck";
import { IdentityArticleChoice } from "./IdentityArticleChoice";
import { IdentityArticleLanguages } from "./IdentityArticleLanguages";
import { IdentityLineage } from "./IdentityLineage";
import { IdentityNotes } from "./IdentityNotes";
import "./identity-about.css";

const t = getT(identityAboutCatalog);

function AboutPage({
  about,
  identity,
  csrfToken,
  onAbout,
}: {
  about: About;
  identity: BotanicalIdentityResponse;
  csrfToken: string;
  onAbout: (about: About) => void;
}) {
  const [language, setLanguage] = useState<string | null>(null);
  const saved = articlesOf(about);
  const article =
    saved.find((item) => item.language === language) ?? about.article;
  const lineage = about.lineage.length > 0;
  const entries = article
    ? articleContentsOf(
        article,
        lineage ? [{ id: ABOUT_LINEAGE, label: t("lineage.heading") }] : [],
      )
    : [];
  const contents = entries.length > 2;
  const editable = !identity.merged_into_id;
  // Requests outlive the render that started them, so their answers look here.
  const notes = useRef(about.notes);
  useEffect(() => {
    notes.current = about.notes;
  }, [about.notes]);
  // Only what comes from Wikipedia: notes saved meanwhile are newer than this answer.
  const keepNotes = (next: About) => {
    onAbout({ ...next, notes: notes.current });
  };

  // When the control that triggered a change went away, move focus to the article start.
  // A pressed language button stays in place, so leave focus on it.
  const moveFocus = useRef(false);
  const shown = article?.source_url;
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    // The owner may still be on the language button or have moved on while the article arrived.
    const active = document.activeElement;
    if (active && active !== document.body) return;
    document.getElementById(shown ? ABOUT_START : ABOUT_EMPTY)?.focus();
  }, [shown]);
  const onRead = (code: string) => {
    moveFocus.current = true;
    setLanguage(code);
  };
  const onLanguage = (next: About, read: string | null) => {
    moveFocus.current = true;
    setLanguage(read);
    keepNotes(next);
  };
  const onChosen = (next: About, read: string | null) => {
    // An address can name another language: open what the owner picked, wherever it is.
    const known = new Set(
      saved.filter((item) => item.chosen).map((item) => item.source_url),
    );
    const picked =
      articlesOf(next).find(
        (item) => item.chosen && !known.has(item.source_url),
      ) ?? next.article;
    moveFocus.current = !article !== !next.article;
    setLanguage(read ?? picked?.language ?? null);
    keepNotes(next);
  };
  const actions = editable && (
    <>
      <IdentityArticleCheck
        key={article?.language}
        identityId={identity.id}
        csrfToken={csrfToken}
        article={article}
        onArticle={keepNotes}
      />
      <IdentityArticleChoice
        identityId={identity.id}
        csrfToken={csrfToken}
        article={article}
        languages={about.languages}
        onChosen={onChosen}
      />
    </>
  );
  return (
    <div className="identity-about">
      <div className="identity-about__main">
        <p role="status" className="sr-only">
          {article && language
            ? t("languages.reading", {
                title: article.title,
                language: languageName(article.language),
              })
            : null}
        </p>
        {article && (
          <IdentityArticleLanguages
            identityId={identity.id}
            csrfToken={csrfToken}
            article={article}
            saved={saved}
            languages={about.languages}
            available={editable ? about.available_languages : []}
            onRead={onRead}
            onChosen={onLanguage}
          />
        )}
        {contents && <ArticleContentsSelect entries={entries} />}
        {article ? (
          <IdentityAboutArticle
            key={article.source_url}
            article={article}
            speciesLevel={about.species_level}
            figure={
              <IdentityAboutFigure
                identityId={identity.id}
                label={identity.display_label}
              />
            }
          />
        ) : (
          <div className="identity-about__empty">
            <p
              id={ABOUT_EMPTY}
              tabIndex={-1}
              className="identity-about__empty-title"
            >
              {t("empty.title")}
            </p>
            <p>{t("empty.hint")}</p>
            {actions}
          </div>
        )}
        {lineage && (
          <IdentityLineage
            lineage={about.lineage}
            language={article?.language}
          />
        )}
      </div>
      <div className="identity-about__side">
        {contents && <ArticleContentsList entries={entries} />}
        <IdentityNotes
          identityId={identity.id}
          notes={about.notes}
          csrfToken={csrfToken}
          editable={editable}
          onAbout={onAbout}
        />
        {article && (
          <ArticleSourceBox article={article}>{actions}</ArticleSourceBox>
        )}
      </div>
    </div>
  );
}

/** Identity → About: the saved article to read, with its source, beside the owner's own notes. */
export function IdentityAbout({
  identity,
  csrfToken,
}: {
  identity: BotanicalIdentityResponse;
  csrfToken: string;
}) {
  const { state, reload, replace } = useAsyncResource({
    resourceKey: identity.id,
    load: (capability, signal) =>
      getIdentityAbout(identity.id, capability, signal),
  });
  return (
    <AsyncBoundary
      state={state}
      onRetry={reload}
      loadingLabel={t("loading")}
      skeleton={
        <Skeleton className="identity-about__skeleton">
          {(["long", "full", "full", "medium"] as const).map((size, index) => (
            <SkeletonText key={index} size={size} />
          ))}
        </Skeleton>
      }
      errorMessage={t("loadFailed")}
    >
      {(about) => (
        <AboutPage
          about={about}
          identity={identity}
          csrfToken={csrfToken}
          onAbout={replace}
        />
      )}
    </AsyncBoundary>
  );
}
