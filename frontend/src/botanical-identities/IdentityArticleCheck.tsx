import { useEffect, useEffectEvent, useState } from "react";

import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { useCanWrite } from "../auth/useCanWrite";
import {
  getIdentitySources,
  retryIdentitySource,
  type IdentitySource,
  type IdentitySources,
} from "../enrichment-sources/api";
import { reasonAction, reasonExplanation } from "../enrichment-sources/reasons";
import { getT } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import {
  articlesOf,
  getIdentityAbout,
  type IdentityAbout,
  type SpeciesArticle,
} from "./aboutApi";

const t = getT(identityAboutCatalog);

const POLL_INTERVAL_MS = 1500;
/** One minute: several languages of Wikipedia take turns, two seconds apart. */
const MAX_POLLS = 40;

interface Outcome {
  text: string;
  dataSources?: boolean;
}

const sourceOf = (sources: IdentitySources, key: string) =>
  sources.sources.find((source) => source.key === key);

/** The article follows the Wikidata item, so a missing item explains a missing article. */
function blockingSource(sources: IdentitySources): IdentitySource | undefined {
  const wikipedia = sourceOf(sources, "wikipedia");
  const wikidata = sourceOf(sources, "wikidata");
  return wikipedia?.reason_code === "wikidata_item_missing" &&
    wikidata?.reason_code
    ? wikidata
    : wikipedia;
}

function problem(sources: IdentitySources): Outcome | null {
  const source = blockingSource(sources);
  if (!source) return null;
  const code =
    source.availability === "ready" ? source.reason_code : source.availability;
  if (source.availability === "ready" && source.status === "linked")
    return null;
  const { headline } = reasonExplanation(code, null);
  if (!headline) return null;
  const action = reasonAction({
    sourceKey: source.key,
    status: source.status,
    reasonCode: code,
    availability: source.availability,
  });
  return { text: headline, dataSources: action?.kind === "open_data_sources" };
}

/** Asks Wikipedia again, only when the owner presses, and says what came of it. */
export function IdentityArticleCheck({
  identityId,
  csrfToken,
  article,
  onArticle,
}: {
  identityId: string;
  csrfToken: string;
  article: SpeciesArticle | null;
  onArticle: (about: IdentityAbout) => void;
}) {
  const { capability, sessionExpired } = useAuth();
  const canWrite = useCanWrite();
  const [polling, setPolling] = useState(false);
  const [starting, setStarting] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const running = polling || starting;
  const missing = article === null;

  const fail = useEffectEvent((error: unknown) => {
    if (isExpectedAuthCancellation(error)) return;
    if (error instanceof ApiError && error.status === 401) sessionExpired();
    else setOutcome({ text: t("check.failed") });
  });

  // Its own event, so that it sees what the page holds when the answer arrives.
  const deliver = useEffectEvent((about: IdentityAbout) => {
    onArticle(about);
  });

  const settle = useEffectEvent(
    async (sources: IdentitySources, signal: AbortSignal) => {
      const found = problem(sources);
      const about = await getIdentityAbout(identityId, capability, signal);
      if (signal.aborted) return;
      setPolling(false);
      // The article can be new even when another part of the lookup failed.
      const now = articlesOf(about).find(
        (item) => item.language === article?.language,
      );
      const saved =
        article !== null &&
        now !== undefined &&
        (now.revision_at !== article.revision_at ||
          now.source_url !== article.source_url);
      if (saved) setOutcome({ text: t("check.saved") });
      else if (found)
        setOutcome({
          ...found,
          text: article ? t("check.kept", { reason: found.text }) : found.text,
        });
      else if (article) setOutcome({ text: t("check.done") });
      deliver(about);
    },
  );

  // Without an article, say why; an article still on its way is waited for.
  const explain = useEffectEvent((sources: IdentitySources) => {
    if (sources.online_pending) setPolling(true);
    else setOutcome(problem(sources));
  });
  useEffect(() => {
    if (!missing) return;
    const controller = new AbortController();
    getIdentitySources(identityId, capability, controller.signal).then(
      (sources) => {
        if (!controller.signal.aborted) explain(sources);
      },
      () => {
        // The reason is an extra: without it the page still offers the action.
      },
    );
    return () => {
      controller.abort();
    };
  }, [capability, identityId, missing]);

  useEffect(() => {
    if (!polling) return;
    const controller = new AbortController();
    const { signal } = controller;
    let polls = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        polls += 1;
        const sources = await getIdentitySources(
          identityId,
          capability,
          signal,
        );
        if (signal.aborted) return;
        if (!sources.online_pending) await settle(sources, signal);
        else if (polls < MAX_POLLS)
          timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
        else {
          setPolling(false);
          setOutcome({ text: t("check.slow") });
        }
      } catch (error: unknown) {
        if (signal.aborted) return;
        setPolling(false);
        fail(error);
      }
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [capability, identityId, polling]);

  async function start() {
    setStarting(true);
    setOutcome(null);
    try {
      const before = await getIdentitySources(identityId, capability);
      const linked = sourceOf(before, "wikidata")?.status === "linked";
      const sources = await retryIdentitySource(
        identityId,
        linked ? "wikipedia" : "wikidata",
        csrfToken,
        capability,
      );
      if (sources.online_pending) setPolling(true);
      else setOutcome(problem(sources) ?? { text: t("check.failed") });
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 409)
        setOutcome({ text: t("check.turnedOff"), dataSources: true });
      else if (isExpectedAuthCancellation(error)) return;
      else if (error instanceof ApiError && error.status === 401)
        sessionExpired();
      else setOutcome({ text: t("check.failed") });
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="identity-about__check">
      <p role="status" className="identity-about__meta">
        {outcome?.text}
      </p>
      {outcome?.dataSources && (
        <a href="#/data-sources">{t("check.openDataSources")}</a>
      )}
      {canWrite && !(missing && outcome?.dataSources) && (
        <button
          type="button"
          className="button--secondary"
          disabled={running}
          onClick={() => void start()}
        >
          {running
            ? t("check.running")
            : article
              ? t("check.newVersion")
              : t("check.first")}
        </button>
      )}
    </div>
  );
}
