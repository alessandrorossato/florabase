import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ApiError,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
  type ProtectedRequestCapability,
} from "../auth/api";
import { FormActions } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import {
  deleteBotanicalIdentity,
  extractIdentityDeleteBlockers,
  getBotanicalIdentityUsage,
  mergeDuplicateBotanicalIdentity,
  type BotanicalIdentityResponse,
  type BotanicalIdentityUsageResponse,
  type IdentityMergeCandidate,
  type IdentityUsageBlocker,
} from "./api";
import { IdentityUsageGroupList } from "./IdentityUsageGroupList";
import { usageKindLabel } from "./identityUsageLabels";
import "./identity-usage.css";

const t = getT(botanicalIdentitiesCatalog);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function extractMergeConflict(error: unknown): {
  code?: string;
  message?: string;
  conflictingFields?: string[];
} | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  if (!isRecord(error.body) || !isRecord(error.body.detail)) return null;
  const detail = error.body.detail;
  return {
    code: typeof detail.code === "string" ? detail.code : undefined,
    message: typeof detail.message === "string" ? detail.message : undefined,
    conflictingFields: Array.isArray(detail.conflicting_fields)
      ? detail.conflicting_fields.filter(
          (item): item is string => typeof item === "string",
        )
      : undefined,
  };
}

function candidateOptionLabel(candidate: IdentityMergeCandidate): string {
  const rankHint =
    candidate.match_rank === "exact_name_and_cultivar"
      ? ` — ${t("identityUsage.mergeCandidateExact")}`
      : candidate.match_rank === "same_scientific_name"
        ? ` — ${t("identityUsage.mergeCandidateSameName")}`
        : "";
  return `${candidate.display_label}${rankHint}`;
}

export function BotanicalIdentityDeleteDialog({
  identity,
  csrfToken,
  capability,
  onSessionExpired,
  onDeleted,
  onMerged,
  onClose,
}: {
  identity: BotanicalIdentityResponse;
  csrfToken: string;
  capability: ProtectedRequestCapability;
  onSessionExpired: () => void;
  onDeleted: () => Promise<void> | void;
  onMerged: (survivorId: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [usage, setUsage] = useState<BotanicalIdentityUsageResponse | null>(
    null,
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [fallbackBlockers, setFallbackBlockers] = useState<
    IdentityUsageBlocker[]
  >([]);

  const [mergeMode, setMergeMode] = useState(false);
  const [selectedSurvivorId, setSelectedSurvivorId] = useState("");
  const [keepSurvivorProfile, setKeepSurvivorProfile] = useState(false);
  const [conflictingProfileFields, setConflictingProfileFields] = useState<
    string[]
  >([]);
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const requestKey = `${identity.id}:${String(reloadTick)}`;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const loading = loadedKey !== requestKey;

  const refreshUsage = useCallback(() => {
    setLoadError(null);
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    getBotanicalIdentityUsage(identity.id, capability, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setUsage(result);
        setLoadError(null);
        setLoadedKey(requestKey);
        const top = (result.merge_candidates ?? []).at(0);
        if (
          top !== undefined &&
          (top.match_rank === "exact_name_and_cultivar" ||
            top.match_rank === "same_scientific_name")
        ) {
          setSelectedSurvivorId((current) => current || top.id);
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error)) {
          return;
        }
        if (error instanceof ApiError && error.status === 401) {
          onSessionExpired();
          return;
        }
        setLoadError(t("identityUsage.loadError"));
        setLoadedKey(requestKey);
      });
    return () => {
      controller.abort();
    };
  }, [identity.id, capability, onSessionExpired, requestKey]);

  const mergeCandidates = useMemo(() => usage?.merge_candidates ?? [], [usage]);
  const blockingGroups = useMemo(
    () => (usage?.groups ?? []).filter((g) => g.disposition === "blocks"),
    [usage],
  );
  const coverGroups = useMemo(
    () =>
      (usage?.groups ?? []).filter(
        (g) => g.disposition === "remove_on_confirm",
      ),
    [usage],
  );
  const autoPurgeGroups = useMemo(
    () => (usage?.groups ?? []).filter((g) => g.disposition === "auto_purge"),
    [usage],
  );
  const hasCollectionBlockers = blockingGroups.some(
    (g) => g.category === "collection",
  );
  const hasHistoryBlockers = blockingGroups.some(
    (g) => g.category === "history",
  );

  const canConfirmDelete =
    !loading &&
    usage !== null &&
    (usage.can_delete || (usage.can_delete_if_cover_removed && removeCover));

  async function handleDelete() {
    if (!usage) return;
    setDeleting(true);
    setDeleteError(null);
    setFallbackBlockers([]);
    try {
      await deleteBotanicalIdentity(identity.id, csrfToken, capability, {
        removeCover: usage.can_delete_if_cover_removed && removeCover,
      });
      await onDeleted();
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error) || isDemoReadOnlyError(error)) {
        setDeleting(false);
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        setDeleting(false);
        onSessionExpired();
        return;
      }
      const blockers = extractIdentityDeleteBlockers(error);
      if (blockers.length > 0) {
        setFallbackBlockers(blockers);
        setDeleteError(t("identityUsage.deleteConflictFallback"));
        refreshUsage();
      } else if (error instanceof ApiError && error.status === 409) {
        setDeleteError(t("identityUsage.deleteConflictFallback"));
      } else {
        setDeleteError(t("identityUsage.deleteError"));
      }
      setDeleting(false);
    }
  }

  async function handleMerge() {
    if (!usage || !selectedSurvivorId) return;
    const survivor = mergeCandidates.find(
      (candidate) => candidate.id === selectedSurvivorId,
    );
    if (!survivor) return;
    setMerging(true);
    setMergeError(null);
    try {
      await mergeDuplicateBotanicalIdentity(
        identity.id,
        {
          survivor_identity_id: survivor.id,
          duplicate_updated_at: identity.updated_at,
          survivor_updated_at: survivor.updated_at,
          profile_resolution: keepSurvivorProfile
            ? "keep_survivor"
            : "fail_on_conflict",
        },
        csrfToken,
        capability,
      );
      await onMerged(survivor.id);
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error) || isDemoReadOnlyError(error)) {
        setMerging(false);
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        setMerging(false);
        onSessionExpired();
        return;
      }
      const conflict = extractMergeConflict(error);
      if (
        conflict?.code === "botanical_profile_conflict" &&
        conflict.conflictingFields &&
        conflict.conflictingFields.length > 0
      ) {
        setConflictingProfileFields(conflict.conflictingFields);
        setMergeError(
          t("identityUsage.mergeConflictError", {
            message: conflict.message ?? conflict.conflictingFields.join(", "),
          }),
        );
      } else if (conflict?.message) {
        setMergeError(
          t("identityUsage.mergeConflictError", { message: conflict.message }),
        );
      } else {
        setMergeError(t("identityUsage.mergeGenericError"));
      }
      setMerging(false);
    }
  }

  const title = t("identityUsage.deleteDialogTitle", {
    display_label: identity.display_label,
  });

  return (
    <TaskDialog
      title={title}
      dismissOnBackdrop={false}
      onClose={() => {
        if (!deleting && !merging) onClose();
      }}
    >
      <h3>{title}</h3>
      <p>
        {mergeMode
          ? t("identityUsage.mergeDescription")
          : t("identityUsage.deleteDialogDescription")}
      </p>

      {loading && <p>{t("identityUsage.loading")}</p>}

      {loadError && (
        <div className="notice notice--error" role="alert">
          <p>{loadError}</p>
          <button
            type="button"
            className="button--secondary"
            onClick={refreshUsage}
          >
            {t("identityUsage.retry")}
          </button>
        </div>
      )}

      {!mergeMode && (
        <>
          {!loading && usage && (
            <>
              {blockingGroups.length > 0 && (
                <div className="identity-usage-dialog__section">
                  <h4>{t("identityUsage.blocksHeading")}</h4>
                  <IdentityUsageGroupList
                    groups={blockingGroups}
                    onNavigate={onClose}
                  />
                  {hasHistoryBlockers && (
                    <p className="identity-usage-section__meta">
                      {t("identityUsage.historyBlocksNote")}
                    </p>
                  )}
                </div>
              )}

              {coverGroups.length > 0 && (
                <div className="identity-usage-dialog__section">
                  <IdentityUsageGroupList
                    groups={coverGroups}
                    onNavigate={onClose}
                  />
                  {usage.can_delete_if_cover_removed && (
                    <>
                      <label className="identity-usage-dialog__checkbox">
                        <input
                          type="checkbox"
                          checked={removeCover}
                          disabled={deleting}
                          onChange={(event) => {
                            setRemoveCover(event.target.checked);
                          }}
                        />
                        <span>{t("identityUsage.removeCoverCheckbox")}</span>
                      </label>
                      <p className="identity-usage-section__meta">
                        {t("identityUsage.coverNote")}
                      </p>
                    </>
                  )}
                </div>
              )}

              {autoPurgeGroups.length > 0 && (
                <div className="identity-usage-dialog__section">
                  <h4>{t("identityUsage.autoPurgeHeading")}</h4>
                  <IdentityUsageGroupList groups={autoPurgeGroups} />
                  <p className="identity-usage-section__meta">
                    {t("identityUsage.autoPurgeNote")}
                  </p>
                </div>
              )}
            </>
          )}

          {deleteError && (
            <div className="notice notice--error" role="alert">
              <p>{deleteError}</p>
              {fallbackBlockers.length > 0 && (
                <ul className="confirm-dialog__blockers">
                  {fallbackBlockers.map((blocker) => (
                    <li key={blocker.kind}>
                      {usageKindLabel(blocker.kind)} ({blocker.count})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <FormActions>
            <button
              type="button"
              className="button--secondary"
              disabled={deleting}
              onClick={onClose}
            >
              {t("botanicalIdentityScreen.cancel")}
            </button>
            {!loading && usage && hasCollectionBlockers && usage.can_merge && (
              <button
                type="button"
                className="button--primary"
                disabled={deleting}
                onClick={() => {
                  setMergeMode(true);
                  setMergeError(null);
                }}
              >
                {t("identityUsage.mergeAction")}
              </button>
            )}
            <button
              type="button"
              className="button--danger"
              disabled={deleting || !canConfirmDelete}
              onClick={() => {
                void handleDelete();
              }}
            >
              {deleting
                ? t("identityUsage.deleting")
                : usage?.can_delete_if_cover_removed && removeCover
                  ? t("identityUsage.deleteWithCoverConfirmLabel")
                  : t("identityUsage.deleteConfirmLabel")}
            </button>
          </FormActions>
        </>
      )}

      {!loading && usage && mergeMode && (
        <div className="identity-usage-dialog__merge-form">
          {mergeCandidates.length === 0 ? (
            <p className="identity-usage-section__meta">
              {t("identityUsage.mergeNoCandidates")}
            </p>
          ) : (
            <label>
              <span>{t("identityUsage.mergeSelectLabel")}</span>
              <select
                value={selectedSurvivorId}
                disabled={merging}
                onChange={(event) => {
                  setSelectedSurvivorId(event.target.value);
                  setConflictingProfileFields([]);
                  setKeepSurvivorProfile(false);
                  setMergeError(null);
                }}
              >
                <option value="">
                  {t("identityUsage.mergeSelectPlaceholder")}
                </option>
                {mergeCandidates.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidateOptionLabel(candidate)}
                  </option>
                ))}
              </select>
            </label>
          )}

          {conflictingProfileFields.length > 0 && (
            <label className="identity-usage-dialog__checkbox">
              <input
                type="checkbox"
                checked={keepSurvivorProfile}
                disabled={merging}
                onChange={(event) => {
                  setKeepSurvivorProfile(event.target.checked);
                }}
              />
              <span>
                {t("identityUsage.mergeKeepSurvivorProfile", {
                  fields: conflictingProfileFields.join(", "),
                })}
              </span>
            </label>
          )}

          {mergeError && (
            <p className="notice notice--error" role="alert">
              {mergeError}
            </p>
          )}

          <FormActions>
            <button
              type="button"
              className="button--secondary"
              disabled={merging}
              onClick={() => {
                setMergeMode(false);
                setMergeError(null);
              }}
            >
              {t("identityUsage.mergeBack")}
            </button>
            <button
              type="button"
              className="button--primary"
              disabled={
                merging || !selectedSurvivorId || mergeCandidates.length === 0
              }
              onClick={() => {
                void handleMerge();
              }}
            >
              {merging
                ? t("identityUsage.mergePending")
                : t("identityUsage.mergeConfirm")}
            </button>
          </FormActions>
        </div>
      )}
    </TaskDialog>
  );
}
