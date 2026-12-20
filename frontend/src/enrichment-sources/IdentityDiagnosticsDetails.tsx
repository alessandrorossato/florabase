import { useEffect, useState } from "react";

import {
  isExpectedAuthCancellation,
  type ProtectedRequestCapability,
} from "../auth/api";
import { getT } from "../i18n";
import { enrichmentSourcesCatalog } from "../i18n/catalogs/enrichmentSources";
import { dateTimeFormat } from "../i18n/format";
import {
  getIdentityDiagnostics,
  type IdentityEnrichmentDiagnostics,
  type NameDiagnosis,
  type NameSuggestion,
} from "./api";
import { sourceName } from "./labels";
import "./enrichment-sources.css";

const t = getT(enrichmentSourcesCatalog);

type IssueCode = NonNullable<NameDiagnosis["issues"]>[number];

function issueLabel(issue: IssueCode): string {
  switch (issue) {
    case "inline_authorship":
      return t("diagnostics.issue.inline_authorship");
    case "inline_cultivar":
      return t("diagnostics.issue.inline_cultivar");
    case "extra_whitespace":
      return t("diagnostics.issue.extra_whitespace");
    case "hybrid_notation":
      return t("diagnostics.issue.hybrid_notation");
    case "rank_notation":
      return t("diagnostics.issue.rank_notation");
    case "close_match_suggestion":
      return t("diagnostics.issue.close_match_suggestion");
  }
}

/** Owner-only lazy-loaded "Why not linked?" diagnostics panel (ENRICHMENT-008). */
export function IdentityDiagnosticsDetails({
  identityId,
  capability,
  refreshKey,
  onEditName,
}: {
  identityId: string;
  capability: ProtectedRequestCapability;
  refreshKey: number;
  onEditName?: (suggestion?: NameSuggestion | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const requestKey = `${identityId}:${String(refreshKey)}`;
  const [result, setResult] = useState<
    | { key: string; status: "ready"; data: IdentityEnrichmentDiagnostics }
    | { key: string; status: "error"; message: string }
    | null
  >(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    getIdentityDiagnostics(identityId, capability, controller.signal)
      .then((value) => {
        setResult({ key: requestKey, status: "ready", data: value });
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(caught)) {
          return;
        }
        setResult({
          key: requestKey,
          status: "error",
          message: t("diagnostics.loadFailed"),
        });
      });
    return () => {
      controller.abort();
    };
  }, [open, identityId, capability, requestKey]);

  const loading = open && result?.key !== requestKey;
  const error =
    result?.key === requestKey && result.status === "error"
      ? result.message
      : null;
  const data =
    result?.key === requestKey && result.status === "ready"
      ? result.data
      : null;

  return (
    <details
      className="identity-diagnostics"
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary>{t("diagnostics.summary")}</summary>
      {loading && <p role="status">{t("diagnostics.loading")}</p>}
      {error && <p role="alert">{error}</p>}
      {data && !loading && (
        <div className="identity-diagnostics__body">
          <div className="identity-diagnostics__name-box">
            <h4>{t("diagnostics.nameDiagnosisTitle")}</h4>
            <dl className="identity-diagnostics__dl">
              <dt>{t("diagnostics.matcherInput")}</dt>
              <dd>
                <code>{data.name_diagnosis.canonical_stem}</code>
              </dd>
              {data.name_diagnosis.extracted_authorship && (
                <>
                  <dt>{t("diagnostics.extractedAuthorship")}</dt>
                  <dd>
                    <code>{data.name_diagnosis.extracted_authorship}</code>
                  </dd>
                </>
              )}
              {data.name_diagnosis.cultivar_stripped &&
                data.name_diagnosis.extracted_cultivar && (
                  <>
                    <dt>{t("diagnostics.cultivarStripped")}</dt>
                    <dd>
                      <code>{data.name_diagnosis.extracted_cultivar}</code>
                    </dd>
                  </>
                )}
            </dl>
            {(data.name_diagnosis.issues ?? []).length > 0 && (
              <ul className="identity-diagnostics__issues">
                {(data.name_diagnosis.issues ?? []).map((issue) => (
                  <li key={issue}>{issueLabel(issue)}</li>
                ))}
              </ul>
            )}
            {data.name_diagnosis.suggestion && (
              <div className="identity-diagnostics__suggestion">
                <strong>{t("diagnostics.suggestedEdit")}</strong>
                <p>
                  {t("diagnostics.suggestedName", {
                    value: data.name_diagnosis.suggestion.scientific_name,
                  })}
                </p>
                {data.name_diagnosis.suggestion.authorship && (
                  <p>
                    {t("diagnostics.suggestedAuthorship", {
                      value: data.name_diagnosis.suggestion.authorship,
                    })}
                  </p>
                )}
                {data.name_diagnosis.suggestion.cultivar_name && (
                  <p>
                    {t("diagnostics.suggestedCultivar", {
                      value: data.name_diagnosis.suggestion.cultivar_name,
                    })}
                  </p>
                )}
                {onEditName && (
                  <button
                    type="button"
                    className="button--secondary"
                    onClick={() => {
                      onEditName(data.name_diagnosis.suggestion);
                    }}
                  >
                    {t("action.editName")}
                  </button>
                )}
              </div>
            )}
          </div>
          <ul className="identity-diagnostics__sources">
            {data.sources.map((item) => (
              <li key={item.key} className="identity-diagnostics__source">
                <strong>{sourceName(item.key)}</strong>
                <dl className="identity-diagnostics__dl">
                  <dt>{t("diagnostics.status")}</dt>
                  <dd>{item.status ?? t("diagnostics.neverRun")}</dd>
                  {item.reason_code && (
                    <>
                      <dt>{t("diagnostics.reasonCode")}</dt>
                      <dd>
                        <code>{item.reason_code}</code>
                      </dd>
                    </>
                  )}
                  <dt>{t("diagnostics.checkedAt")}</dt>
                  <dd>
                    {item.checked_at
                      ? dateTimeFormat(
                          { dateStyle: "medium", timeStyle: "short" },
                          "device",
                        ).format(new Date(item.checked_at))
                      : t("diagnostics.neverRun")}
                  </dd>
                  <dt>{t("diagnostics.matcherInput")}</dt>
                  <dd>
                    {item.matcher_input ? (
                      <code>{item.matcher_input}</code>
                    ) : (
                      t("diagnostics.noInput")
                    )}
                  </dd>
                  {(item.top_candidates ?? []).length > 0 && (
                    <>
                      <dt>{t("diagnostics.candidates")}</dt>
                      <dd>
                        <ul className="identity-diagnostics__candidates">
                          {(item.top_candidates ?? []).map((cand) => (
                            <li key={cand.external_id}>
                              <span>{cand.scientific_name}</span>
                              {cand.authorship && ` ${cand.authorship}`}
                              {cand.taxonomic_status &&
                                ` (${cand.taxonomic_status})`}
                              {cand.match_basis && ` · ${cand.match_basis}`}
                            </li>
                          ))}
                        </ul>
                      </dd>
                    </>
                  )}
                </dl>
              </li>
            ))}
          </ul>
        </div>
      )}
    </details>
  );
}
