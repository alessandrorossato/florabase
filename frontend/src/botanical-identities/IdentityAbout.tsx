import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { AsyncBoundary } from "../components/async/AsyncBoundary";
import { Skeleton, SkeletonText } from "../components/async/Skeleton";
import { useAsyncResource } from "../components/async/useAsyncResource";
import { getT, languageName } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import { formatDate } from "../i18n/format";
import {
  articlesOf,
  getIdentityAbout,
  type IdentityAbout as About,
  type SpeciesArticle,
} from "./aboutApi";
import type { BotanicalIdentityResponse } from "./api";
import {
  ABOUT_EMPTY,
  ABOUT_LINEAGE,
  ABOUT_START,
  groupAnchor,
  groupTitle,
} from "./aboutGroups";
import { IdentityAboutArticle } from "./IdentityAboutArticle";
import { IdentityAboutFigure } from "./IdentityAboutFigure";
import { IdentityArticleCheck } from "./IdentityArticleCheck";
import { IdentityArticleChoice } from "./IdentityArticleChoice";
import { IdentityArticleLanguages } from "./IdentityArticleLanguages";
import { IdentityLineage } from "./IdentityLineage";
import { IdentityNotes } from "./IdentityNotes";
import "./identity-about.css";

const t = getT(identityAboutCatalog);

/** The router owns the address hash, so these jumps scroll the page themselves. */
function scrollTo(id: string): HTMLElement | null {
  const target = document.getElementById(id);
  if (typeof target?.scrollIntoView === "function")
    target.scrollIntoView({ block: "start" });
  return target;
}

interface Entry {
  id: string;
  label: string;
}

function contentsOf(article: SpeciesArticle, lineage: boolean): Entry[] {
  return [
    { id: ABOUT_START, label: t("contents.introduction") },
    ...article.groups.map((group) => ({
      id: groupAnchor(group.key),
      label: groupTitle(group.key),
    })),
    ...(lineage ? [{ id: ABOUT_LINEAGE, label: t("lineage.heading") }] : []),
  ];
}

/** Narrow screens: the contents above the article. The CSS shows this one or the list. */
function ContentsSelect({ entries }: { entries: Entry[] }) {
  const id = useId();
  const [chosen, setChosen] = useState(ABOUT_START);
  // Another article can lack the chosen section.
  const target = entries.some((entry) => entry.id === chosen)
    ? chosen
    : ABOUT_START;
  return (
    <form
      className="identity-about__jump"
      onSubmit={(event) => {
        event.preventDefault();
        scrollTo(target)?.focus({ preventScroll: true });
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

function ContentsList({ entries }: { entries: Entry[] }) {
  const id = useId();
  return (
    <nav
      className="identity-about__box identity-about__box--contents"
      aria-labelledby={id}
    >
      <h2 id={id}>{t("contents.heading")}</h2>
      <ul className="identity-about__contents">
        {entries.map((entry) => (
          <li key={entry.id}>
            <button
              type="button"
              onClick={() => {
                scrollTo(entry.id)?.focus({ preventScroll: true });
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

function SourceBox({
  article,
  children,
}: {
  article: SpeciesArticle;
  children: ReactNode;
}) {
  const id = useId();
  const external = { target: "_blank", rel: "noreferrer" } as const;
  return (
    <section className="identity-about__box" aria-labelledby={id}>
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
      <p className="identity-about__meta">
        {t("source.version", {
          version: formatDate(new Date(article.revision_at)),
          saved: formatDate(new Date(article.retrieved_at)),
        })}
      </p>
      {children}
    </section>
  );
}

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
  const entries = article ? contentsOf(article, lineage) : [];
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
        {contents && <ContentsSelect entries={entries} />}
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
        {contents && <ContentsList entries={entries} />}
        <IdentityNotes
          identityId={identity.id}
          notes={about.notes}
          csrfToken={csrfToken}
          editable={editable}
          onAbout={onAbout}
        />
        {article && <SourceBox article={article}>{actions}</SourceBox>}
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
