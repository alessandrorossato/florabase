import { useId, useRef, useState } from "react";

import {
  ArticleContentsList,
  ArticleContentsSelect,
} from "../articles/ArticleContents";
import { articleContentsOf } from "../articles/articleGroups";
import { ArticleLanguageSwitch } from "../articles/ArticleLanguageSwitch";
import { ArticleParagraphs, ArticleReader } from "../articles/ArticleReader";
import { ArticleSourceBox } from "../articles/ArticleSourceBox";
import { ApiError } from "../auth/api";
import { useAuth } from "../auth/context";
import { useCanWrite } from "../auth/useCanWrite";
import { ActionButton, ActionLink } from "../components/Action";
import { AsyncBoundary } from "../components/async/AsyncBoundary";
import { Skeleton, SkeletonText } from "../components/async/Skeleton";
import { useAsyncResource } from "../components/async/useAsyncResource";
import { BotanicalName } from "../components/ReferenceUI";
import { PageFrame } from "../components/PageFrame";
import { getT, languageName } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import { taxonomyCatalog } from "../i18n/catalogs/taxonomy";
import { useServerCapability } from "../mobile/capabilities";
import { ErrorReference } from "../shell/ServerErrorNotice";
import { taxonomyHash } from "./state";
import { useRetryFocus } from "./useRetryFocus";
import {
  getTaxon,
  putTaxonArticle,
  TAXONOMY_LEVELS_HASH,
  taxonArticlesOf,
  taxonHash,
  type TaxonDetail,
  type TaxonGroupSummary,
  type TaxonIdentitySummary,
  type TaxonSummary,
} from "./taxaApi";
import "./taxon-page.css";

const t = getT(taxonomyCatalog);
const tAbout = getT(identityAboutCatalog);

function apiErrorDetail(error: ApiError): {
  code: string | null;
  message: string | null;
} {
  const body = error.body;
  if (typeof body !== "object" || body === null) {
    return { code: null, message: null };
  }
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === "string") {
    return { code: null, message: detail };
  }
  if (typeof detail === "object" && detail !== null) {
    const record = detail as { code?: unknown; message?: unknown };
    return {
      code: typeof record.code === "string" ? record.code : null,
      message: typeof record.message === "string" ? record.message : null,
    };
  }
  return { code: null, message: null };
}

function rankLabel(rank: TaxonDetail["rank"]): string {
  switch (rank) {
    case "order":
      return t("taxonPage.rank.order");
    case "family":
      return t("taxonPage.rank.family");
    case "genus":
      return t("taxonPage.rank.genus");
  }
}

function identityShortLabel(identity: TaxonIdentitySummary): string {
  if (identity.common_name) {
    return identity.cultivar_name
      ? `${identity.common_name} ‘${identity.cultivar_name}’`
      : identity.common_name;
  }
  return identity.display_label;
}

function groupSubtitle(group: TaxonGroupSummary): string {
  const names = group.identities.map(identityShortLabel);
  const remaining = group.identity_count - group.identities.length;
  if (remaining > 0) {
    names.push(t("taxonPage.andMore", { count: remaining }));
  }
  return names.join(", ");
}

function examplePlantName(identity: TaxonIdentitySummary): string | null {
  const name = identity.common_name?.trim();
  if (!name) return null;
  return name.toLowerCase();
}

/** True only when the owner actually has two distinct plants demonstrating this rank. */
function collectionExample(detail: TaxonDetail): string | null {
  if (detail.rank === "order" && detail.children.length >= 2) {
    const first = detail.children[0].identities
      .map(examplePlantName)
      .find(Boolean);
    const second = detail.children[1].identities
      .map(examplePlantName)
      .find((name) => name && name !== first);
    if (first && second) {
      return t("taxonPage.whatIs.order.example", { first, second });
    }
  }
  if (detail.rank === "family" && detail.children.length >= 2) {
    const first = detail.children[0].identities
      .map(examplePlantName)
      .find(Boolean);
    const second = detail.children[1].identities
      .map(examplePlantName)
      .find((name) => name && name !== first);
    if (first && second) {
      return t("taxonPage.whatIs.family.example", { first, second });
    }
  }
  if (detail.rank === "genus" && detail.identities.length >= 2) {
    const names = detail.identities
      .map(examplePlantName)
      .filter((name): name is string => Boolean(name));
    const unique = [...new Set(names)];
    if (unique.length >= 2) {
      return t("taxonPage.whatIs.genus.example", {
        first: unique[0],
        second: unique[1],
      });
    }
  }
  return null;
}

function chooseSummary(
  summaries: TaxonSummary[],
  languages: string[],
): TaxonSummary | null {
  for (const lang of languages) {
    const match = summaries.find((item) => item.language === lang);
    if (match) return match;
  }
  return summaries.at(0) ?? null;
}

function PathStrip({ detail }: { detail: TaxonDetail }) {
  const nextRank: TaxonDetail["rank"] | null =
    detail.rank === "order"
      ? "family"
      : detail.rank === "family"
        ? "genus"
        : null;
  return (
    <nav aria-label={t("taxonPage.pathLabel")}>
      <ol className="taxon-path-strip">
        {detail.path.map((item, index) => {
          const isCurrent = item.wfo_id === detail.wfo_id;
          const nameClass =
            item.rank === "genus"
              ? "taxon-path-strip__name taxon-name--italic"
              : "taxon-path-strip__name";
          return (
            <li key={item.wfo_id} className="taxon-path-strip__item">
              {index > 0 && (
                <span className="taxon-path-strip__sep" aria-hidden="true">
                  ›
                </span>
              )}
              {isCurrent ? (
                <div
                  className="taxon-path-strip__card taxon-path-strip__card--current"
                  aria-current="page"
                >
                  <span className="taxon-path-strip__rank">
                    {rankLabel(item.rank)}
                  </span>
                  <span className={nameClass}>{item.scientific_name}</span>
                </div>
              ) : (
                <a
                  href={taxonHash(item.wfo_id)}
                  className="taxon-path-strip__card"
                >
                  <span className="taxon-path-strip__rank">
                    {rankLabel(item.rank)}
                  </span>
                  <span className={nameClass}>{item.scientific_name}</span>
                </a>
              )}
            </li>
          );
        })}
        {nextRank && detail.children.length > 0 && (
          <li className="taxon-path-strip__item">
            <span className="taxon-path-strip__sep" aria-hidden="true">
              ›
            </span>
            <div className="taxon-path-strip__card taxon-path-strip__card--next">
              <span className="taxon-path-strip__rank">
                {rankLabel(nextRank)}
              </span>
              <span className="taxon-path-strip__name">
                {t("taxonPage.inCollectionCount", {
                  count: detail.children.length,
                })}
              </span>
            </div>
          </li>
        )}
      </ol>
    </nav>
  );
}

function GroupListBox({
  heading,
  groups,
}: {
  heading: string;
  groups: TaxonGroupSummary[];
}) {
  const id = useId();
  if (groups.length === 0) return null;
  return (
    <section className="article-reader__box" aria-labelledby={id}>
      <h2 id={id}>{heading}</h2>
      <ul className="taxon-page__list">
        {groups.map((group) => {
          const subtitle = groupSubtitle(group);
          return (
            <li key={group.wfo_id} className="taxon-page__list-item">
              <a
                href={taxonHash(group.wfo_id)}
                className="taxon-page__list-link"
              >
                <span className="taxon-page__list-text">
                  <span
                    className={
                      group.rank === "genus"
                        ? "taxon-page__list-name taxon-name--italic"
                        : "taxon-page__list-name"
                    }
                  >
                    {group.scientific_name}
                  </span>
                  {subtitle && (
                    <span className="taxon-page__list-sub">{subtitle}</span>
                  )}
                </span>
                <span className="taxon-page__list-arrow" aria-hidden="true">
                  ›
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function IdentitiesListBox({
  heading,
  identities,
}: {
  heading: string;
  identities: TaxonIdentitySummary[];
}) {
  const id = useId();
  if (identities.length === 0) return null;
  return (
    <section className="article-reader__box" aria-labelledby={id}>
      <h2 id={id}>{heading}</h2>
      <ul className="taxon-page__list">
        {identities.map((identity) => (
          <li key={identity.id} className="taxon-page__list-item">
            <a
              href={`#/identities/${encodeURIComponent(identity.id)}`}
              className="taxon-page__list-link"
            >
              <span className="taxon-page__list-text">
                <span className="taxon-page__list-name">
                  <BotanicalName
                    label={identity.display_label}
                    scientificName={identity.scientific_name}
                  />
                </span>
                {identity.common_name && (
                  <span className="taxon-page__list-sub">
                    {identity.common_name}
                  </span>
                )}
              </span>
              <span className="taxon-page__list-arrow" aria-hidden="true">
                ›
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function WhatIsBox({ detail }: { detail: TaxonDetail }) {
  const id = useId();
  const example = collectionExample(detail);
  const heading =
    detail.rank === "order"
      ? t("taxonPage.whatIs.order.heading")
      : detail.rank === "family"
        ? t("taxonPage.whatIs.family.heading")
        : t("taxonPage.whatIs.genus.heading");
  const body =
    detail.rank === "order"
      ? t("taxonPage.whatIs.order.body")
      : detail.rank === "family"
        ? t("taxonPage.whatIs.family.body")
        : t("taxonPage.whatIs.genus.body");
  return (
    <section
      className="article-reader__box taxon-page__what-is"
      aria-labelledby={id}
    >
      <h2 id={id}>{heading}</h2>
      <p>{body}</p>
      {example && <p>{example}</p>}
      <p>
        <a href={TAXONOMY_LEVELS_HASH}>{t("taxonPage.howAllLevelsWork")}</a>
      </p>
    </section>
  );
}

function TaxonBody({
  detail,
  onDetail,
}: {
  detail: TaxonDetail;
  onDetail: (next: TaxonDetail) => void;
}) {
  const auth = useAuth();
  const canWrite = useCanWrite();
  const csrfToken =
    auth.state.status === "authenticated" ? auth.state.csrfToken : "";
  const demoReadOnly =
    auth.state.status === "authenticated" && auth.state.session.demo_readonly;
  const [language, setLanguage] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [fetchMessage, setFetchMessage] = useState<string | null>(null);

  const saved = taxonArticlesOf(detail);
  const article =
    saved.find((item) => item.language === language) ?? detail.article;
  const summary = !article
    ? chooseSummary(detail.summaries, detail.languages)
    : null;
  const entries = article ? articleContentsOf(article) : [];
  const showContents = entries.length > 2;

  const savedLanguages = saved.map((item) => item.language);
  const orderedLanguages = [
    ...detail.languages.filter((code) => savedLanguages.includes(code)),
    ...savedLanguages.filter((code) => !detail.languages.includes(code)),
  ];

  const allAsked =
    detail.languages.length > 0 &&
    detail.languages.every((code) => detail.asked_languages.includes(code));
  const canFetch =
    !article &&
    canWrite &&
    !demoReadOnly &&
    detail.wikipedia_status === "ready" &&
    !allAsked;

  async function handleFetch() {
    if (fetching) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setFetchMessage(t("taxonPage.fetch.offline"));
      return;
    }
    setFetching(true);
    setFetchMessage(null);
    try {
      const updated = await putTaxonArticle(
        detail.wfo_id,
        csrfToken,
        auth.capability,
      );
      onDetail(updated);
      if (!updated.article) {
        setFetchMessage(t("taxonPage.fetch.noArticle"));
      }
    } catch (error: unknown) {
      if (error instanceof TypeError) {
        setFetchMessage(t("taxonPage.fetch.offline"));
      } else if (error instanceof ApiError) {
        if (error.status === 401) {
          auth.sessionExpired();
          return;
        }
        if (error.status === 503) {
          setFetchMessage(t("taxonPage.fetch.busy"));
        } else if (error.status === 409) {
          setFetchMessage(
            apiErrorDetail(error).message ?? t("taxonPage.fetch.failed"),
          );
        } else {
          setFetchMessage(t("taxonPage.fetch.failed"));
        }
      } else {
        setFetchMessage(t("taxonPage.fetch.failed"));
      }
    } finally {
      setFetching(false);
    }
  }

  const parent = detail.path.at(-2);
  const childrenHeading =
    detail.rank === "order"
      ? t("taxonPage.children.order")
      : detail.rank === "family"
        ? t("taxonPage.children.family")
        : t("taxonPage.children.genus");
  const siblingsHeading =
    detail.rank === "family" && parent
      ? t("taxonPage.siblings.family", { parent: parent.scientific_name })
      : detail.rank === "genus" && parent
        ? t("taxonPage.siblings.genus", { parent: parent.scientific_name })
        : "";
  const wfoLine = (
    <p className="article-reader__meta">
      {t("taxonPage.sourceClassification", { version: detail.source.version })}
    </p>
  );
  const external = { target: "_blank", rel: "noreferrer" } as const;
  const sourceId = useId();

  const fetchButton = canFetch ? (
    <div className="taxon-page__actions">
      <ActionButton
        variant="secondary"
        disabled={fetching}
        onClick={() => {
          void handleFetch();
        }}
      >
        {fetching ? t("taxonPage.fetch.running") : t("taxonPage.fetch.button")}
      </ActionButton>
    </div>
  ) : null;

  return (
    <div className="taxon-page">
      <PathStrip detail={detail} />
      <div className="taxon-page__layout">
        <div className="taxon-page__main">
          <p role="status" className="sr-only">
            {article && language
              ? tAbout("languages.reading", {
                  title: article.title,
                  language: languageName(article.language),
                })
              : null}
          </p>
          {article && (
            <ArticleLanguageSwitch
              currentLanguage={article.language}
              languages={orderedLanguages}
              onSelect={setLanguage}
            />
          )}
          {showContents && <ArticleContentsSelect entries={entries} />}
          {article ? (
            <ArticleReader
              key={article.source_url}
              article={article}
              onlyIntroductionTitle={t("taxonPage.onlyIntroduction", {
                language: languageName(article.language),
              })}
              onlyIntroductionHint=""
            />
          ) : summary ? (
            <article
              className="article-reader__article"
              aria-label={tAbout("article.label", { title: summary.title })}
            >
              <div
                lang={summary.language}
                dir="auto"
                className="article-reader__introduction"
              >
                <ArticleParagraphs text={summary.text} />
              </div>
              <p className="article-reader__meta">
                {t("taxonPage.summaryNote")}
              </p>
              {fetchButton}
              <p role="status" className="taxon-page__status">
                {fetchMessage}
              </p>
            </article>
          ) : (
            <div className="article-reader__empty">
              {detail.wikipedia_status === "online_disabled" ? (
                <>
                  <p className="article-reader__empty-title">
                    {t("taxonPage.empty.onlineOffTitle")}
                  </p>
                  <p>{t("taxonPage.empty.onlineOffHint")}</p>
                  {!demoReadOnly && (
                    <div className="taxon-page__actions">
                      <ActionLink variant="secondary" href="#/data-sources">
                        {t("taxonPage.openDataSources")}
                      </ActionLink>
                    </div>
                  )}
                </>
              ) : detail.wikipedia_status === "source_disabled" ? (
                <>
                  <p className="article-reader__empty-title">
                    {t("taxonPage.empty.sourceOffTitle")}
                  </p>
                  <p>{t("taxonPage.empty.sourceOffHint")}</p>
                  {!demoReadOnly && (
                    <div className="taxon-page__actions">
                      <ActionLink variant="secondary" href="#/data-sources">
                        {t("taxonPage.openDataSources")}
                      </ActionLink>
                    </div>
                  )}
                </>
              ) : allAsked ? (
                <>
                  <p className="article-reader__empty-title">
                    {t("taxonPage.empty.noneTitle")}
                  </p>
                  <p>{t("taxonPage.empty.noneHint")}</p>
                </>
              ) : (
                <>
                  <p className="article-reader__empty-title">
                    {t("taxonPage.empty.notAskedTitle")}
                  </p>
                  <p>{t("taxonPage.empty.notAskedHint")}</p>
                  {fetchButton}
                </>
              )}
              <p role="status" className="taxon-page__status">
                {fetchMessage}
              </p>
            </div>
          )}
          <WhatIsBox detail={detail} />
        </div>
        <div className="taxon-page__side">
          {showContents && <ArticleContentsList entries={entries} />}
          {detail.rank === "genus" ? (
            <IdentitiesListBox
              heading={childrenHeading}
              identities={detail.identities}
            />
          ) : (
            <GroupListBox heading={childrenHeading} groups={detail.children} />
          )}
          {detail.siblings.length > 0 && siblingsHeading && (
            <GroupListBox heading={siblingsHeading} groups={detail.siblings} />
          )}
          {article ? (
            <ArticleSourceBox article={article} extra={wfoLine} />
          ) : summary ? (
            <section className="article-reader__box" aria-labelledby={sourceId}>
              <h2 id={sourceId}>{t("taxonPage.sourceHeading")}</h2>
              <p>
                {t.rich("taxonPage.summaryCredit", {
                  title: summary.title,
                  language: summary.language.toUpperCase(),
                  licence: summary.licence_label,
                  articleLink: (chunks) => (
                    <a href={summary.source_url} {...external}>
                      {chunks}
                    </a>
                  ),
                  licenceLink: (chunks) => (
                    <a href={summary.licence_url} {...external}>
                      {chunks}
                    </a>
                  ),
                })}
              </p>
              {wfoLine}
            </section>
          ) : (
            <section className="article-reader__box" aria-labelledby={sourceId}>
              <h2 id={sourceId}>{t("taxonPage.sourceHeading")}</h2>
              {wfoLine}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** Reading page for an order, family or genus in the owner's collection (#/taxonomy/<wfo-id>). */
export function TaxonScreen({ wfoId }: { wfoId: string }) {
  const hasTaxonPages = useServerCapability("taxon-pages");
  const { state, reload, replace } = useAsyncResource({
    resourceKey: wfoId,
    enabled: hasTaxonPages,
    load: (capability, signal) => getTaxon(wfoId, capability, signal),
  });
  const titleRef = useRef<HTMLHeadingElement>(null);
  const { retried, report } = useRetryFocus(state, titleRef);
  const retry = () => {
    retried();
    reload();
  };

  const detail = state.status === "ready" ? state.value : undefined;
  const apiError =
    state.status === "error" && state.error instanceof ApiError
      ? state.error
      : null;
  const errorCode = apiError ? apiErrorDetail(apiError).code : null;

  const isNotFound = apiError?.status === 404;
  const isPreparing =
    apiError?.status === 503 && errorCode === "taxonomy_preparing";
  const isUnavailable =
    apiError?.status === 503 && errorCode === "taxonomy_unavailable";

  const breadcrumbs = [
    { label: t("taxonomyScreen.explore"), href: "#/explore" },
    { label: t("taxonomyScreen.taxonomy"), href: "#/taxonomy" },
    { label: detail?.scientific_name ?? wfoId },
  ];

  const treeHref = detail?.in_collection_tree
    ? taxonomyHash({ scope: "all", record: [], q: "", taxon: detail.wfo_id })
    : null;

  return (
    <PageFrame
      breadcrumbs={breadcrumbs}
      eyebrow={detail ? rankLabel(detail.rank) : ""}
      title={
        detail ? (
          detail.rank === "genus" ? (
            <em className="taxon-page__title--italic">
              {detail.scientific_name}
            </em>
          ) : (
            detail.scientific_name
          )
        ) : (
          t("taxonomyScreen.taxonomy")
        )
      }
      keepMobileTitle
      headingRef={titleRef}
      actions={
        treeHref ? (
          <ActionLink variant="secondary" href={treeHref}>
            {t("taxonPage.showInMyTree")}
          </ActionLink>
        ) : undefined
      }
    >
      {!hasTaxonPages ? (
        <section className="taxon-page__state">
          <h2>{t("taxonPage.serverUpdateNeeded.title")}</h2>
          <p>{t("taxonPage.serverUpdateNeeded.body")}</p>
          <ActionLink variant="secondary" href="#/taxonomy">
            {t("taxonPage.backToTaxonomy")}
          </ActionLink>
        </section>
      ) : isNotFound ? (
        <section className="taxon-page__state">
          <h2>{t("taxonPage.notFound.title")}</h2>
          <p>{t("taxonPage.notFound.body")}</p>
          <ActionLink variant="secondary" href="#/taxonomy">
            {t("taxonPage.backToTaxonomy")}
          </ActionLink>
        </section>
      ) : isPreparing || isUnavailable ? (
        <section className="taxon-page__state">
          <h2 ref={report} tabIndex={-1}>
            {t(
              isPreparing
                ? "taxonPage.wfoPreparing.title"
                : "taxonPage.wfoUnavailable.title",
            )}
          </h2>
          <p>
            {t(
              isPreparing
                ? "taxonPage.wfoPreparing.body"
                : "taxonPage.wfoUnavailable.body",
            )}
          </p>
          {apiError.requestId && (
            <ErrorReference requestId={apiError.requestId} />
          )}
          <div className="actions">
            <ActionButton variant="secondary" onClick={retry}>
              {t("taxonPage.retry")}
            </ActionButton>
            <ActionLink variant="secondary" href="#/data-sources">
              {t("taxonPage.openDataSources")}
            </ActionLink>
            {isUnavailable && (
              <ActionLink variant="secondary" href="#/taxonomy">
                {t("taxonPage.backToTaxonomy")}
              </ActionLink>
            )}
          </div>
        </section>
      ) : (
        <AsyncBoundary
          state={state}
          onRetry={retry}
          loadingLabel={t("taxonPage.loading")}
          skeleton={
            <Skeleton className="taxon-page__skeleton">
              {(["long", "full", "full", "medium"] as const).map(
                (size, index) => (
                  <SkeletonText key={index} size={size} />
                ),
              )}
            </Skeleton>
          }
          errorMessage={t("taxonPage.loadFailed")}
        >
          {(loaded) => (
            <TaxonBody key={loaded.wfo_id} detail={loaded} onDetail={replace} />
          )}
        </AsyncBoundary>
      )}
    </PageFrame>
  );
}
