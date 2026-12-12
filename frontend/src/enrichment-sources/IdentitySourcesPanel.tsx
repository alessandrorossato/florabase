import { useEffect, useState } from "react";

import { isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { getT } from "../i18n";
import { enrichmentSourcesCatalog } from "../i18n/catalogs/enrichmentSources";
import { dateTimeFormat } from "../i18n/format";
import {
  getIdentitySources,
  refreshIdentitySources,
  setIdentitySourceExcluded,
  type IdentitySources,
} from "./api";
import { sourceFills, sourceName, statusLabel, statusTone } from "./labels";
import "./enrichment-sources.css";
const t = getT(enrichmentSourcesCatalog);

/** Identity → Reference: one line per source, a single refresh and per-record exclusions. */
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
    auth.state.status !== "authenticated" || auth.state.session.demo_readonly;
  const [data, setData] = useState<IdentitySources | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getIdentitySources(identityId, capability, controller.signal)
      .then((value) => {
        // An unexpected answer (older server) must not break the identity page.
        if (!Array.isArray(value.sources)) throw new TypeError("sources");
        setData(value);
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

  async function run(action: () => Promise<IdentitySources>) {
    setBusy(true);
    setError(null);
    try {
      setData(await action());
      onChanged();
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught))
        setError(t("panel.refreshFailed"));
    } finally {
      setBusy(false);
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
            disabled={busy}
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
      {error && <p role="alert">{error}</p>}
      {data && (
        <ul className="identity-sources__list">
          {data.sources.map((source) => (
            <li key={source.key}>
              <div className="identity-sources__row">
                <span>
                  <strong>{sourceName(source.key)}</strong>
                  <span className="field-help">{sourceFills(source.key)}</span>
                </span>
                <span
                  className={`identity-sources__status identity-sources__status--${statusTone(source)}`}
                >
                  {statusLabel(source)}
                </span>
              </div>
              {source.reason && !source.excluded && (
                <p className="identity-sources__reason">
                  {source.reason}{" "}
                  {source.status === "needs_review" && (
                    <a href="#/taxonomy">{t("panel.review")}</a>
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
                      disabled={busy}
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
          ))}
        </ul>
      )}
    </section>
  );
}
