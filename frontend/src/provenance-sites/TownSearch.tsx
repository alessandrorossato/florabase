import { useEffect, useId, useState } from "react";
import { isExpectedAuthCancellation, requestJson } from "../auth/api";
import { useAuth } from "../auth/context";
import type { components } from "../api/schema";
import { activeLocale, getT } from "../i18n";
import { provenanceSitesCatalog } from "../i18n/catalogs/provenanceSites";
const t = getT(provenanceSitesCatalog);

export type Town = components["schemas"]["Town"];
type Found = components["schemas"]["TownSearchResponse"];

/** Moves the map to a town. The list is part of Florabase, so nothing typed here leaves it. */
export function TownSearch({
  disabled,
  onChoose,
}: {
  disabled: boolean;
  onChoose: (town: Town) => void;
}) {
  const { capability } = useAuth();
  const id = useId();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; result: Found } | null>(
    null,
  );
  const [failedQuery, setFailedQuery] = useState<string | null>(null);
  // Null until the server says it has a list: a search that can never find anything is not offered.
  const [attribution, setAttribution] = useState<string | null>(null);
  const asked = query.trim();

  useEffect(() => {
    const abort = new AbortController();
    requestJson<Found>("/api/v1/towns", { capability, signal: abort.signal })
      .then((result) => {
        setAttribution(result.attribution);
      })
      .catch(() => {
        // The map works without the search.
      });
    return () => {
      abort.abort();
    };
  }, [capability]);

  useEffect(() => {
    if (asked.length < 2) return;
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      requestJson<Found>(
        `/api/v1/towns?${new URLSearchParams({ q: asked }).toString()}`,
        { capability, signal: abort.signal },
      )
        .then((result) => {
          setFailedQuery(null);
          setFound({ query: asked, result });
        })
        .catch((failure: unknown) => {
          if (!abort.signal.aborted && !isExpectedAuthCancellation(failure))
            setFailedQuery(asked);
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [asked, capability]);

  // Only for the text that failed: clearing or changing it clears the message.
  const failed = asked.length >= 2 && failedQuery === asked;
  const shown = asked.length >= 2 && found?.query === asked ? found : null;
  if (!attribution) return null;
  const countries = new Intl.DisplayNames([activeLocale()], { type: "region" });
  return (
    <div className="town-search">
      <label htmlFor={id}>{t("townSearch.goToATown")}</label>
      <input
        id={id}
        type="search"
        autoComplete="off"
        maxLength={120}
        placeholder={t("townSearch.placeholder")}
        value={query}
        disabled={disabled}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          // Enter goes to the first town; it must not save the form around the map.
          event.preventDefault();
          const first = shown?.result.items.at(0);
          if (first) {
            onChoose(first);
            setQuery("");
          }
        }}
      />
      {shown && shown.result.items.length > 0 && (
        <ul aria-label={t("townSearch.towns")}>
          {shown.result.items.map((town) => (
            <li key={`${String(town.latitude)},${String(town.longitude)}`}>
              <button
                type="button"
                className="button--quiet"
                onClick={() => {
                  onChoose(town);
                  setQuery("");
                }}
              >
                <strong>{town.name}</strong>{" "}
                <span>
                  {[town.region, countries.of(town.country_code)]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {(failed || shown?.result.items.length === 0) && (
        <p className="field-help" role="status">
          {failed ? t("townSearch.failed") : t("townSearch.none")}
        </p>
      )}
      <p className="field-help">
        {t("townSearch.source", { source: attribution })}
      </p>
    </div>
  );
}
