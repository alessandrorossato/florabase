import { FieldLabel } from "../components/FieldLabel";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  DEFAULT_WCVP_VERSION,
  getRangeSource,
  searchWcvpTaxa,
  confirmWcvpTaxon,
  createRangeProposal,
  listRangeProposals,
  applyRangeProposal,
  type SourceStatus,
  type WcvpTaxon,
  type WcvpVersion,
  type RangeProposal,
} from "./enrichment-api";
import "./native-range-enrichment.css";
import { getT } from "../i18n";
import { botanicalProfilesCatalog } from "../i18n/catalogs/botanicalProfiles";
import { formatDateTime } from "../i18n/format";
const t = getT(botanicalProfilesCatalog);

/** Spelling aside: Kew writes the hybrid sign and "subsp.". */
function nameKey(name: string): string {
  return name
    .toLowerCase()
    .replaceAll("×", " ")
    .split(/\s+/)
    .filter((word) => word && word !== "x")
    .map((word) => (word === "ssp." ? "subsp." : word))
    .join(" ");
}

/** The results with exactly this name, or else with this name in Kew's spelling. */
function sameName(taxa: WcvpTaxon[], name: string): WcvpTaxon[] {
  const literal = taxa.filter(
    (taxon) => taxon.name.toLowerCase() === name.trim().toLowerCase(),
  );
  return literal.length > 0
    ? literal
    : taxa.filter((taxon) => nameKey(taxon.name) === nameKey(name));
}

/** The name to propose: the one accepted record of this exact name, or where all of them lead. */
function onlyCandidate(taxa: WcvpTaxon[], name: string): WcvpTaxon | null {
  const exact = sameName(taxa, name);
  const accepted = exact.filter(
    (taxon) => taxon.link_target?.external_id === taxon.external_id,
  );
  if (accepted.length > 0) return accepted.length === 1 ? accepted[0] : null;
  const targets = new Set(exact.map((taxon) => taxon.link_target?.external_id));
  return targets.size === 1 && exact[0].link_target ? exact[0] : null;
}

function isWithdrawnMapping(error: ApiError) {
  const { body } = error;
  if (
    error.status !== 409 ||
    !body ||
    typeof body !== "object" ||
    !("detail" in body)
  )
    return false;
  const { detail } = body;
  return (
    !!detail &&
    typeof detail === "object" &&
    "code" in detail &&
    detail.code === "native_range_mapping_withdrawn"
  );
}

export function NativeRangeEnrichmentPanel({
  identityId,
  scientificName = "",
  startOpen = false,
  onApplied,
}: {
  identityId: string;
  /** Fills the search and, while no name is confirmed, runs it. */
  scientificName?: string;
  startOpen?: boolean;
  onApplied: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [open, setOpen] = useState(startOpen);
  const [version, setVersion] = useState<WcvpVersion>(DEFAULT_WCVP_VERSION);
  const [source, setSource] = useState<SourceStatus | null>(null);
  const [query, setQuery] = useState(scientificName);
  const [taxa, setTaxa] = useState<WcvpTaxon[]>([]);
  const [searched, setSearched] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [candidate, setCandidate] = useState<WcvpTaxon | null>(null);
  const [proposal, setProposal] = useState<RangeProposal | null>(null);
  const [history, setHistory] = useState<RangeProposal[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [attempt, setAttempt] = useState(0);
  const feedback = useRef<HTMLParagraphElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const touched = useRef(false);
  const operation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const loading = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!authorized || !open) return;
    const abort = new AbortController();
    loading.current = abort;
    void Promise.all([
      getRangeSource(identityId, capability, abort.signal, version),
      listRangeProposals(identityId, capability, abort.signal),
    ])
      .then(async ([status, previous]) => {
        if (abort.signal.aborted) return;
        setSource(status);
        setHistory(previous);
        const confirmed =
          status.link &&
          !status.link.stale &&
          status.link.source.version === version;
        if (!status.available || confirmed || scientificName.trim().length < 2)
          return;
        const results = await searchWcvpTaxa(
          identityId,
          scientificName,
          capability,
          abort.signal,
          version,
        );
        abort.signal.throwIfAborted();
        // What the owner typed or searched meanwhile wins.
        if (touched.current) return;
        setTaxa(results);
        setCandidate(onlyCandidate(results, scientificName));
        setSearched(true);
      })
      .catch((err: unknown) => {
        if (abort.signal.aborted || isExpectedAuthCancellation(err)) return;
        if (err instanceof ApiError && err.status === 401) sessionExpired();
        else setError(t("nativeRangeEnrichmentPanel.couldNotLoadTheSource"));
      });
    return () => {
      abort.abort();
    };
  }, [
    authorized,
    capability,
    open,
    identityId,
    scientificName,
    version,
    attempt,
    sessionExpired,
  ]);
  useEffect(() => {
    if (source?.available) search.current?.focus();
  }, [source?.available]);
  useEffect(() => {
    if (error || success) feedback.current?.focus();
  }, [error, success]);
  useEffect(
    () => () => {
      operation.current++;
      controller.current?.abort();
    },
    [identityId],
  );

  if (!isPresentationRetainedState(auth.state)) return null;
  const csrf = activeCsrfToken(auth.state);
  const target = candidate?.link_target;
  // Names that only start the same way stay folded while the plant's own name can be linked.
  const same = sameName(taxa, query);
  const shown =
    !showAll && same.some((taxon) => taxon.link_target) ? same : taxa;

  async function retrieveProposal() {
    const next = await createRangeProposal(
      identityId,
      csrf,
      capability,
      version,
    );
    setProposal(next);
    setSelected(
      next.choices.filter((c) => c.change === "ADD").map((c) => c.place_id),
    );
    setHistory(await listRangeProposals(identityId, capability));
    return next;
  }

  async function run(action: () => Promise<void>) {
    if (busy || !csrf) return;
    const current = ++operation.current;
    // An older status answer must not replace what this action is about to change.
    if (source) loading.current?.abort();
    setBusy(true);
    setError("");
    setSuccess("");
    setConfirming(false);
    try {
      await action();
    } catch (err: unknown) {
      if (operation.current !== current) return;
      if (err instanceof ApiError && err.status === 401) auth.sessionExpired();
      else if (err instanceof ApiError && isWithdrawnMapping(err))
        setError(t("nativeRangeEnrichmentPanel.theHistoricalCostaRicaMapping"));
      else
        setError(
          err instanceof ApiError && err.status === 409
            ? t("nativeRangeEnrichmentPanel.thisProposalOrItsDestination")
            : t("nativeRangeEnrichmentPanel.theTrustedSourceRequestFailed"),
        );
    } finally {
      if (operation.current === current) setBusy(false);
    }
  }

  return (
    <section
      className="range-enrichment"
      aria-label={t("nativeRangeEnrichmentPanel.trustedNativeRangeSource")}
    >
      {!open ? (
        <button
          type="button"
          className="button--secondary"
          onClick={() => {
            setOpen(true);
          }}
        >
          {t("nativeRangeEnrichmentPanel.checkTrustedSource")}
        </button>
      ) : (
        <>
          <h5>{t("nativeRangeEnrichmentPanel.reviewSourceRange")}</h5>
          <p>{t("nativeRangeEnrichmentPanel.compareKewWcvpEvidenceWith")}</p>
          <div className="field">
            <FieldLabel htmlFor={`wcvp-version-${identityId}`}>
              {t("nativeRangeEnrichmentPanel.wcvpSourceVersion")}
            </FieldLabel>
            <select
              id={`wcvp-version-${identityId}`}
              value={version}
              disabled={busy}
              onChange={(event) => {
                const next = event.currentTarget.value;
                if (next !== "15" && next !== "16") return;
                controller.current?.abort();
                setVersion(next);
                touched.current = false;
                setQuery(scientificName);
                setShowAll(false);
                setSource(null);
                setTaxa([]);
                setCandidate(null);
                setSearched(false);
                setProposal(null);
                setSelected([]);
                setConfirming(false);
                setError("");
                setSuccess("");
              }}
            >
              <option value="16">
                {t("nativeRangeEnrichmentPanel.wcvpV16Default")}
              </option>
              <option value="15">
                {t("nativeRangeEnrichmentPanel.wcvpV15")}
              </option>
            </select>
            <p>{t("nativeRangeEnrichmentPanel.choosingAVersionOnlyChanges")}</p>
          </div>
          {!source && !error && (
            <p role="status">
              {t("nativeRangeEnrichmentPanel.loadingSourceStatus")}
            </p>
          )}
          {error && (
            <p
              ref={feedback}
              tabIndex={-1}
              role="alert"
              className="notice notice--error"
            >
              {error}
            </p>
          )}
          {success && (
            <p
              ref={feedback}
              tabIndex={-1}
              role="status"
              className="notice notice--success"
            >
              {success}
            </p>
          )}
          <button
            type="button"
            className="button--secondary"
            disabled={busy}
            onClick={() => {
              setError("");
              setAttempt((a) => a + 1);
            }}
          >
            {t("nativeRangeEnrichmentPanel.retrySourceStatus")}
          </button>
          {source && !source.available && (
            <p className="notice">
              {source.preparing
                ? t("nativeRangeEnrichmentPanel.recordedRangesRemainUsable", {
                    value: source.message ?? "",
                  }).trim()
                : t(
                    "nativeRangeEnrichmentPanel.recordedRangesRemainUsableAsk",
                    { value: source.message ?? "" },
                  ).trim()}
            </p>
          )}
          {source?.source && (
            <details className="range-source">
              <summary>
                {t("nativeRangeEnrichmentPanel.kewWcvpVSourceAnd", {
                  version: source.source.version,
                })}
              </summary>
              <p>
                {t(
                  "nativeRangeEnrichmentPanel.archiveRetrievedCompleteLocalSnapshot",
                  { retrieved_at: source.source.retrieved_at },
                )}
              </p>
              <p>{source.source.citation}</p>
              <p>
                <a
                  href={source.source.license}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("nativeRangeEnrichmentPanel.ccBy")}
                </a>{" "}
                ·{" "}
                <a
                  href={source.source.archive_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("nativeRangeEnrichmentPanel.officialArchive")}
                </a>
              </p>
              <p className="range-checksum">
                {t("nativeRangeEnrichmentPanel.sha256", {
                  checksum: source.source.checksum,
                })}
              </p>
              <p>
                {t(
                  "nativeRangeEnrichmentPanel.florabaseMapsOnlyReviewedEquivalent",
                )}
              </p>
            </details>
          )}
          {source?.link && (
            <p>
              {t.rich("nativeRangeEnrichmentPanel.confirmedTaxonWcvpV", {
                name: source.link.taxon.name,
                authorship: source.link.taxon.authorship,
                rank: source.link.taxon.rank,
                version: source.link.source.version,
                external_id: source.link.taxon.external_id,
                strong: (chunks) => <strong>{chunks}</strong>,
              })}
              {source.link.stale &&
                t("nativeRangeEnrichmentPanel.identityOrSourceChangedConfirm")}
            </p>
          )}
          {source?.available && (
            <>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  touched.current = true;
                  void run(async () => {
                    controller.current?.abort();
                    const abort = new AbortController();
                    controller.current = abort;
                    const results = await searchWcvpTaxa(
                      identityId,
                      query,
                      capability,
                      abort.signal,
                      version,
                    );
                    if (abort.signal.aborted) return;
                    setTaxa(results);
                    setSearched(true);
                    setCandidate(onlyCandidate(results, query));
                  });
                }}
              >
                <div className="field">
                  <FieldLabel required htmlFor={`wcvp-query-${identityId}`}>
                    {t(
                      "nativeRangeEnrichmentPanel.wcvpScientificNameLiteralPrefix",
                    )}
                  </FieldLabel>
                  <input
                    ref={search}
                    id={`wcvp-query-${identityId}`}
                    value={query}
                    minLength={2}
                    maxLength={200}
                    required
                    disabled={busy}
                    onChange={(event) => {
                      touched.current = true;
                      setQuery(event.currentTarget.value);
                      setShowAll(false);
                      setCandidate(null);
                      setTaxa([]);
                      setSearched(false);
                    }}
                  />
                </div>
                <button
                  disabled={busy || query.trim().length < 2}
                  type="submit"
                >
                  {t("nativeRangeEnrichmentPanel.searchWcvpTaxa")}
                </button>
              </form>
              {searched && (
                <fieldset disabled={busy}>
                  <legend>
                    {t("nativeRangeEnrichmentPanel.reviewExactTaxonUpTo")}
                  </legend>
                  {taxa.length === 0 && (
                    <p>
                      {t("nativeRangeEnrichmentPanel.noMatchingTaxonInThis")}
                    </p>
                  )}
                  {shown.map((taxon) => (
                    <label key={taxon.external_id} className="range-taxon">
                      <input
                        type="radio"
                        name={`wcvp-taxon-${identityId}`}
                        disabled={!taxon.link_target}
                        checked={candidate?.external_id === taxon.external_id}
                        onChange={() => {
                          touched.current = true;
                          setCandidate(taxon);
                        }}
                      />
                      <span>
                        <strong>
                          {taxon.name} {taxon.authorship}
                        </strong>
                        <small>
                          {t("nativeRangeEnrichmentPanel.wcvp", {
                            rank: taxon.rank,
                            status: taxon.status,
                            external_id: taxon.external_id,
                          })}
                        </small>
                        {taxon.link_target?.external_id !==
                          taxon.external_id && (
                          <small>
                            {taxon.link_target
                              ? t("nativeRangeEnrichmentPanel.linksAccepted", {
                                  name: `${taxon.link_target.name} ${taxon.link_target.authorship}`.trim(),
                                })
                              : taxon.accepted_id === taxon.external_id
                                ? t("nativeRangeEnrichmentPanel.rankNotLinked")
                                : taxon.accepted_name
                                  ? t(
                                      "nativeRangeEnrichmentPanel.searchAcceptedName",
                                      { name: taxon.accepted_name },
                                    )
                                  : t(
                                      "nativeRangeEnrichmentPanel.noAcceptedName",
                                    )}
                          </small>
                        )}
                      </span>
                    </label>
                  ))}
                  {shown.length < taxa.length && (
                    <button
                      type="button"
                      className="button--secondary"
                      onClick={() => {
                        setShowAll(true);
                        // This button leaves, so the search field takes the focus.
                        search.current?.focus();
                      }}
                    >
                      {t("nativeRangeEnrichmentPanel.showSimilarNames", {
                        count: taxa.length - shown.length,
                      })}
                    </button>
                  )}
                </fieldset>
              )}
              <p role="status" className="field-help">
                {searched &&
                  (taxa.every((taxon) => !taxon.link_target)
                    ? t("nativeRangeEnrichmentPanel.noneCanBeLinked")
                    : t("nativeRangeEnrichmentPanel.resultsFound", {
                        count: shown.length,
                        chosen: target ? "yes" : "no",
                        name: target
                          ? `${target.name} ${target.authorship}`.trim()
                          : "",
                      }))}
              </p>
              {target && (
                <div className="notice">
                  <p>
                    {t.rich("nativeRangeEnrichmentPanel.confirmWcvpVForThis", {
                      name: target.name,
                      authorship: target.authorship,
                      version,
                      external_id: target.external_id,
                      strong: (chunks) => <strong>{chunks}</strong>,
                    })}
                  </p>
                  <button
                    className="button--primary"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      void run(async () => {
                        if (!source.source) return;
                        const link = await confirmWcvpTaxon(
                          identityId,
                          target,
                          source.source.checksum,
                          csrf,
                          capability,
                          version,
                        );
                        setSource({ ...source, link });
                        setCandidate(null);
                        setTaxa([]);
                        setSearched(false);
                        setProposal(null);
                        setSelected([]);
                        const next = await retrieveProposal();
                        setSuccess(
                          next.choices.some((c) => c.change === "ADD")
                            ? t(
                                "nativeRangeEnrichmentPanel.wcvpTaxonConfirmedReview",
                              )
                            : t(
                                "nativeRangeEnrichmentPanel.wcvpTaxonConfirmedNothingToAdd",
                              ),
                        );
                      });
                    }}
                  >
                    {t("nativeRangeEnrichmentPanel.confirmThisTaxon")}
                  </button>
                </div>
              )}
              {source.link &&
                !source.link.stale &&
                source.link.source.version === version && (
                  <button
                    className="button--primary"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      void run(async () => {
                        await retrieveProposal();
                      });
                    }}
                  >
                    {t("nativeRangeEnrichmentPanel.retrieveSourceProposal")}
                  </button>
                )}
            </>
          )}
          {busy && (
            <p role="status">
              {t("nativeRangeEnrichmentPanel.workingWithTrustedSourceEvidence")}
            </p>
          )}
          {proposal && (
            <section
              aria-label={t("nativeRangeEnrichmentPanel.nativeRangeProposal")}
              className="range-proposal"
            >
              <h5>{t("nativeRangeEnrichmentPanel.currentVsProposedRange")}</h5>
              <p>
                {t("nativeRangeEnrichmentPanel.frozenKewWcvpVWcvp", {
                  version: proposal.source.version,
                  name: proposal.taxon.name,
                  authorship: proposal.taxon.authorship,
                  external_id: proposal.taxon.external_id,
                })}
              </p>
              <p>
                {t(
                  "nativeRangeEnrichmentPanel.evidenceRetrievedDestinationRevision",
                  {
                    localeString: formatDateTime(
                      new Date(proposal.retrieved_at),
                      undefined,
                      "device",
                    ),
                    destination_version: String(proposal.destination_version),
                  },
                )}
              </p>
              <details className="range-source">
                <summary>
                  {t(
                    "nativeRangeEnrichmentPanel.exactProposalSourceAndCrosswalk",
                  )}
                </summary>
                <p>{proposal.source.citation}</p>
                <p>{proposal.source.archive_url}</p>
                <p className="range-checksum">
                  {t("nativeRangeEnrichmentPanel.sha256", {
                    checksum: proposal.source.checksum,
                  })}
                </p>
                <p>
                  {t("nativeRangeEnrichmentPanel.crosswalk", {
                    crosswalk_version: proposal.crosswalk_version,
                  })}
                </p>
                <p>
                  {t.rich("nativeRangeEnrichmentPanel.ccBy30Original", {
                    a: (chunks) => (
                      <a
                        href={proposal.source.license}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {chunks}
                      </a>
                    ),
                  })}
                </p>
              </details>
              {proposal.applied_at && (
                <p className="notice">
                  {t("nativeRangeEnrichmentPanel.appliedThisFrozenEvidenceIs", {
                    localeString: formatDateTime(
                      new Date(proposal.applied_at),
                      undefined,
                      "device",
                    ),
                  })}
                  {proposal.application && (
                    <>
                      {" "}
                      {t(
                        "nativeRangeEnrichmentPanel.addedRangesKeptRemovedNone",
                        {
                          length: proposal.application.added.length,
                          length2: String(proposal.application.kept.length),
                        },
                      )}
                    </>
                  )}
                </p>
              )}
              {proposal.choices.length === 0 && (
                <p>
                  {t(
                    "nativeRangeEnrichmentPanel.noCurrentOrApplicableProposed",
                  )}
                </p>
              )}
              <ul className="range-proposal-list">
                {proposal.choices.map((choice) => (
                  <li key={choice.place_id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={selected.includes(choice.place_id)}
                        disabled={
                          busy ||
                          Boolean(proposal.applied_at) ||
                          choice.change === "CURRENT-ONLY"
                        }
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          setConfirming(false);
                          setSelected((ids) =>
                            checked
                              ? [...ids, choice.place_id]
                              : ids.filter((id) => id !== choice.place_id),
                          );
                        }}
                      />
                      <span>
                        <strong>
                          {choice.change}: {choice.name}
                        </strong>
                        <small>{choice.path}</small>
                        {choice.coverage === "part" && (
                          <small>
                            {choice.areas && choice.areas.length > 0
                              ? t("nativeRange.partOfCountryAreas", {
                                  areas: choice.areas.join(", "),
                                })
                              : t("nativeRange.partOfCountry")}
                          </small>
                        )}
                        {choice.change === "CURRENT-ONLY" && (
                          <small>
                            {t(
                              "nativeRangeEnrichmentPanel.recordedRangeAbsentFromApplicable",
                            )}
                          </small>
                        )}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <details>
                <summary>
                  {t("nativeRangeEnrichmentPanel.originalSourceEvidence", {
                    length: String(proposal.assertions.length),
                  })}
                </summary>
                {proposal.assertions.length === 0 && (
                  <p>
                    {t(
                      "nativeRangeEnrichmentPanel.noDistributionAssertionsForThis",
                    )}
                  </p>
                )}
                <ul className="range-proposal-list">
                  {proposal.assertions.map((assertion) => (
                    <li key={assertion.assertion_id}>
                      <strong>
                        {assertion.status === "native"
                          ? t("nativeRangeEnrichmentPanel.native")
                          : assertion.status === "introduced"
                            ? t(
                                "nativeRangeEnrichmentPanel.introducedContextOnly",
                              )
                            : t(
                                "nativeRangeEnrichmentPanel.qualifiedContextOnly",
                              )}
                        :{" "}
                        {assertion.original.area ||
                          t("nativeRangeEnrichmentPanel.unnamedArea")}{" "}
                        (
                        {assertion.original.area_code_l3 ||
                          t("nativeRangeEnrichmentPanel.noLevel3Code")}
                        )
                      </strong>
                      <small>
                        {assertion.mapping === "equivalent"
                          ? t("nativeRangeEnrichmentPanel.mappedEquivalentUnit")
                          : assertion.mapping === "part_of_country"
                            ? t(
                                "nativeRangeEnrichmentPanel.mappedPartOfCountry",
                              )
                            : t("nativeRangeEnrichmentPanel.unmappedSource")}
                        {assertion.note.trim() ? ` · ${assertion.note}` : ""}
                      </small>
                      <small>
                        {t(
                          "nativeRangeEnrichmentPanel.assertionIntroducedExtinctDoubtfulTdwg",
                          {
                            assertion_id: assertion.assertion_id,
                            introduced: assertion.original.introduced,
                            extinct: assertion.original.extinct,
                            location_doubtful:
                              assertion.original.location_doubtful,
                            region_code_l2: assertion.original.region_code_l2,
                          },
                        )}
                      </small>
                    </li>
                  ))}
                </ul>
              </details>
              {!proposal.applied_at && (
                <>
                  <button
                    className="button--primary"
                    type="button"
                    disabled={busy || selected.length === 0}
                    onClick={() => {
                      setConfirming(true);
                    }}
                  >
                    {t("nativeRangeEnrichmentPanel.applyReviewedChanges")}
                  </button>
                  {confirming && (
                    <div
                      className="notice"
                      role="region"
                      aria-label={t(
                        "nativeRangeEnrichmentPanel.confirmNativeRangeApply",
                      )}
                    >
                      <p>
                        {t(
                          "nativeRangeEnrichmentPanel.addSelectedRangesKeepAll",
                          {
                            length: proposal.choices.filter(
                              (c) =>
                                selected.includes(c.place_id) &&
                                c.change === "ADD",
                            ).length,
                            length2: proposal.current_ids.length,
                            version: proposal.source.version,
                          },
                        )}
                      </p>
                      <button
                        className="button--primary"
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          void run(async () => {
                            const result = await applyRangeProposal(
                              identityId,
                              proposal.id,
                              selected,
                              csrf,
                              capability,
                            );
                            setProposal({
                              ...proposal,
                              applied_at: result.applied_at,
                              application: result,
                            });
                            setSuccess(
                              t(
                                "nativeRangeEnrichmentPanel.appliedAdditionsKeptExistingRanges",
                                {
                                  length: result.added.length,
                                  length2: result.kept.length,
                                },
                              ),
                            );
                            onApplied();
                            try {
                              setHistory(
                                await listRangeProposals(
                                  identityId,
                                  capability,
                                ),
                              );
                            } catch (err: unknown) {
                              if (err instanceof ApiError && err.status === 401)
                                auth.sessionExpired();
                              else
                                setError(
                                  t(
                                    "nativeRangeEnrichmentPanel.applySucceededRecentProposalsCould",
                                  ),
                                );
                            }
                          });
                        }}
                      >
                        {t("nativeRangeEnrichmentPanel.confirmApply")}
                      </button>
                      <button
                        type="button"
                        className="button--secondary"
                        onClick={() => {
                          setConfirming(false);
                        }}
                      >
                        {t("nativeRangeEnrichmentPanel.cancelApply")}
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          )}
          {history.length > 0 && (
            <details>
              <summary>
                {t("nativeRangeEnrichmentPanel.recentRetainedProposals", {
                  length: String(history.length),
                })}
              </summary>
              <ul>
                {history.map((previous) => (
                  <li key={previous.id}>
                    <button
                      type="button"
                      className="button--secondary"
                      disabled={busy}
                      onClick={() => {
                        setProposal(previous);
                        setSelected(previous.application?.added ?? []);
                        setConfirming(false);
                      }}
                    >
                      {previous.taxon.name} ·{" "}
                      {formatDateTime(
                        new Date(previous.created_at),
                        undefined,
                        "device",
                      )}{" "}
                      ·{" "}
                      {previous.applied_at
                        ? t("nativeRangeEnrichmentPanel.applied")
                        : t("nativeRangeEnrichmentPanel.reviewPending")}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
