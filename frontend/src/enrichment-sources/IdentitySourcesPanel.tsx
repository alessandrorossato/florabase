import { useEffect, useRef, useState, type ReactNode } from "react";

import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { getT } from "../i18n";
import { enrichmentSourcesCatalog } from "../i18n/catalogs/enrichmentSources";
import { dateTimeFormat } from "../i18n/format";
import { saveLocalCopy } from "../media/api";
import {
  acceptCommonsPhotoSuggestion,
  dismissCommonsPhotoSuggestion,
  getIdentitySources,
  refreshIdentitySources,
  retryIdentitySource,
  setIdentitySourceExcluded,
  type IdentitySource,
  type IdentitySources,
  type NameSuggestion,
  type PhotoSuggestion,
} from "./api";
import { IdentityDiagnosticsDetails } from "./IdentityDiagnosticsDetails";
import {
  isOnlineChecking,
  sourceFills,
  sourceName,
  statusLabel,
  statusTone,
} from "./labels";
import { reasonAction, reasonExplanation } from "./reasons";
import "./enrichment-sources.css";
const t = getT(enrichmentSourcesCatalog);

const POLL_INTERVAL_MS = 1500;
// One minute: several languages of Wikipedia take turns, two seconds apart.
const MAX_POLL_ATTEMPTS = 40;

function isSafeHttpsUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function conflictMessage(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  if (typeof error.body === "object" && error.body !== null) {
    const detail = (error.body as { detail?: unknown }).detail;
    if (
      typeof detail === "object" &&
      detail !== null &&
      typeof (detail as { message?: unknown }).message === "string"
    ) {
      return (detail as { message: string }).message;
    }
    if (typeof detail === "string") return detail;
  }
  return null;
}

/** What the identity holds from the sources, to say what each one added. */
export interface SourceContributions {
  /** Every recorded native area, and how many of them came from WCVP. */
  ranges: { total: number; fromWcvp: number } | null;
  description: "wikipedia" | "other" | null;
}

function addedText(
  source: IdentitySource,
  contributions: SourceContributions | null,
): string {
  switch (source.key) {
    case "wfo":
      return t("added.wfo");
    case "gbif":
      return t("added.gbif");
    case "wikidata":
      return t("added.wikidata");
    case "commons":
      return source.reason_code === "photo_added"
        ? t("added.commons")
        : t("added.linked");
    case "wikipedia":
      if (contributions?.description === "wikipedia")
        return t("added.wikipedia");
      return contributions?.description
        ? t("added.wikipediaKept")
        : t("added.linked");
    case "wcvp": {
      const ranges = contributions?.ranges;
      if (!ranges) return sourceFills(source.key);
      if (ranges.fromWcvp > 0)
        return t("added.wcvp", { count: ranges.fromWcvp });
      return ranges.total > 0 ? t("added.wcvpKept") : t("added.wcvpEmpty");
    }
    default:
      return t("added.linked");
  }
}

function isActive(source: IdentitySource): boolean {
  return (
    source.enabled &&
    !source.excluded &&
    source.availability === "ready" &&
    !isOnlineChecking(source)
  );
}

/** WCVP is linked, says nothing is wrong, and yet no native range is recorded. */
function rangeStillEmpty(
  source: IdentitySource,
  contributions: SourceContributions | null,
): boolean {
  return (
    source.key === "wcvp" &&
    source.status === "linked" &&
    !source.reason_code &&
    !source.range_accepted &&
    contributions?.ranges?.total === 0
  );
}

/** Identity → Reference: what needs the owner, what is known, what each source added, and the rest. */
export function IdentitySourcesPanel({
  identityId,
  csrfToken,
  onChanged,
  onOpenWfoReview,
  onOpenGbifReview,
  onReviewRange,
  onReviewWcvp,
  onEditName,
  refreshKey = "",
  contributions = null,
  staleLink = false,
  facts,
  advanced,
  advancedOpen = false,
  onAdvancedOpenChange,
}: {
  identityId: string;
  csrfToken: string;
  onChanged: () => void;
  onOpenWfoReview?: () => void;
  /** Opens Advanced at the GBIF link; without it the action is a plain link to this tab. */
  onOpenGbifReview?: () => void;
  /** Opens the native range editor, where the open areas are listed. */
  onReviewRange?: () => void;
  /** Opens the native range editor with the Kew name search already started. */
  onReviewWcvp?: () => void;
  onEditName?: (suggestion?: NameSuggestion | null) => void;
  /** Reads the sources again when it changes, without losing what is open below. */
  refreshKey?: string;
  contributions?: SourceContributions | null;
  /** The identity was renamed after its WFO link was confirmed. */
  staleLink?: boolean;
  /** "What we know", between the open points and the sources. */
  facts?: ReactNode;
  /** The technical panels; they are built only once the owner opens them. */
  advanced?: ReactNode;
  advancedOpen?: boolean;
  onAdvancedOpenChange?: (open: boolean) => void;
}) {
  const auth = useAuth();
  const { capability } = auth;
  const readOnly =
    auth.state.status !== "authenticated" ||
    !auth.state.session.owner ||
    auth.state.session.demo_readonly;
  const [data, setData] = useState<IdentitySources | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [retryingKey, setRetryingKey] = useState<string | null>(null);
  const [diagnosticsRefreshKey, setDiagnosticsRefreshKey] = useState(0);
  const [photoBusy, setPhotoBusy] = useState<"accept" | "dismiss" | null>(null);
  const [pollingOnline, setPollingOnline] = useState(false);
  const [advancedSeen, setAdvancedSeen] = useState(advancedOpen);
  if (advancedOpen && !advancedSeen) setAdvancedSeen(true);
  const onChangedRef = useRef(onChanged);
  useEffect(() => {
    onChangedRef.current = onChanged;
  }, [onChanged]);

  useEffect(() => {
    const controller = new AbortController();
    getIdentitySources(identityId, capability, controller.signal)
      .then((value) => {
        // An unexpected answer (older server) must not break the identity page.
        if (!Array.isArray(value.sources)) throw new TypeError("sources");
        setData(value);
        setPollingOnline(value.online_pending);
        // Only a failed read is answered by a good one; a failed action stays on the page.
        setError((current) =>
          current === t("panel.loadFailed") ? null : current,
        );
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(caught))
          return;
        setError(t("panel.loadFailed"));
      });
    return () => {
      controller.abort();
    };
  }, [identityId, capability, refreshKey]);

  useEffect(() => {
    if (!pollingOnline) return;
    let cancelled = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = () => {
      attempts += 1;
      getIdentitySources(identityId, capability)
        .then((value) => {
          if (cancelled || !Array.isArray(value.sources)) return;
          setData(value);
          if (!value.online_pending) {
            setPollingOnline(false);
            onChangedRef.current();
            return;
          }
          if (attempts < MAX_POLL_ATTEMPTS) {
            timer = setTimeout(poll, POLL_INTERVAL_MS);
          } else {
            setPollingOnline(false);
          }
        })
        .catch(() => {
          if (!cancelled) setPollingOnline(false);
        });
    };

    timer = setTimeout(poll, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [pollingOnline, identityId, capability]);

  async function run(action: () => Promise<IdentitySources>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await action();
      setData(next);
      setPollingOnline(next.online_pending);
      setDiagnosticsRefreshKey((n) => n + 1);
      onChanged();
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught))
        setError(t("panel.refreshFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function handleRetrySource(targetKey: string) {
    setRetryingKey(targetKey);
    setError(null);
    setNotice(null);
    try {
      const next = await retryIdentitySource(
        identityId,
        targetKey,
        csrfToken,
        capability,
      );
      setData(next);
      setPollingOnline(next.online_pending);
      setDiagnosticsRefreshKey((n) => n + 1);
      onChanged();
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught)) {
        setError(conflictMessage(caught) ?? t("panel.retryFailed"));
      }
    } finally {
      setRetryingKey(null);
    }
  }

  function renderNextAction(source: IdentitySource) {
    if (source.excluded || !source.enabled) return null;
    const action = reasonAction({
      sourceKey: source.key,
      status: source.status,
      reasonCode: source.reason_code,
      availability: source.availability,
    });
    if (!action || action.kind === "review_photo") return null;

    if (action.kind === "retry") {
      if (readOnly) return null;
      const targetKey = action.retrySourceKey ?? source.key;
      const isRetrying = retryingKey === targetKey;
      return (
        <button
          type="button"
          className="button--secondary identity-sources__reason-action"
          disabled={busy || retryingKey !== null || photoBusy !== null}
          onClick={() => {
            void handleRetrySource(targetKey);
          }}
        >
          {isRetrying ? t("action.retrying") : action.label}
        </button>
      );
    }
    if (action.kind === "open_data_sources") {
      return <a href="#/data-sources">{action.label}</a>;
    }
    if (action.kind === "open_wfo_review") {
      if (!readOnly && onOpenWfoReview) {
        return (
          <button
            type="button"
            className="button--secondary identity-sources__reason-action"
            onClick={onOpenWfoReview}
          >
            {action.label}
          </button>
        );
      }
      return (
        <a
          href={`#/taxonomy?panel=unresolved&identity=${encodeURIComponent(identityId)}`}
        >
          {action.label}
        </a>
      );
    }
    if (action.kind === "open_gbif_review") {
      if (onOpenGbifReview) {
        return (
          <button
            type="button"
            className="button--secondary identity-sources__reason-action"
            onClick={onOpenGbifReview}
          >
            {action.label}
          </button>
        );
      }
      return (
        <a href={`#/identities/${encodeURIComponent(identityId)}?tab=source`}>
          {action.label}
        </a>
      );
    }
    if (action.kind === "edit_name") {
      if (!readOnly && onEditName) {
        return (
          <button
            type="button"
            className="button--secondary identity-sources__reason-action"
            onClick={() => {
              onEditName(null);
            }}
          >
            {action.label}
          </button>
        );
      }
      return null;
    }
    const openRange =
      action.kind === "open_wcvp_review" ? onReviewWcvp : onReviewRange;
    if (!readOnly && openRange) {
      return (
        <button
          type="button"
          className="button--secondary identity-sources__reason-action"
          onClick={openRange}
        >
          {action.label}
        </button>
      );
    }
    return (
      <a
        href={`#/identities/${encodeURIComponent(identityId)}?tab=native-range`}
      >
        {action.label}
      </a>
    );
  }

  async function handleAcceptPhoto() {
    setPhotoBusy("accept");
    setError(null);
    setNotice(null);
    try {
      const next = await acceptCommonsPhotoSuggestion(
        identityId,
        csrfToken,
        capability,
      );
      setData(next);
      const commons = next.sources.find((item) => item.key === "commons");
      if (commons?.media_asset_id) {
        try {
          await saveLocalCopy(commons.media_asset_id, csrfToken, capability);
          setNotice(t("panel.photoAdded"));
        } catch (copyError: unknown) {
          if (!isExpectedAuthCancellation(copyError)) {
            setNotice(t("panel.photoAddedCopyFailed"));
          }
        }
      } else {
        setNotice(t("panel.photoAdded"));
      }
      onChanged();
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught))
        setError(conflictMessage(caught) ?? t("panel.photoActionFailed"));
    } finally {
      setPhotoBusy(null);
    }
  }

  async function handleDismissPhoto() {
    setPhotoBusy("dismiss");
    setError(null);
    setNotice(null);
    try {
      const next = await dismissCommonsPhotoSuggestion(
        identityId,
        csrfToken,
        capability,
      );
      setData(next);
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught))
        setError(conflictMessage(caught) ?? t("panel.photoActionFailed"));
    } finally {
      setPhotoBusy(null);
    }
  }

  function refreshAll() {
    void run(() => refreshIdentitySources(identityId, csrfToken, capability));
  }

  function renderPhotoSuggestion(suggestion: PhotoSuggestion) {
    return (
      <div className="identity-sources__photo-suggestion">
        {isSafeHttpsUrl(suggestion.thumbnail_url) && (
          <img
            className="identity-sources__photo-thumb"
            src={suggestion.thumbnail_url}
            alt={t("panel.photoSuggestionAlt", {
              title: suggestion.file_title,
            })}
            referrerPolicy="no-referrer"
          />
        )}
        <div className="identity-sources__photo-meta">
          {suggestion.author && (
            <p>
              {t("panel.photoAuthor", {
                author: suggestion.author,
              })}
            </p>
          )}
          {suggestion.licence_label && (
            <p>
              {isSafeHttpsUrl(suggestion.licence_url) ? (
                <a
                  href={suggestion.licence_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("panel.photoLicence", {
                    licence: suggestion.licence_label,
                  })}
                </a>
              ) : (
                t("panel.photoLicence", {
                  licence: suggestion.licence_label,
                })
              )}
            </p>
          )}
          {isSafeHttpsUrl(suggestion.file_page_url) && (
            <p>
              <a
                href={suggestion.file_page_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("panel.photoViewCommons")}
              </a>
            </p>
          )}
          {!readOnly && (
            <div className="identity-sources__photo-actions">
              <button
                className="button--primary"
                type="button"
                disabled={busy || photoBusy !== null}
                onClick={() => {
                  void handleAcceptPhoto();
                }}
              >
                {photoBusy === "accept"
                  ? t("panel.photoAdding")
                  : t("panel.photoAdd")}
              </button>
              <button
                type="button"
                className="button--secondary"
                disabled={busy || photoBusy !== null}
                onClick={() => {
                  void handleDismissPhoto();
                }}
              >
                {t("panel.photoDismiss")}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const sources = data?.sources ?? [];
  const wfoSource = sources.find((source) => source.key === "wfo");
  const wcvpSource = sources.find((source) => source.key === "wcvp");
  const wcvpLinked =
    wcvpSource?.status === "linked" &&
    wcvpSource.enabled &&
    !wcvpSource.excluded;
  const wfoUnplaced =
    wfoSource?.enabled &&
    !wfoSource.excluded &&
    wfoSource.status === "not_found" &&
    wfoSource.reason_code === "wfo_status_unplaced";

  function renderReason(source: IdentitySource) {
    const explanation = reasonExplanation(
      source.reason_code ??
        (source.availability !== "ready" ? source.availability : null),
      source.reason,
      source.key,
      { status: source.status, wcvpLinked },
    );
    const nextAction = renderNextAction(source);
    const showKewFallbackNote =
      source.key === "wcvp" && wcvpLinked && wfoUnplaced;
    if (!explanation.headline && !nextAction && !showKewFallbackNote)
      return null;
    return (
      <div className="identity-sources__reason-block">
        {explanation.headline && (
          <p className="identity-sources__reason">{explanation.headline}</p>
        )}
        {explanation.detail && (
          <p className="field-help identity-sources__reason">
            {explanation.detail}
          </p>
        )}
        {showKewFallbackNote && (
          <p className="field-help identity-sources__reason">
            {t("added.wcvpFallback")}
          </p>
        )}
        {nextAction}
      </div>
    );
  }

  const attention = sources.filter(
    (source) =>
      !source.excluded &&
      (Boolean(source.photo_suggestion) ||
        (isActive(source) &&
          (source.status === "needs_review" ||
            source.status === "failed" ||
            source.reason_code === "native_range_unplaced" ||
            rangeStillEmpty(source, contributions)))),
  );
  const attentionKeys = new Set(attention.map((source) => source.key));
  // The WFO source may already ask for the same review.
  const showStaleLink = staleLink && !attentionKeys.has("wfo");
  const attentionCount = attention.length + (showStaleLink ? 1 : 0);

  return (
    <div className="identity-reference-tab">
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {data && (
        <section
          className="identity-attention"
          aria-labelledby="identity-attention"
        >
          <h3 id="identity-attention">
            {t("attention.title", { count: attentionCount })}
          </h3>
          {attentionCount === 0 ? (
            <p className="field-help">{t("attention.none")}</p>
          ) : (
            <ul className="identity-attention__list">
              {showStaleLink && (
                <li>
                  <strong>{sourceName("wfo")}</strong>
                  <p className="identity-sources__reason">
                    {t("attention.staleLink")}
                  </p>
                  {!readOnly && onOpenWfoReview && (
                    <button
                      type="button"
                      className="button--secondary identity-sources__reason-action"
                      onClick={onOpenWfoReview}
                    >
                      {t("action.reviewWfo")}
                    </button>
                  )}
                </li>
              )}
              {attention.map((source) => (
                <li key={source.key}>
                  <strong>{sourceName(source.key)}</strong>
                  {source.photo_suggestion ? (
                    renderPhotoSuggestion(source.photo_suggestion)
                  ) : rangeStillEmpty(source, contributions) ? (
                    <div className="identity-sources__reason-block">
                      <p className="identity-sources__reason">
                        {t("attention.nativeRangeEmpty")}
                      </p>
                      {!readOnly && (
                        <button
                          type="button"
                          className="button--secondary identity-sources__reason-action"
                          disabled={busy || photoBusy !== null}
                          onClick={refreshAll}
                        >
                          {t("action.refreshNow")}
                        </button>
                      )}
                    </div>
                  ) : (
                    renderReason(source)
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {facts}
      <section className="identity-sources" aria-labelledby="identity-sources">
        <div className="identity-sources__header">
          <h3 id="identity-sources">{t("panel.title")}</h3>
          {!readOnly && data && (
            <button
              type="button"
              className="button--secondary"
              disabled={busy || photoBusy !== null}
              onClick={refreshAll}
            >
              {busy ? t("panel.refreshing") : t("panel.refresh")}
            </button>
          )}
        </div>
        <p className="field-help">{t("panel.intro")}</p>
        {data?.species_level && (
          <p className="identity-sources__note">{t("panel.speciesLevel")}</p>
        )}
        {!data && !error && <p role="status">{t("panel.loading")}</p>}
        {data && (
          <ul className="identity-sources__list">
            {sources.map((source) => (
              <li key={source.key}>
                <div className="identity-sources__row">
                  <strong>{sourceName(source.key)}</strong>
                  <span
                    className={`identity-sources__status identity-sources__status--${statusTone(source)}`}
                  >
                    {statusLabel(source)}
                  </span>
                </div>
                {attentionKeys.has(source.key) ? (
                  <p className="field-help identity-sources__reason">
                    {t("attention.waiting")}
                  </p>
                ) : source.excluded ? null : source.status === "linked" &&
                  source.reason_code !== "native_range_not_listed" ? (
                  <div className="identity-sources__reason-block">
                    <p className="identity-sources__reason">
                      {addedText(source, contributions)}
                    </p>
                    {source.key === "wcvp" && wcvpLinked && wfoUnplaced && (
                      <p className="field-help identity-sources__reason">
                        {t("added.wcvpFallback")}
                      </p>
                    )}
                  </div>
                ) : (
                  (renderReason(source) ?? (
                    <p className="field-help identity-sources__reason">
                      {sourceFills(source.key)}
                    </p>
                  ))
                )}
                {source.checked_at && (
                  <p className="field-help identity-sources__reason">
                    {t("panel.checked", {
                      date: dateTimeFormat(
                        { dateStyle: "medium", timeStyle: "short" },
                        "device",
                      ).format(new Date(source.checked_at)),
                    })}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {!readOnly && data && (
          <IdentityDiagnosticsDetails
            identityId={identityId}
            capability={capability}
            refreshKey={diagnosticsRefreshKey}
            onEditName={onEditName}
          />
        )}
      </section>
      <details
        id="identity-advanced"
        className="identity-reference-tab__advanced"
        open={advancedOpen}
        onToggle={(event) => {
          onAdvancedOpenChange?.(event.currentTarget.open);
          if (event.currentTarget.open) setAdvancedSeen(true);
        }}
      >
        <summary>{t("panel.advanced")}</summary>
        {advancedSeen && (
          <div className="identity-reference-tab__advanced-body">
            {advanced}
            {!readOnly && data && (
              <section aria-labelledby="identity-exclusions">
                <h3 id="identity-exclusions">{t("panel.exclusions")}</h3>
                <p className="field-help">{t("panel.excludeHelp")}</p>
                <ul className="identity-sources__exclusions">
                  {sources.map((source) => (
                    <li key={source.key}>
                      <label>
                        <input
                          type="checkbox"
                          checked={source.excluded}
                          disabled={busy || photoBusy !== null}
                          onChange={(event) => {
                            const excluded = event.currentTarget.checked;
                            void run(() =>
                              setIdentitySourceExcluded(
                                identityId,
                                source.key,
                                excluded,
                                csrfToken,
                                capability,
                              ),
                            );
                          }}
                        />{" "}
                        {t("panel.excludeSource", {
                          source: sourceName(source.key),
                        })}
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </details>
    </div>
  );
}
