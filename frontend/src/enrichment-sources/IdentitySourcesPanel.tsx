import { useEffect, useRef, useState } from "react";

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
  setIdentitySourceExcluded,
  type IdentitySources,
} from "./api";
import { sourceFills, sourceName, statusLabel, statusTone } from "./labels";
import "./enrichment-sources.css";
const t = getT(enrichmentSourcesCatalog);

const POLL_INTERVAL_MS = 1500;
const MAX_POLL_ATTEMPTS = 20;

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

/** Identity → Reference: one line per source, a single refresh, photo suggestions and exclusions. */
export function IdentitySourcesPanel({
  identityId,
  csrfToken,
  onChanged,
}: {
  identityId: string;
  csrfToken: string;
  onChanged: () => void;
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
  const [photoBusy, setPhotoBusy] = useState<"accept" | "dismiss" | null>(null);
  const [pollingOnline, setPollingOnline] = useState(false);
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
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(caught))
          return;
        setError(t("panel.loadFailed"));
      });
    return () => {
      controller.abort();
    };
  }, [identityId, capability]);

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
      onChanged();
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught))
        setError(t("panel.refreshFailed"));
    } finally {
      setBusy(false);
    }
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

  return (
    <section className="identity-sources" aria-labelledby="identity-sources">
      <div className="identity-sources__header">
        <h3 id="identity-sources">{t("panel.title")}</h3>
        {!readOnly && data && (
          <button
            type="button"
            className="button--secondary"
            disabled={busy || photoBusy !== null}
            onClick={() => {
              void run(() =>
                refreshIdentitySources(identityId, csrfToken, capability),
              );
            }}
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
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {data && (
        <ul className="identity-sources__list">
          {data.sources.map((source) => {
            const suggestion = source.photo_suggestion ?? null;
            return (
              <li key={source.key}>
                <div className="identity-sources__row">
                  <span>
                    <strong>{sourceName(source.key)}</strong>
                    <span className="field-help">
                      {sourceFills(source.key)}
                    </span>
                  </span>
                  <span
                    className={`identity-sources__status identity-sources__status--${statusTone(source)}`}
                  >
                    {statusLabel(source)}
                  </span>
                </div>
                {suggestion && !source.excluded && (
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
                )}
                {source.reason && !source.excluded && !suggestion && (
                  <p className="identity-sources__reason">
                    {source.reason}{" "}
                    {source.status === "needs_review" &&
                      (source.key === "wfo" || source.key === "wcvp") && (
                        <a href="#/taxonomy">{t("panel.review")}</a>
                      )}
                    {source.status === "needs_review" &&
                      source.key === "gbif" && (
                        <a href="#identity-source">{t("panel.reviewGbif")}</a>
                      )}
                  </p>
                )}
                {source.checked_at && (
                  <p className="field-help">
                    {t("panel.checked", {
                      date: dateTimeFormat(
                        { dateStyle: "medium", timeStyle: "short" },
                        "device",
                      ).format(new Date(source.checked_at)),
                    })}
                  </p>
                )}
                {!readOnly && (
                  <details className="identity-sources__advanced">
                    <summary>{t("panel.advanced")}</summary>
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
                      {t("panel.exclude")}
                    </label>
                    <p className="field-help">{t("panel.excludeHelp")}</p>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
