import { PageFrame } from "../components/PageFrame";
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useState,
  type SyntheticEvent,
} from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { DirectorySearch } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { ErrorState, LoadingState } from "../components/WorkspaceUI";
import { getT } from "../i18n";
import { fieldCaptureCatalog } from "../i18n/catalogs/fieldCapture";
import { listTargets, type TargetPage } from "../media/api";
import { mediaTargets } from "../media/targets";
import { useServerCapability, useServerVersion } from "../mobile/capabilities";
import { isNativeShell } from "../mobile/runtime";
import type { PartialDate } from "../seed-lots/api";
import {
  attachedRecordHref,
  attachFieldCaptureDraft,
  discardFieldCaptureDraft,
  listFieldCaptureDrafts,
  scannedRouteToDraftAttachTarget,
  type FieldCaptureDraftAttachTarget,
  type FieldCaptureDraftResponse,
} from "./api";
import { useOptionalFieldOutbox } from "./outbox/context";
import "./field-capture.css";

const t = getT(fieldCaptureCatalog);

const NativeScanButton = lazy(() =>
  import("../mobile/NativeLabelScan").then((module) => ({
    default: module.NativeScanButton,
  })),
);

function apiDetailCode(failure: unknown): string | null {
  if (
    failure instanceof ApiError &&
    failure.body &&
    typeof failure.body === "object"
  ) {
    const detail = (failure.body as { detail?: unknown }).detail;
    if (detail && typeof detail === "object" && "code" in detail) {
      const code = (detail as { code?: unknown }).code;
      if (typeof code === "string" && code) return code;
    }
  }
  return null;
}

function apiErrorMessage(failure: unknown): string {
  if (
    failure instanceof ApiError &&
    failure.body &&
    typeof failure.body === "object"
  ) {
    const detail = (failure.body as { detail?: unknown }).detail;
    if (detail && typeof detail === "object" && "message" in detail) {
      const message = (detail as { message?: unknown }).message;
      if (typeof message === "string" && message.trim()) return message;
    }
  }
  if (failure instanceof Error && failure.message) return failure.message;
  return t("fieldCaptureDrafts.failed");
}

function formatCapturedOn(value: PartialDate): string {
  const year = String(value.year).padStart(4, "0");
  if (value.precision === "year" || value.month == null) return year;
  const month = String(value.month).padStart(2, "0");
  if (value.precision === "month" || value.day == null)
    return `${year}-${month}`;
  return `${year}-${month}-${String(value.day).padStart(2, "0")}`;
}

function formatPositionSummary(draft: FieldCaptureDraftResponse): string {
  if (draft.latitude == null || draft.longitude == null) {
    return t("fieldCaptureDrafts.noPosition");
  }
  const coords = `${draft.latitude}, ${draft.longitude}`;
  if (draft.coordinate_accuracy_m == null) return coords;
  return `${coords} (±${String(Math.round(Number(draft.coordinate_accuracy_m)))} m)`;
}

function AttachDraftDialog({
  draft,
  onClose,
  onAttached,
  onDraftNotOpen,
}: {
  draft: FieldCaptureDraftResponse;
  onClose: () => void;
  onAttached: (
    targetType: FieldCaptureDraftAttachTarget,
    targetId: string,
  ) => void;
  onDraftNotOpen: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const token = activeCsrfToken(auth.state);

  const typeId = useId();
  const queryId = useId();
  const [targetType, setTargetType] =
    useState<FieldCaptureDraftAttachTarget>("plant");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<TargetPage | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [scannedLabel, setScannedLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listTargets(targetType, query, offset, capability, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setPage(value);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setError(apiErrorMessage(failure));
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, targetType, query, offset, sessionExpired]);

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || !token || pending) return;
    setPending(true);
    setError(null);
    try {
      const result = await attachFieldCaptureDraft(
        draft.id,
        { target_type: targetType, target_id: selectedId },
        token,
        capability,
      );
      onAttached(result.target_type, result.target_id);
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
      } else if (
        failure instanceof ApiError &&
        failure.status === 409 &&
        apiDetailCode(failure) === "draft_not_open"
      ) {
        onDraftNotOpen();
      } else {
        setError(apiErrorMessage(failure));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <TaskDialog
      title={t("fieldCaptureDrafts.attachTitle")}
      onClose={() => {
        if (!pending) onClose();
      }}
      dismissOnBackdrop={!pending}
    >
      <form
        className="field-capture-attach-form"
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <div className="field">
          <label htmlFor={typeId}>{t("fieldCaptureDrafts.recordType")}</label>
          <select
            id={typeId}
            value={targetType}
            disabled={pending}
            onChange={(event) => {
              setTargetType(
                event.target.value as FieldCaptureDraftAttachTarget,
              );
              setSelectedId("");
              setScannedLabel(null);
              setOffset(0);
              setPage(null);
              setError(null);
            }}
          >
            {mediaTargets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </div>

        <DirectorySearch
          id={queryId}
          label={t("fieldCaptureDrafts.searchRecords")}
          placeholder={t("fieldCaptureDrafts.searchPlaceholder")}
          value={query}
          disabled={pending}
          onChange={(value) => {
            setQuery(value);
            setSelectedId("");
            setScannedLabel(null);
            setOffset(0);
            setPage(null);
            setError(null);
          }}
        />

        {isNativeShell() && (
          <div className="field-capture-attach-scan">
            <Suspense fallback={null}>
              <NativeScanButton
                onRoute={(route) => {
                  const mapped = scannedRouteToDraftAttachTarget(route);
                  if (!mapped) return;
                  setTargetType(mapped.targetType);
                  setSelectedId(mapped.targetId);
                  setScannedLabel(mapped.label);
                  setError(null);
                }}
              />
            </Suspense>
            {scannedLabel && (
              <p className="field-help" role="status">
                {t("fieldCaptureDrafts.scannedTarget", { label: scannedLabel })}
              </p>
            )}
          </div>
        )}

        {!page && !error && (
          <p role="status">{t("fieldCaptureDrafts.loadingRecords")}</p>
        )}

        {page && (
          <>
            <div className="media-target-choices">
              {page.items.map((record) => (
                <label key={record.id}>
                  <input
                    type="radio"
                    name="draft-attach-target"
                    value={record.id}
                    checked={selectedId === record.id}
                    disabled={pending}
                    onChange={() => {
                      setSelectedId(record.id);
                      setScannedLabel(null);
                    }}
                  />
                  {record.label}
                </label>
              ))}
            </div>
            {page.total === 0 && <p>{t("fieldCaptureDrafts.noMatches")}</p>}
            <div className="actions media-pagination">
              <button
                type="button"
                className="button button--secondary"
                disabled={pending || offset === 0}
                onClick={() => {
                  setOffset(Math.max(0, offset - page.limit));
                  setPage(null);
                  setSelectedId("");
                }}
              >
                {t("fieldCaptureDrafts.previousRecords")}
              </button>
              {page.total > 0 && (
                <span>
                  {t("fieldCaptureDrafts.pageRange", {
                    start: offset + 1,
                    end: Math.min(offset + page.limit, page.total),
                    total: page.total,
                  })}
                </span>
              )}
              <button
                type="button"
                className="button button--secondary"
                disabled={pending || offset + page.limit >= page.total}
                onClick={() => {
                  setOffset(offset + page.limit);
                  setPage(null);
                  setSelectedId("");
                }}
              >
                {t("fieldCaptureDrafts.nextRecords")}
              </button>
            </div>
          </>
        )}

        {error && (
          <p className="notice notice--error" role="alert">
            {error}
          </p>
        )}

        <div className="actions">
          <button
            type="submit"
            className="button button--primary"
            disabled={!selectedId || pending}
          >
            {pending
              ? t("fieldCaptureDrafts.attaching")
              : t("fieldCaptureDrafts.attach")}
          </button>
          <button
            type="button"
            className="button button--secondary"
            disabled={pending}
            onClick={onClose}
          >
            {t("fieldCaptureScreen.backToDrafts")}
          </button>
        </div>
      </form>
    </TaskDialog>
  );
}

/** FIELD-CAPTURE-001 addendum 2: open "To complete" drafts list (desktop and mobile). */
export function FieldCaptureDraftsScreen() {
  const auth = useAuth();
  const outbox = useOptionalFieldOutbox();
  const waitingDraftCount = outbox?.waitingDraftCount ?? 0;
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const token = activeCsrfToken(auth.state);
  const titleId = useId();
  const hasFieldCapture = useServerCapability("field-capture");
  const hasFieldCaptureDrafts = useServerCapability("field-capture-drafts");
  const serverVersion = useServerVersion();

  const isDemoReadOnly =
    auth.state.status === "authenticated" && auth.state.session.demo_readonly;

  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "error" }
    | { status: "ready"; items: FieldCaptureDraftResponse[] }
  >(() =>
    isDemoReadOnly ? { status: "ready", items: [] } : { status: "loading" },
  );

  const [attachTarget, setAttachTarget] =
    useState<FieldCaptureDraftResponse | null>(null);
  const [discardTarget, setDiscardTarget] =
    useState<FieldCaptureDraftResponse | null>(null);
  const [discardPending, setDiscardPending] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);
  const [attachedNotice, setAttachedNotice] = useState<{
    href: string;
  } | null>(null);
  const [staleDraftNotice, setStaleDraftNotice] = useState<string | null>(null);

  useEffect(() => {
    if (
      !authorized ||
      !hasFieldCapture ||
      !hasFieldCaptureDrafts ||
      isDemoReadOnly
    ) {
      return;
    }
    const controller = new AbortController();
    void listFieldCaptureDrafts(capability, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setState({ status: "ready", items: res.items });
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setState({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    attempt,
    sessionExpired,
    hasFieldCapture,
    hasFieldCaptureDrafts,
    waitingDraftCount,
    isDemoReadOnly,
  ]);

  async function confirmDiscard() {
    if (!discardTarget || !token || discardPending) return;
    setDiscardPending(true);
    setDiscardError(null);
    try {
      await discardFieldCaptureDraft(discardTarget.id, token, capability);
      const removedId = discardTarget.id;
      setDiscardTarget(null);
      setState((prev) =>
        prev.status === "ready"
          ? {
              status: "ready",
              items: prev.items.filter((item) => item.id !== removedId),
            }
          : prev,
      );
    } catch (failure: unknown) {
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      setDiscardError(apiErrorMessage(failure));
    } finally {
      setDiscardPending(false);
    }
  }

  if (!hasFieldCapture) {
    return (
      <section
        aria-labelledby={titleId}
        className="workspace ui-page field-capture-page"
      >
        <PageFrame
          titleId={titleId}
          eyebrow={t("fieldCaptureScreen.collection")}
          title={t("fieldCaptureScreen.fieldCapture")}
        />
        <section className="field-capture-card">
          <p>
            {serverVersion
              ? t("fieldCaptureScreen.serverUnsupported", { serverVersion })
              : t("fieldCaptureScreen.serverUnsupportedUnknownVersion")}
          </p>
          <div className="field-capture-success__actions">
            <a href="#/dashboard" className="button-link button--primary">
              {t("fieldCaptureScreen.backHome")}
            </a>
          </div>
        </section>
      </section>
    );
  }

  if (!hasFieldCaptureDrafts) {
    return (
      <section
        aria-labelledby={titleId}
        className="workspace ui-page field-capture-page"
      >
        <PageFrame
          titleId={titleId}
          eyebrow={t("fieldCaptureScreen.fieldCapture")}
          title={t("fieldCaptureDrafts.title")}
        />
        <section className="field-capture-card">
          <p>
            {serverVersion
              ? t("fieldCaptureDrafts.serverUnsupported", { serverVersion })
              : t("fieldCaptureDrafts.serverUnsupportedUnknownVersion")}
          </p>
          <div className="field-capture-success__actions">
            <a href="#/field-capture" className="button-link button--primary">
              {t("fieldCaptureDrafts.newCapture")}
            </a>
            <a href="#/dashboard" className="button-link button--secondary">
              {t("fieldCaptureScreen.backHome")}
            </a>
          </div>
        </section>
      </section>
    );
  }

  return (
    <section
      aria-labelledby={titleId}
      className="workspace ui-page field-capture-page field-capture-page--wide"
    >
      <PageFrame
        titleId={titleId}
        eyebrow={t("fieldCaptureScreen.fieldCapture")}
        title={t("fieldCaptureDrafts.title")}
        description={t("fieldCaptureDrafts.subtitle")}
        actions={
          <a href="#/field-capture" className="button-link button--primary">
            {t("fieldCaptureDrafts.newCapture")}
          </a>
        }
      />

      {waitingDraftCount > 0 && (
        <div
          className="field-capture-notice field-capture-notice--warning"
          role="status"
        >
          <p>
            {t("fieldCaptureDrafts.waitingDraftsBanner", {
              count: waitingDraftCount,
            })}
          </p>
          <div className="field-capture-notice__actions">
            <a
              href="#/field-capture/outbox"
              className="button-link button--secondary"
            >
              {t("fieldCaptureDrafts.viewWaiting")}
            </a>
          </div>
        </div>
      )}

      {attachedNotice && (
        <div
          className="field-capture-notice field-capture-notice--success"
          role="status"
        >
          <p>{t("fieldCaptureDrafts.attachedNotice")}</p>
          <a
            href={attachedNotice.href}
            className="button-link button--secondary"
          >
            {t("fieldCaptureDrafts.openRecord")}
          </a>
        </div>
      )}

      {staleDraftNotice && (
        <div
          className="field-capture-notice field-capture-notice--warning"
          role="alert"
        >
          <p>{staleDraftNotice}</p>
        </div>
      )}

      {state.status === "loading" ? (
        <LoadingState>{t("fieldCaptureDrafts.loading")}</LoadingState>
      ) : state.status === "error" ? (
        <ErrorState
          onRetry={() => {
            setState({ status: "loading" });
            setAttempt((value) => value + 1);
          }}
        >
          {t("fieldCaptureDrafts.unavailable")}
        </ErrorState>
      ) : state.items.length === 0 ? (
        <section className="field-capture-card">
          <p>{t("fieldCaptureDrafts.empty")}</p>
          <a href="#/field-capture" className="button-link button--primary">
            {t("fieldCaptureDrafts.newCapture")}
          </a>
        </section>
      ) : (
        <ul className="field-capture-drafts-list">
          {state.items.map((draft) => {
            const dateLabel = formatCapturedOn(draft.captured_on);
            return (
              <li key={draft.id} className="field-capture-draft-card">
                <div className="field-capture-draft-card__top">
                  <div className="field-capture-draft-card__thumb">
                    {draft.thumbnail_url ? (
                      <img
                        src={draft.thumbnail_url}
                        alt={t("fieldCaptureDrafts.thumbnailAlt", {
                          date: dateLabel,
                        })}
                      />
                    ) : (
                      <span>{t("fieldCaptureDrafts.noPhoto")}</span>
                    )}
                  </div>
                  <div className="field-capture-draft-card__meta">
                    <span className="field-capture-draft-card__date">
                      {dateLabel}
                    </span>
                    <span className="field-help">
                      {formatPositionSummary(draft)}
                    </span>
                    <p className="field-capture-draft-card__notes">
                      {draft.notes ?? t("fieldCaptureDrafts.noNotes")}
                    </p>
                  </div>
                </div>

                {!draft.photo_attachment_id && (
                  <p className="field-help">
                    {t("fieldCaptureDrafts.requiresPhoto")}
                  </p>
                )}

                <div className="field-capture-draft-card__actions">
                  <a
                    href={`#/field-capture?draft=${encodeURIComponent(draft.id)}`}
                    className="button-link button--primary"
                  >
                    {t("fieldCaptureDrafts.createNewItem")}
                  </a>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={!draft.photo_attachment_id}
                    onClick={() => {
                      setAttachedNotice(null);
                      setStaleDraftNotice(null);
                      setAttachTarget(draft);
                    }}
                  >
                    {t("fieldCaptureDrafts.attachToExisting")}
                  </button>
                  <button
                    type="button"
                    className="button button--danger"
                    onClick={() => {
                      setDiscardError(null);
                      setDiscardTarget(draft);
                    }}
                  >
                    {t("fieldCaptureDrafts.discard")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {attachTarget && (
        <AttachDraftDialog
          draft={attachTarget}
          onClose={() => {
            setAttachTarget(null);
          }}
          onAttached={(targetType, targetId) => {
            const completedId = attachTarget.id;
            setAttachTarget(null);
            setState((prev) =>
              prev.status === "ready"
                ? {
                    status: "ready",
                    items: prev.items.filter((item) => item.id !== completedId),
                  }
                : prev,
            );
            setAttachedNotice({
              href: attachedRecordHref(targetType, targetId),
            });
          }}
          onDraftNotOpen={() => {
            setAttachTarget(null);
            setStaleDraftNotice(t("fieldCaptureDrafts.alreadyCompleted"));
            setAttempt((value) => value + 1);
          }}
        />
      )}

      {discardTarget && (
        <ConfirmDialog
          title={t("fieldCaptureDrafts.discardLabel")}
          description={t("fieldCaptureDrafts.discardConfirm")}
          confirmLabel={t("fieldCaptureDrafts.discard")}
          pendingLabel={t("fieldCaptureDrafts.discarding")}
          pending={discardPending}
          error={discardError}
          onConfirm={() => {
            void confirmDiscard();
          }}
          onClose={() => {
            if (!discardPending) {
              setDiscardTarget(null);
              setDiscardError(null);
            }
          }}
        />
      )}
    </section>
  );
}
