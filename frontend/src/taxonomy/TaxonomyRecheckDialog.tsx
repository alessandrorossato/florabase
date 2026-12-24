import { useEffect, useState } from "react";

import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ActionButton } from "../components/Action";
import { BotanicalName } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { getT } from "../i18n";
import { taxonomyCatalog } from "../i18n/catalogs/taxonomy";
import {
  applyTaxonomyRecheck,
  previewTaxonomyRecheck,
  type RecheckActionOutcome,
  type RecheckApplyResponse,
  type RecheckPreviewResponse,
  type RecheckScope,
} from "./api";

const t = getT(taxonomyCatalog);
const APPLY_CHUNK_SIZE = 250;
const DEFAULT_OUTCOMES: RecheckActionOutcome[] = ["refresh", "link", "wcvp"];

function apiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

export function TaxonomyRecheckDialog({
  scope,
  identityIds,
  onClose,
  onApplied,
}: {
  scope: RecheckScope;
  identityIds?: string[];
  onClose: () => void;
  onApplied?: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();

  const [runId, setRunId] = useState(0);
  const hasIdentityIds = identityIds !== undefined;
  const identityIdsKey = identityIds ? identityIds.join(",") : "";
  const requestKey = `${scope}:${identityIdsKey}:${String(runId)}`;
  const [previewState, setPreviewState] = useState<{
    key: string;
    data?: RecheckPreviewResponse;
    error?: string;
  } | null>(null);
  const [selectedOutcomes, setSelectedOutcomes] =
    useState<RecheckActionOutcome[]>(DEFAULT_OUTCOMES);
  const [applying, setApplying] = useState(false);
  const [progress, setProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applyResult, setApplyResult] = useState<RecheckApplyResponse | null>(
    null,
  );

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    const scopedIds = identityIdsKey ? identityIdsKey.split(",") : [];

    void previewTaxonomyRecheck(
      hasIdentityIds ? { scope, identity_ids: scopedIds } : { scope },
      capability,
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setPreviewState({ key: requestKey, data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error)) {
          return;
        }
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired();
          return;
        }
        setPreviewState({
          key: requestKey,
          error: apiErrorMessage(error, t("recheckDialog.couldNotPreview")),
        });
      });

    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    hasIdentityIds,
    identityIdsKey,
    scope,
    requestKey,
    sessionExpired,
  ]);

  const currentPreview = previewState?.key === requestKey ? previewState : null;
  const loading = authorized && currentPreview === null;
  const preview = currentPreview?.data ?? null;
  const previewError = currentPreview?.error ?? null;

  const restartPreview = () => {
    setApplyError(null);
    setApplyResult(null);
    setProgress(null);
    setSelectedOutcomes(DEFAULT_OUTCOMES);
    setRunId((value) => value + 1);
  };

  const toggleOutcome = (outcome: RecheckActionOutcome, checked: boolean) => {
    setSelectedOutcomes((prev) =>
      checked
        ? prev.includes(outcome)
          ? prev
          : [...prev, outcome]
        : prev.filter((item) => item !== outcome),
    );
  };

  const previewActions = preview?.actions ?? [];
  const previewReviewItems = preview?.review_items ?? [];
  const selectedActions = previewActions.filter((action) =>
    selectedOutcomes.includes(action.outcome),
  );
  const selectedCount = selectedActions.length;

  const handleApply = async () => {
    if (!preview?.confirmation_token || selectedCount === 0) return;
    const csrf = activeCsrfToken(auth.state);
    if (!csrf) return;
    setApplying(true);
    setApplyError(null);
    setProgress(null);

    try {
      let aggregated: RecheckApplyResponse;
      if (selectedCount <= APPLY_CHUNK_SIZE) {
        aggregated = await applyTaxonomyRecheck(
          {
            confirmation_token: preview.confirmation_token,
            outcomes: selectedOutcomes,
            actions: previewActions,
          },
          csrf,
          capability,
        );
      } else {
        // Client-driven chunking for very large collections (>250 actionable rows).
        // Reuses the original confirmation_token and full reviewed actions so
        // only the reviewed plan is applied; identity_ids selects each slice.
        const selectedIds = selectedActions.map((item) => item.identity_id);
        const totalChunks = Math.ceil(selectedIds.length / APPLY_CHUNK_SIZE);
        const combinedResults: NonNullable<RecheckApplyResponse["results"]> =
          [];
        let appliedTotal = 0;
        let skippedTotal = 0;
        let failedTotal = 0;
        let followUpTotal = 0;
        for (let index = 0; index < totalChunks; index += 1) {
          setProgress({ current: index + 1, total: totalChunks });
          const chunkIds = selectedIds.slice(
            index * APPLY_CHUNK_SIZE,
            (index + 1) * APPLY_CHUNK_SIZE,
          );
          try {
            const chunkResult = await applyTaxonomyRecheck(
              {
                confirmation_token: preview.confirmation_token,
                outcomes: selectedOutcomes,
                actions: previewActions,
                identity_ids: chunkIds,
              },
              csrf,
              capability,
            );
            appliedTotal += chunkResult.applied;
            skippedTotal += chunkResult.skipped_changed;
            failedTotal += chunkResult.failed;
            followUpTotal += chunkResult.wcvp_follow_up_count;
            combinedResults.push(...(chunkResult.results ?? []));
          } catch (chunkError: unknown) {
            if (chunkError instanceof ApiError && chunkError.status === 409) {
              setApplyResult({
                applied: appliedTotal,
                skipped_changed: skippedTotal,
                failed: failedTotal,
                wcvp_follow_up_count: followUpTotal,
                results: combinedResults,
              });
              setProgress(null);
              if (appliedTotal > 0) {
                onApplied?.();
              }
              setApplyError(t("recheckDialog.chunkInterruptedConflict"));
              return;
            }
            throw chunkError;
          }
        }
        aggregated = {
          applied: appliedTotal,
          skipped_changed: skippedTotal,
          failed: failedTotal,
          wcvp_follow_up_count: followUpTotal,
          results: combinedResults,
        };
      }
      setApplyResult(aggregated);
      setProgress(null);
      if (aggregated.applied > 0) {
        onApplied?.();
      }
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      setApplyError(apiErrorMessage(error, t("recheckDialog.couldNotApply")));
    } finally {
      setApplying(false);
    }
  };

  const scopeLabel =
    scope === "all"
      ? t("recheckDialog.allIdentitiesScope")
      : t("recheckDialog.representedScope");

  const counts = preview?.counts;
  const excludedCount = counts?.excluded ?? 0;
  const actionOptions: {
    outcome: RecheckActionOutcome;
    label: string;
    count: number;
  }[] = counts
    ? [
        {
          outcome: "refresh",
          label: t("recheckDialog.refreshLabel"),
          count: counts.refresh,
        },
        {
          outcome: "link",
          label: t("recheckDialog.linkLabel"),
          count: counts.link,
        },
        {
          outcome: "wcvp",
          label: t("recheckDialog.wcvpLabel"),
          count: counts.wcvp,
        },
      ]
    : [];

  return (
    <TaskDialog
      title={t("recheckDialog.title")}
      onClose={onClose}
      className="taxonomy-recheck-dialog"
    >
      <div className="taxonomy-recheck-body">
        <p className="taxonomy-recheck-scope">{scopeLabel}</p>

        {loading && <p role="status">{t("recheckDialog.loadingPreview")}</p>}

        {previewError && (
          <div role="alert" className="taxonomy-recheck-alert">
            <p>{previewError}</p>
            <ActionButton variant="secondary" onClick={restartPreview}>
              {t("recheckDialog.retry")}
            </ActionButton>
          </div>
        )}

        {!loading && preview && !preview.source_available && (
          <div role="status" className="taxonomy-recheck-notice">
            <p>
              {preview.source_preparing
                ? t("recheckDialog.sourcePreparing")
                : (preview.source_message ??
                  t("recheckDialog.sourceUnavailable"))}
            </p>
          </div>
        )}

        {!loading && preview && preview.source_available && !applyResult && (
          <>
            <p className="taxonomy-recheck-total">
              {preview.wfo_version
                ? t("recheckDialog.summaryTotalWithVersion", {
                    total: preview.counts.total,
                    version: preview.wfo_version,
                  })
                : t("recheckDialog.summaryTotal", {
                    total: preview.counts.total,
                  })}
            </p>

            {!preview.wcvp_available && (
              <p className="taxonomy-meta">
                {t("recheckDialog.wcvpUnavailableNote")}
              </p>
            )}

            <dl className="taxonomy-recheck-counts">
              <div>
                <dt>{t("recheckDialog.alreadyResolved")}</dt>
                <dd>{preview.counts.ok}</dd>
              </div>
              <div>
                <dt>{t("recheckDialog.refreshLabel")}</dt>
                <dd>{preview.counts.refresh}</dd>
              </div>
              <div>
                <dt>{t("recheckDialog.linkLabel")}</dt>
                <dd>{preview.counts.link}</dd>
              </div>
              <div>
                <dt>{t("recheckDialog.wcvpLabel")}</dt>
                <dd>{preview.counts.wcvp}</dd>
              </div>
              <div>
                <dt>{t("recheckDialog.needsManualReview")}</dt>
                <dd>{preview.counts.review}</dd>
              </div>
              {excludedCount > 0 && (
                <div>
                  <dt>{t("recheckDialog.excluded")}</dt>
                  <dd>{excludedCount}</dd>
                </div>
              )}
            </dl>

            {previewActions.length > 0 ? (
              <fieldset className="taxonomy-recheck-options">
                <legend>{t("recheckDialog.selectActionsLegend")}</legend>
                {actionOptions.map((option) => (
                  <label key={option.outcome}>
                    <input
                      type="checkbox"
                      checked={selectedOutcomes.includes(option.outcome)}
                      disabled={applying || option.count === 0}
                      onChange={(event) => {
                        toggleOutcome(option.outcome, event.target.checked);
                      }}
                    />
                    <span>
                      {option.label} ({option.count})
                    </span>
                  </label>
                ))}
              </fieldset>
            ) : (
              <p className="taxonomy-meta">
                {t("recheckDialog.nothingToUpdate")}
              </p>
            )}

            {previewReviewItems.length > 0 && (
              <details className="taxonomy-recheck-review">
                <summary>
                  {t("recheckDialog.reviewListSummary", {
                    count: previewReviewItems.length,
                  })}
                </summary>
                <ul className="taxonomy-recheck-review-list">
                  {previewReviewItems.map((item) => {
                    const candidates = item.candidates ?? [];
                    return (
                      <li key={item.identity_id}>
                        <div className="taxonomy-recheck-review-head">
                          <BotanicalName
                            label={item.display_label}
                            scientificName={item.scientific_name}
                          />
                          <a
                            href={`#/identities/${encodeURIComponent(item.identity_id)}?tab=taxonomy`}
                            onClick={onClose}
                          >
                            {t("recheckDialog.openTaxonomyPanel")}
                          </a>
                        </div>
                        <p className="taxonomy-recheck-reason">
                          {item.reason_sentence}
                        </p>
                        {candidates.length > 0 && (
                          <p className="taxonomy-meta">
                            {t("recheckDialog.candidates")}{" "}
                            {candidates
                              .map((cand) =>
                                cand.authorship
                                  ? `${cand.scientific_name} ${cand.authorship}`
                                  : cand.scientific_name,
                              )
                              .join("; ")}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}

            {applyError && (
              <p role="alert" className="taxonomy-recheck-alert">
                {applyError}
              </p>
            )}

            {progress && (
              <p role="status">
                {t("recheckDialog.applyingProgress", {
                  current: String(progress.current),
                  total: String(progress.total),
                })}
              </p>
            )}
          </>
        )}

        {applyResult && (
          <div role="status" className="taxonomy-recheck-result">
            <p>
              <strong>
                {t("recheckDialog.appliedSummary", {
                  applied: applyResult.applied,
                })}
              </strong>
            </p>
            {applyResult.skipped_changed > 0 && (
              <p>
                {t("recheckDialog.skippedChangedCount", {
                  count: applyResult.skipped_changed,
                })}
              </p>
            )}
            {applyResult.failed > 0 && (
              <p>
                {t("recheckDialog.failedCount", {
                  count: applyResult.failed,
                })}
              </p>
            )}
            {applyError && (
              <div className="taxonomy-recheck-followup">
                <p role="alert" className="taxonomy-recheck-alert">
                  {applyError}
                </p>
                <ActionButton
                  variant="secondary"
                  icon="refresh"
                  onClick={restartPreview}
                >
                  {t("recheckDialog.recheckAgain")}
                </ActionButton>
              </div>
            )}
            {applyResult.wcvp_follow_up_count > 0 && !applyError && (
              <div className="taxonomy-recheck-followup">
                <p>
                  {t("recheckDialog.wcvpFollowUp", {
                    count: applyResult.wcvp_follow_up_count,
                  })}
                </p>
                <ActionButton
                  variant="secondary"
                  icon="refresh"
                  onClick={restartPreview}
                >
                  {t("recheckDialog.recheckAgain")}
                </ActionButton>
              </div>
            )}
          </div>
        )}

        <div className="taxonomy-recheck-actions">
          {!applyResult &&
            preview &&
            preview.source_available &&
            previewActions.length > 0 && (
              <ActionButton
                variant="primary"
                disabled={applying || selectedCount === 0}
                onClick={() => {
                  void handleApply();
                }}
              >
                {applying
                  ? t("recheckDialog.applying")
                  : t("recheckDialog.applyChanges", { count: selectedCount })}
              </ActionButton>
            )}
          <ActionButton
            variant="secondary"
            disabled={applying}
            onClick={onClose}
          >
            {t("recheckDialog.close")}
          </ActionButton>
        </div>
      </div>
    </TaskDialog>
  );
}
