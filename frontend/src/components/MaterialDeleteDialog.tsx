import { useEffect, useState } from "react";
import {
  ApiError,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { activeCsrfToken } from "../auth/AuthProvider";
import { useAuth } from "../auth/context";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
import { ConfirmDialog } from "./ConfirmDialog";
import { announceDeleted, pageOfAddress } from "./deletionMessage";
import {
  extractApiConflictDetail,
  type DeleteRefusalBlocker,
} from "./deleteRefusal";
import {
  cascadeDelete,
  detachedLabel,
  extractMaterialDeleteRefusal,
  getDeletePreview,
  materialDeleteCopy,
  previewActivityLines,
  previewHasDependents,
  type CascadeNode,
  type DeletePreview,
} from "./materialDeletion";
import "./material-delete-dialog.css";

const t = getT(componentsCatalog);

/**
 * Delete a material record (Plant, PlantGroup, SeedLot, Sowing, VegetativeLot).
 * A record with nothing depending on it gets the one-step confirmation; otherwise the
 * dialog shows the full impact preview and asks for the record label (RECORD-DELETE-002).
 */
export function MaterialDeleteDialog({
  recordLabel,
  recordHref,
  apiPath,
  onDelete,
  onDeleted: closeRecord,
  onClose,
}: {
  recordLabel: string;
  recordHref?: string;
  /** e.g. `/api/v1/plants/<id>`; enables the cascade preview. */
  apiPath?: string;
  onDelete: () => Promise<void>;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const { capability } = useAuth();
  const [preview, setPreview] = useState<DeletePreview | "simple" | null>(
    apiPath ? null : "simple",
  );
  const [attempt, setAttempt] = useState(0);
  const [openedOn] = useState(() => pageOfAddress(window.location.hash));

  useEffect(() => {
    if (!apiPath) return;
    const controller = new AbortController();
    getDeletePreview(apiPath, capability, controller.signal)
      .then((value) => {
        setPreview(
          typeof value.preview_token === "string" && previewHasDependents(value)
            ? value
            : "simple",
        );
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(caught))
          return;
        // Older servers or a refused preview keep the guarded one-step delete.
        setPreview("simple");
      });
    return () => {
      controller.abort();
    };
  }, [apiPath, capability, attempt]);

  const onDeleted = () => {
    announceDeleted(
      t("materialDelete.deleted", { label: recordLabel }),
      openedOn,
    );
    closeRecord();
  };
  const copy = materialDeleteCopy(recordLabel);
  if (preview === null) {
    return (
      <ConfirmDialog
        title={copy.title}
        description={t("materialDelete.loadingPreview")}
        confirmLabel={copy.confirmLabel}
        confirmDisabled
        onConfirm={() => undefined}
        onClose={onClose}
      />
    );
  }
  if (preview === "simple") {
    return (
      <SimpleDelete
        recordLabel={recordLabel}
        recordHref={recordHref}
        onDelete={onDelete}
        onDeleted={onDeleted}
        onClose={onClose}
      />
    );
  }
  return (
    <CascadeDelete
      apiPath={apiPath ?? ""}
      preview={preview}
      title={copy.title}
      onRefresh={() => {
        setPreview(null);
        setAttempt((value) => value + 1);
      }}
      onDeleted={onDeleted}
      onClose={onClose}
    />
  );
}

function confirmKey(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/** Letters and digits decide; a label with none, such as "***", has to be typed as it is. */
function confirmsLabel(typed: string, label: string): boolean {
  const key = confirmKey(label);
  return key === ""
    ? typed.trim() !== "" && typed.trim() === label.trim()
    : confirmKey(typed) === key;
}

function useFailureHandling(onClose: () => void) {
  const { sessionExpired } = useAuth();
  /** True when the failure was handled and needs no inline message. */
  return (failure: unknown): boolean => {
    if (isExpectedAuthCancellation(failure)) return true;
    if (failure instanceof ApiError && failure.status === 401) {
      sessionExpired();
      return true;
    }
    if (isDemoReadOnlyError(failure)) {
      onClose();
      return true;
    }
    return false;
  };
}

function SimpleDelete({
  recordLabel,
  recordHref,
  onDelete,
  onDeleted,
  onClose,
}: {
  recordLabel: string;
  recordHref?: string;
  onDelete: () => Promise<void>;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const handled = useFailureHandling(onClose);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blockers, setBlockers] = useState<
    readonly DeleteRefusalBlocker[] | undefined
  >(undefined);
  const copy = materialDeleteCopy(recordLabel);

  async function handleConfirm() {
    if (pending) return;
    setPending(true);
    setError(null);
    setBlockers(undefined);
    try {
      await onDelete();
      onDeleted();
    } catch (failure: unknown) {
      if (handled(failure)) return;
      const refusal = extractMaterialDeleteRefusal(failure, recordHref);
      if (refusal) {
        setError(refusal.message);
        setBlockers(refusal.blockers);
      } else {
        setError(copy.fallbackError);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <ConfirmDialog
      title={copy.title}
      description={copy.body}
      confirmLabel={copy.confirmLabel}
      pendingLabel={copy.pendingLabel}
      pending={pending}
      error={error}
      blockers={blockers}
      onConfirm={() => void handleConfirm()}
      onClose={onClose}
    />
  );
}

function ImpactTree({
  node,
  onNavigate,
}: {
  node: CascadeNode;
  onNavigate: () => void;
}) {
  return (
    <li>
      {node.href ? (
        <a href={node.href} onClick={onNavigate}>
          {node.label}
        </a>
      ) : (
        node.label
      )}
      {node.children.length > 0 && (
        <ul>
          {node.children.map((child) => (
            <ImpactTree key={child.id} node={child} onNavigate={onNavigate} />
          ))}
        </ul>
      )}
    </li>
  );
}

function CascadeDelete({
  apiPath,
  preview,
  title,
  onRefresh,
  onDeleted,
  onClose,
}: {
  apiPath: string;
  preview: DeletePreview;
  title: string;
  onRefresh: () => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const auth = useAuth();
  const handled = useFailureHandling(onClose);
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const { totals } = preview;
  const label = preview.root.label;
  // Letters and digits only: a fallback label such as "Seed lot · 1a2b3c4d" stays typeable on a phone.
  const matches = confirmsLabel(typed, label);
  const emptied = preview.kept_acquisitions.filter(
    (item) => item.remaining_linked === 0,
  );
  const activity = previewActivityLines(preview);

  async function handleConfirm() {
    if (pending || !matches || preview.exceeds_cap) return;
    setPending(true);
    setError(null);
    setStale(false);
    try {
      await cascadeDelete(
        apiPath,
        preview.preview_token,
        activeCsrfToken(auth.state),
        auth.capability,
      );
      onDeleted();
    } catch (failure: unknown) {
      if (handled(failure)) return;
      const code = extractApiConflictDetail(failure)?.code;
      if (code === "delete_preview_stale") {
        setStale(true);
        setError(t("materialDelete.previewStale"));
      } else if (code === "cascade_limit_exceeded") {
        setError(t("materialDelete.capRefused"));
      } else {
        setError(t("materialDelete.failed"));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <ConfirmDialog
      title={title}
      description={t("materialDelete.cascadeBody", {
        count: Math.max(totals.primary_records_deleted - 1, 0),
      })}
      confirmLabel={t("materialDelete.deleteAction")}
      pendingLabel={t("materialDelete.deleting")}
      pending={pending}
      confirmDisabled={!matches || preview.exceeds_cap}
      error={error}
      onConfirm={() => void handleConfirm()}
      onClose={onClose}
    >
      <div className="material-delete">
        {preview.reverse_instead && (
          <p className="notice">{t("materialDelete.reverseInsteadHint")}</p>
        )}
        {preview.parent_side_effects_warning && (
          <p className="notice notice--duplicate">
            {t("materialDelete.parentWarning")}
          </p>
        )}
        {preview.exceeds_cap && (
          <p className="notice notice--error">
            {t("materialDelete.capExceeded", {
              count: totals.primary_records_deleted,
              limit: preview.cap_limit,
            })}
          </p>
        )}
        <details open>
          <summary>
            {t("materialDelete.recordsHeading", {
              count: totals.primary_records_deleted,
            })}
          </summary>
          <ul className="material-delete__tree">
            <ImpactTree node={preview.root} onNavigate={onClose} />
          </ul>
        </details>
        {(activity.length > 0 || totals.media_files_deleted > 0) && (
          <details>
            <summary>{t("materialDelete.activityHeading")}</summary>
            <ul>
              {activity.map((line) => (
                <li key={line}>{line}</li>
              ))}
              {totals.media_files_deleted > 0 && (
                <li>
                  {t("materialDelete.mediaFilesDeleted", {
                    count: totals.media_files_deleted,
                  })}
                </li>
              )}
            </ul>
          </details>
        )}
        {(preview.detached.length > 0 || totals.media_links_unlinked > 0) && (
          <section aria-label={t("materialDelete.detachedHeading")}>
            <h4>{t("materialDelete.detachedHeading")}</h4>
            <ul>
              {preview.detached.map((item) => (
                <li key={item.id}>
                  {item.label}: {detachedLabel(item.reason)}
                </li>
              ))}
              {totals.media_links_unlinked > 0 && (
                <li>
                  {t("materialDelete.sharedPhotosKept", {
                    count: totals.media_links_unlinked,
                  })}
                </li>
              )}
            </ul>
          </section>
        )}
        {emptied.length > 0 && (
          <section aria-label={t("materialDelete.keptHeading")}>
            <h4>{t("materialDelete.keptHeading")}</h4>
            <ul>
              {emptied.map((item) => (
                <li key={item.id}>
                  {t("materialDelete.keptAcquisition", { label: item.label })}
                </li>
              ))}
            </ul>
          </section>
        )}
        {stale && (
          <button
            type="button"
            className="button--secondary"
            onClick={onRefresh}
          >
            {t("materialDelete.refreshPreview")}
          </button>
        )}
        {!preview.exceeds_cap && (
          <label className="material-delete__confirm">
            {t("materialDelete.typeToConfirm", { label })}
            <input
              type="text"
              value={typed}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              disabled={pending}
              onChange={(event) => {
                setTyped(event.target.value);
              }}
            />
          </label>
        )}
      </div>
    </ConfirmDialog>
  );
}
