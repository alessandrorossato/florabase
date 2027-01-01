import { wfoUnavailable } from "./wfoAvailability";
import { WfoSearchNotice } from "./WfoSearchNotice";
import { useCanWrite } from "../auth/useCanWrite";
import { FieldLabel } from "../components/FieldLabel";
import { useEffect, useRef, useState } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  getBotanicalIdentity,
  type BotanicalIdentityResponse,
} from "../botanical-identities/api";
import { ActionButton } from "../components/Action";
import { BotanicalName } from "../components/ReferenceUI";
import {
  getIdentityTaxonomy,
  searchCandidates,
  confirmLink,
  unlink,
  type IdentityTaxonomy,
  type Candidate,
} from "./api";
import "./taxonomy.css";
import { getT } from "../i18n";
import { taxonomyCatalog } from "../i18n/catalogs/taxonomy";
import { formatDate } from "../i18n/format";
const t = getT(taxonomyCatalog);

function nameKey(name: string) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

function linkIsValid(data: IdentityTaxonomy) {
  const link = data.link;
  return Boolean(
    link &&
    !link.stale &&
    data.source_available &&
    link.evidence.source.checksum === data.source?.checksum &&
    link.evidence.source.version === data.source.version &&
    !data.message,
  );
}

export function IdentityTaxonomyPanel({
  identityId,
  scientificName,
  updatedAt,
  summary = false,
  collapseSearch = false,
  onRecheck,
  onLinkChanged,
  onIdentityRefreshed,
}: {
  identityId: string;
  /** Local scientific name, without cultivar: prefills the WFO search. */
  scientificName: string;
  updatedAt: string;
  summary?: boolean;
  collapseSearch?: boolean;
  onRecheck?: () => void;
  onLinkChanged?: () => void;
  onIdentityRefreshed?: (identity: BotanicalIdentityResponse) => void;
}) {
  const auth = useAuth();
  const canWrite =
    useCanWrite() &&
    auth.state.status === "authenticated" &&
    auth.state.session.owner;
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const csrfToken = activeCsrfToken(auth.state);
  const [attempt, setAttempt] = useState(0);
  const [searchOpen, setSearchOpen] = useState(!collapseSearch);
  const [result, setResult] = useState<{
    key: string;
    data?: IdentityTaxonomy;
    failed?: boolean;
  } | null>(null);
  const [query, setQuery] = useState(scientificName);
  const [submitted, setSubmitted] = useState<{
    query: string;
    /** Set on the automatic search: the linked taxon, listed first. */
    linkedId?: string;
    /** The linked taxon itself, when it comes from the installed release. */
    linked?: Candidate;
  } | null>(null);
  const autoSearched = useRef(false);
  // The proposal is preselected at most once, never over the owner's own choice.
  const proposalDone = useRef(false);
  const focusReview = useRef(false);
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const candidateId = candidate?.taxon.source_taxon_id ?? null;
  // PROD-FIX-001: the inspector scrolls on its own; bring the review and Confirm into view.
  useEffect(() => {
    if (candidateId && focusReview.current) reviewHeadingRef.current?.focus();
    focusReview.current = false;
  }, [candidateId]);
  const [error, setError] = useState<
    string | ReturnType<typeof wfoUnavailable>
  >(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [refreshed, setRefreshed] = useState<{
    original: string;
    identity: BotanicalIdentityResponse;
  } | null>(null);
  const reviewedIdentity =
    refreshed?.original === updatedAt ? refreshed.identity : null;
  const identityVersion = reviewedIdentity?.updated_at ?? updatedAt;
  const key = `${identityId}:${identityVersion}:${String(attempt)}`;
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getIdentityTaxonomy(identityId, capability, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setResult({ key, data });
        // TAXONOMY-005: an identity that needs review opens with its proposals, once.
        const name = scientificName.trim();
        if (
          summary ||
          autoSearched.current ||
          !data.source_available ||
          linkIsValid(data) ||
          name.length < 2
        )
          return;
        autoSearched.current = true;
        setSearchOpen(true);
        setQuery(name);
        setSubmitted({
          query: name,
          linkedId: data.link?.evidence.taxon.source_taxon_id,
          linked:
            data.link?.evidence.source.checksum === data.source?.checksum
              ? data.link?.evidence
              : undefined,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setResult({ key, failed: true });
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    identityId,
    key,
    scientificName,
    sessionExpired,
    summary,
  ]);
  useEffect(() => {
    if (!authorized || !submitted) return;
    const controller = new AbortController();
    void searchCandidates(
      identityId,
      submitted.query,
      capability,
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        const match = data.find(
          (item) => item.taxon.source_taxon_id === submitted.linkedId,
        );
        const first = match ?? submitted.linked;
        setCandidates(
          first ? [first, ...data.filter((item) => item !== match)] : data,
        );
        // After a rename the linked taxon no longer has this name: listed, not preselected.
        if (
          match &&
          !proposalDone.current &&
          nameKey(match.taxon.scientific_name) === nameKey(submitted.query)
        )
          setCandidate(match);
        proposalDone.current = true;
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else {
          const failure = wfoUnavailable(error);
          setError(
            failure ?? t("identityTaxonomyPanel.couldNotSearchTheLocal"),
          );
        }
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, identityId, submitted, sessionExpired]);
  const current = result?.key === key ? result : null;
  const data = current?.data;
  const link = data?.link;
  const valid = link && linkIsValid(data);
  const linkUrl = `#/identities/${identityId}?tab=reference`;
  async function mutate(remove = false) {
    if (!csrfToken || !data || busy || (!remove && conflict)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (remove && link)
        await unlink(identityId, link.version, csrfToken, capability);
      else if (candidate && data.source)
        await confirmLink(
          identityId,
          {
            source_taxon_id: candidate.taxon.source_taxon_id,
            checksum: data.source.checksum,
            expected_version: link?.version ?? null,
            identity_updated_at: identityVersion,
          },
          csrfToken,
          capability,
        );
      setCandidate(null);
      setCandidates(null);
      setSubmitted(null);
      setAttempt(attempt + 1);
      onLinkChanged?.();
      setNotice(
        remove
          ? t("identityTaxonomyPanel.taxonomyLinkRemoved")
          : t("identityTaxonomyPanel.taxonomyLinkConfirmedBotanicalIdentity"),
      );
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) sessionExpired();
      else {
        if (error instanceof ApiError && error.status === 409)
          setConflict(true);
        setError(
          error instanceof ApiError && error.status === 409
            ? t("identityTaxonomyPanel.thisIdentityOrSourceLink")
            : t("identityTaxonomyPanel.couldNotSaveTheTaxonomy"),
        );
      }
    } finally {
      setBusy(false);
    }
  }
  async function refreshIdentity() {
    if (busy) return;
    setBusy(true);
    try {
      const identity = await getBotanicalIdentity(identityId, capability);
      setRefreshed({ original: updatedAt, identity });
      onIdentityRefreshed?.(identity);
      setQuery(identity.scientific_name);
      setCandidate(null);
      setCandidates(null);
      setSubmitted(null);
      setConflict(false);
      setError(null);
      setAttempt((value) => value + 1);
      setNotice(t("identityTaxonomyPanel.identityRefreshedSearchAndInspect"));
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401)
        auth.sessionExpired();
      else setError(t("identityTaxonomyPanel.couldNotRefreshTheBotanical"));
    } finally {
      setBusy(false);
    }
  }
  const breadcrumb = valid && (
    <nav aria-label={t("identityTaxonomyPanel.taxonomyClassification")}>
      <ol className="taxonomy-path">
        {link.evidence.classification.map((taxon) => (
          <li key={taxon.source_taxon_id}>
            <a href={`#/taxonomy?taxon=${taxon.source_taxon_id}`}>
              {taxon.scientific_name}
            </a>{" "}
            <span className="taxonomy-meta">{taxon.rank}</span>
          </li>
        ))}
      </ol>
    </nav>
  );
  const preparingSource = Boolean(
    data && !data.source_available && data.source_preparing,
  );
  if (summary)
    return (
      <section
        className="taxonomy-panel"
        aria-label={t("identityTaxonomyPanel.taxonomy")}
      >
        <h3>{t("identityTaxonomyPanel.taxonomy")}</h3>
        {!current && (
          <p role="status">
            {t("identityTaxonomyPanel.loadingTaxonomyStatus")}
          </p>
        )}
        {current?.failed && (
          <p role="alert">
            {t("identityTaxonomyPanel.taxonomyStatusCouldNotLoad")}
          </p>
        )}
        {data && !link && (
          <p>{t("identityTaxonomyPanel.noWfoClassificationConfirmed")}</p>
        )}
        {data && !data.source_available && (
          <p className="field-help">
            {preparingSource
              ? t("identityTaxonomyPanel.referenceDataIsBeingPrepared")
              : t("identityTaxonomyPanel.localTaxonomySourceUnavailable")}
          </p>
        )}
        {breadcrumb}
        <a href={linkUrl}>
          {!data
            ? t("identityTaxonomyPanel.reviewTaxonomyStatus")
            : link
              ? t("identityTaxonomyPanel.reviewTaxonomySource")
              : t("identityTaxonomyPanel.linkTaxonomySource")}
        </a>
        {link && !valid && (
          <p>
            {link.stale
              ? t(
                  "identityTaxonomyPanel.identityChangedSinceSourceConfirmation",
                )
              : (data.message ??
                t("identityTaxonomyPanel.taxonomySourceIsUnavailableOr"))}
          </p>
        )}
        {valid && (
          <>
            <p>
              <a
                href={`#/taxonomy?taxon=${link.evidence.classification.at(-1)?.source_taxon_id ?? ""}`}
              >
                {t("identityTaxonomyPanel.viewInTaxonomy")}
              </a>
            </p>
            <Related data={data} />
          </>
        )}
      </section>
    );
  return (
    <section
      className="taxonomy-panel"
      aria-label={t("identityTaxonomyPanel.taxonomySource")}
    >
      <h3>{t("identityTaxonomyPanel.taxonomySource")}</h3>
      <p>{t("identityTaxonomyPanel.linkAReviewedWfoClassification")}</p>
      {!current && (
        <p role="status">{t("identityTaxonomyPanel.loadingTaxonomySource")}</p>
      )}
      {current?.failed && (
        <p role="alert">
          {t("identityTaxonomyPanel.couldNotLoadTaxonomySource")}
        </p>
      )}
      <div className="actions">
        {canWrite && onRecheck && (
          <ActionButton
            icon="refresh"
            type="button"
            disabled={busy}
            onClick={onRecheck}
          >
            {t("identityTaxonomyPanel.recheck")}
          </ActionButton>
        )}
        <button
          type="button"
          className="button--secondary"
          disabled={busy}
          onClick={() => {
            setAttempt(attempt + 1);
            setCandidate(null);
            setCandidates(null);
            setSubmitted(null);
            setError(null);
          }}
        >
          {t("identityTaxonomyPanel.reloadTaxonomy")}
        </button>
        {canWrite && collapseSearch && data?.source_available && (
          <ActionButton
            icon="search"
            variant="secondary"
            type="button"
            aria-expanded={searchOpen}
            onClick={() => {
              setSearchOpen((prev) => !prev);
            }}
          >
            {searchOpen
              ? t("identityTaxonomyPanel.hideWfoSearch")
              : t("identityTaxonomyPanel.searchWfoNames")}
          </ActionButton>
        )}
      </div>
      {canWrite && conflict && (
        <ActionButton
          icon="refresh"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            void refreshIdentity();
          }}
        >
          {t("identityTaxonomyPanel.refreshIdentityAndReviewAgain")}
        </ActionButton>
      )}
      {reviewedIdentity && (
        <p className="taxonomy-reviewed-identity">
          {t("identityTaxonomyPanel.refreshedLocalIdentity")}{" "}
          <BotanicalName
            label={reviewedIdentity.display_label}
            scientificName={reviewedIdentity.scientific_name}
          />
          {reviewedIdentity.common_name
            ? ` · ${reviewedIdentity.common_name}`
            : ""}
        </p>
      )}
      {data && (
        <>
          {!data.source_available && (
            <p>
              {preparingSource
                ? t("identityTaxonomyPanel.referenceDataIsBeingPrepared")
                : t("identityTaxonomyPanel.taxonomySourceUnavailable", {
                    value: data.message ?? "",
                  }).trim()}
            </p>
          )}
          {data.source && (
            <p>
              {t("identityTaxonomyPanel.worldFloraOnline", {
                version: data.source.version,
              })}{" "}
              <a href={data.source.license} target="_blank" rel="noreferrer">
                {"CC0"}
              </a>{" "}
              ·{" "}
              <a
                href="https://zenodo.org/records/20782718"
                target="_blank"
                rel="noreferrer"
              >
                {t("identityTaxonomyPanel.sourceRelease")}
              </a>
            </p>
          )}
          {link && (
            <>
              <h4>{t("identityTaxonomyPanel.confirmedSourceName")}</h4>
              <p>
                {link.evidence.taxon.scientific_name}{" "}
                {link.evidence.taxon.authorship} · {link.evidence.taxon.rank} ·{" "}
                {link.evidence.taxon.taxonomic_status} ·{" "}
                {link.evidence.taxon.source_taxon_id}
              </p>
              <p>
                {t("identityTaxonomyPanel.confirmedRelease", {
                  version: link.evidence.source.version,
                  localeDateString: formatDate(
                    new Date(link.confirmed_at),
                    undefined,
                    "device",
                  ),
                })}
              </p>
              {link.evidence.taxon.taxonomic_status === "synonym" && (
                <p>
                  {t("identityTaxonomyPanel.wfoTreatsThisNameAs")}{" "}
                  {link.evidence.classification.at(-1)?.scientific_name}
                  {t("identityTaxonomyPanel.thisIsAdvisory")}
                </p>
              )}
              {!valid && (
                <p>
                  {link.stale
                    ? t(
                        "identityTaxonomyPanel.identityChangedSinceSourceConfirmationReview",
                      )
                    : (data.message ??
                      t(
                        "identityTaxonomyPanel.sourceVersionDiffersFromConfirmed",
                      ))}
                </p>
              )}
              {breadcrumb}
              {canWrite && (
                <button
                  type="button"
                  className="button--secondary"
                  disabled={busy}
                  onClick={() => {
                    void mutate(true);
                  }}
                >
                  {t("identityTaxonomyPanel.unlinkTaxonomySource")}
                </button>
              )}
            </>
          )}
          {!link && (
            <p>{t("identityTaxonomyPanel.noTaxonomySourceIsLinked")}</p>
          )}
          {canWrite && data.source_available && searchOpen && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setCandidates(null);
                setCandidate(null);
                setError(null);
                if (query.trim().length < 2) {
                  setSubmitted(null);
                  setError(t("identityTaxonomyPanel.enterAtLeast2Characters"));
                } else setSubmitted({ query: query.trim() });
              }}
            >
              <label className="taxonomy-search">
                <FieldLabel as="span" required>
                  {t("identityTaxonomyPanel.searchWfoNames")}
                </FieldLabel>
                <input
                  value={query}
                  minLength={2}
                  maxLength={200}
                  required
                  disabled={busy}
                  onChange={(event) => {
                    setQuery(event.target.value);
                  }}
                />
              </label>
              <ActionButton
                icon="search"
                variant="secondary"
                type="submit"
                disabled={busy}
              >
                {t("identityTaxonomyPanel.searchTaxonomySource")}
              </ActionButton>
            </form>
          )}
          {submitted && !candidates && !error && (
            <p role="status">
              {t("identityTaxonomyPanel.searchingLocalSource")}
            </p>
          )}
          {candidate && (
            <div className="notice">
              <h4 ref={reviewHeadingRef} tabIndex={-1}>
                {t("identityTaxonomyPanel.reviewExactSourceTaxon")}
              </h4>
              <p>
                {candidate.taxon.scientific_name} {candidate.taxon.authorship} ·{" "}
                {candidate.taxon.source_taxon_id} · {candidate.taxon.rank} ·{" "}
                {candidate.taxon.taxonomic_status}
              </p>
              {candidate.taxon.taxonomic_status === "synonym" && (
                <p>
                  {t("identityTaxonomyPanel.wfoTreatsThisNameAs")}{" "}
                  {candidate.classification.at(-1)?.scientific_name}.
                </p>
              )}
              <ol className="taxonomy-path">
                {candidate.classification.map((taxon) => (
                  <li key={taxon.source_taxon_id}>
                    {taxon.scientific_name} · {taxon.rank}
                  </li>
                ))}
              </ol>
              {!candidate.classification.length && (
                <p>{t("identityTaxonomyPanel.thisSourceNameHasNo")}</p>
              )}
              {link && link.evidence.taxon.source_taxon_id !== candidateId && (
                <p>
                  {t(
                    "identityTaxonomyPanel.confirmationReplacesTheCurrentTaxonomy",
                    { scientific_name: link.evidence.taxon.scientific_name },
                  )}
                </p>
              )}
              <button
                className="button--primary"
                type="button"
                disabled={
                  busy ||
                  conflict ||
                  !data.source_available ||
                  !candidate.classification.length
                }
                onClick={() => {
                  void mutate();
                }}
              >
                {t("identityTaxonomyPanel.confirmTaxonomyLink")}
              </button>
            </div>
          )}
          {candidates && (
            <>
              <p>
                {candidates.length
                  ? t("identityTaxonomyPanel.selectACandidateToInspect")
                  : t("identityTaxonomyPanel.noSourceCandidatesMatchThis")}
              </p>
              <ul>
                {candidates.map((item) => (
                  <li key={item.taxon.source_taxon_id}>
                    <button
                      type="button"
                      className="button--secondary"
                      aria-pressed={
                        candidate?.taxon.source_taxon_id ===
                        item.taxon.source_taxon_id
                      }
                      onClick={() => {
                        focusReview.current = true;
                        proposalDone.current = true;
                        setCandidate(item);
                      }}
                    >
                      {item.taxon.scientific_name} {item.taxon.authorship} ·{" "}
                      {item.taxon.rank} · {item.taxon.taxonomic_status} ·{" "}
                      {item.taxon.source_taxon_id}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {valid && <Related data={data} />}
        </>
      )}
      {typeof error === "string" ? (
        <p role="alert">{error}</p>
      ) : (
        error && <WfoSearchNotice failure={error} />
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
function Related({ data }: { data: IdentityTaxonomy }) {
  return (
    <section aria-label={t("identityTaxonomyPanel.relatedInMyCollection")}>
      <h4>{t("identityTaxonomyPanel.relatedInMyCollection")}</h4>
      <p>{t("identityTaxonomyPanel.taxonomicClassificationWithoutAClaim")}</p>
      {data.related?.length ? (
        <ul>
          {data.related.map((peer) => (
            <li key={peer.identity.id}>
              <a href={`#/identities/${peer.identity.id}`}>
                {peer.identity.display_label}
              </a>{" "}
              · {peer.relation}
            </li>
          ))}
        </ul>
      ) : (
        <p>{t("identityTaxonomyPanel.noOtherRepresentedIdentitiesShare")}</p>
      )}
    </section>
  );
}
