/**
 * MOBILE-006 "Add shared photo" sheet (Android app only). Imported only via React.lazy behind
 * isNativeShell(), so the web/PWA bundle never downloads or evaluates it.
 */
import { useCanWrite } from "../auth/useCanWrite";
import { useEffect, useId, useState, type SyntheticEvent } from "react";

import type { components } from "../api/schema";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
  requestJson,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { getConfiguredServerUrl } from "../auth/transport";
import { Icon } from "../components/Icon";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import { TaskDialog } from "../components/TaskDialog";
import { useWhatsNewBlocker } from "../whats-new/deferral";
import { handOffSharedPhoto } from "../field-capture/sharedPhoto";
import { uploadPhoto, type PhotoTarget } from "../photos/api";
import { validateImageFile } from "../photos/imageValidation";
import { resizePhoto } from "../photos/resizePhoto";
import {
  clearPendingShare,
  isShareSearchTarget,
  loadSharedFile,
  rejectionMessage,
  SHARE_SEARCH_TARGETS,
  subscribeIncomingShare,
  type IncomingShareOutcome,
  type IncomingSharePayload,
  type ShareSearchTarget,
} from "./incomingShare";
import {
  openAppSettings,
  scanLabel,
  scanMessage,
  type ScanOutcome,
} from "./qrScanner";
import { useServerCapability } from "./capabilities";
import { scanTarget, type ScanTarget } from "./scanActions";
import "./native-share.css";
import { getT } from "../i18n";
import { mobileCatalog } from "../i18n/catalogs/mobile";

const t = getT(mobileCatalog);

type SearchResponse = components["schemas"]["SearchResponse"];
type SearchHit = components["schemas"]["SearchHit"];

interface SelectedRecord {
  target: PhotoTarget;
  id: string;
  title: string;
  detail: string | null;
  href: string;
}

interface NamedRecord {
  label?: string | null;
  display_title?: string | null;
  botanical_identity?: { display_label?: string | null } | null;
}

function recordTitle(record: NamedRecord): string | null {
  for (const candidate of [
    record.label,
    record.display_title,
    record.botanical_identity?.display_label,
  ]) {
    const text = candidate?.trim();
    if (text) return text;
  }
  return null;
}

function serverHost(): string {
  const url = getConfiguredServerUrl();
  if (!url) return t("nativeLabelScan.thisServer");
  try {
    return new URL(url).host;
  } catch {
    return t("nativeLabelScan.thisServer");
  }
}

function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  }
  return `${String(Math.max(1, Math.round(bytes / 1024)))} KiB`;
}

function scanTargetToPhotoTarget(
  scanned: ScanTarget,
): { target: PhotoTarget; id: string } | null {
  if (scanned.kind === "plant")
    return { target: "plant", id: scanned.recordId };
  if (scanned.kind === "plant-group")
    return { target: "plant_group", id: scanned.recordId };
  if (scanned.kind === "seed-lot")
    return { target: "seed_lot", id: scanned.recordId };
  return scanned.harvestId
    ? { target: "harvest", id: scanned.harvestId }
    : null;
}

const SEARCH_DEBOUNCE_MS = 180;

function buildSearchUrl(query: string): string {
  const params = new URLSearchParams();
  params.set("q", query);
  params.set("limit", "10");
  for (const kind of SHARE_SEARCH_TARGETS) {
    params.append("kind", kind);
  }
  return `/api/v1/search?${params.toString()}`;
}

export interface NativeShareLayerProps {
  onNavigate: (href: string) => void;
}

export function NativeShareLayer({ onNavigate }: NativeShareLayerProps) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const canWrite = useCanWrite();
  const [outcome, setOutcome] = useState<IncomingShareOutcome | null>(null);

  // Only consume pending shares once authenticated; while signed out, native holds the share
  // privately in cache/shared-in/ until sign-in completes (cleared on trust loss / server switch).
  // The read-only demo has no record to add a photo to, so the share waits there as well.
  useEffect(() => {
    if (!authorized || !canWrite) return;
    return subscribeIncomingShare((incoming) => {
      setOutcome(incoming);
    });
  }, [authorized, canWrite]);

  useWhatsNewBlocker("native-share-layer", authorized && outcome !== null);

  if (!authorized || outcome === null) return null;

  if (outcome.kind === "rejected") {
    return (
      <TaskDialog
        title={t("nativeShareSheet.addSharedPhoto")}
        className="wb-sheet native-share-sheet"
        onClose={() => {
          setOutcome(null);
        }}
        dismissOnBackdrop
      >
        <div className="wb-sheet__header">
          <h2>{t("nativeShareSheet.addSharedPhoto")}</h2>
          <button
            type="button"
            className="button--secondary"
            onClick={() => {
              setOutcome(null);
            }}
          >
            {t("nativeShareSheet.close")}
          </button>
        </div>
        <p className="notice notice--error" role="alert">
          {rejectionMessage(outcome.code)}
        </p>
      </TaskDialog>
    );
  }

  return (
    <NativeShareSheetBody
      key={outcome.share.id}
      share={outcome.share}
      onNavigate={onNavigate}
      onDone={() => {
        setOutcome(null);
      }}
      onCancel={() => {
        void clearPendingShare(outcome.share.id).catch(() => undefined);
        setOutcome(null);
      }}
      onSessionExpired={sessionExpired}
    />
  );
}

function NativeShareSheetBody({
  share,
  onNavigate,
  onDone,
  onCancel,
  onSessionExpired,
}: {
  share: IncomingSharePayload;
  onNavigate: (href: string) => void;
  onDone: () => void;
  onCancel: () => void;
  onSessionExpired: () => void;
}) {
  const auth = useAuth();
  const { capability } = auth;
  const csrfToken = activeCsrfToken(auth.state);
  const searchInputId = useId();
  const captionInputId = useId();

  const [query, setQuery] = useState("");
  const [searchResult, setSearchResult] = useState<{
    query: string;
    status: "ready" | "error";
    hits: (SearchHit & { kind: ShareSearchTarget })[];
  } | null>(null);
  const [selected, setSelected] = useState<SelectedRecord | null>(null);
  const [caption, setCaption] = useState("");
  const [scanning, setScanning] = useState(false);
  const [scanOutcome, setScanOutcome] = useState<ScanOutcome | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const hasFieldCapture = useServerCapability("field-capture");

  const trimmedQuery = query.trim();
  const activeSearch =
    trimmedQuery.length >= 2 && searchResult?.query === trimmedQuery
      ? searchResult
      : null;
  const searching = trimmedQuery.length >= 2 && activeSearch === null;
  const searchError =
    activeSearch?.status === "error"
      ? t("nativeShareSheet.couldNotLoadRecords")
      : null;
  const hits = activeSearch?.status === "ready" ? activeSearch.hits : [];

  useEffect(() => {
    if (trimmedQuery.length < 2) return;
    const controller = new AbortController();
    // Debounced like the command palette: one search per pause in typing, not per keystroke.
    const timer = window.setTimeout(() => {
      void requestJson<SearchResponse>(buildSearchUrl(trimmedQuery), {
        capability,
        signal: controller.signal,
      })
        .then((response) => {
          if (controller.signal.aborted) return;
          const collected: (SearchHit & { kind: ShareSearchTarget })[] = [];
          for (const group of response.groups) {
            for (const item of group.items) {
              if (isShareSearchTarget(item.kind)) {
                collected.push(item as SearchHit & { kind: ShareSearchTarget });
              }
            }
          }
          setSearchResult({
            query: trimmedQuery,
            status: "ready",
            hits: collected,
          });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || isExpectedAuthCancellation(error))
            return;
          if (error instanceof ApiError && error.status === 401) {
            onSessionExpired();
            return;
          }
          setSearchResult({ query: trimmedQuery, status: "error", hits: [] });
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [capability, onSessionExpired, trimmedQuery]);

  async function handleScanLabel() {
    if (scanning || saving) return;
    setScanning(true);
    setScanOutcome(null);
    setScanError(null);
    try {
      const result = await scanLabel();
      if (result.kind === "cancelled") return;
      if (result.kind !== "route") {
        setScanOutcome(result);
        return;
      }
      const target = scanTarget(result.route);
      const photoTarget = target ? scanTargetToPhotoTarget(target) : null;
      if (!target || !photoTarget) {
        setScanOutcome({ kind: "unrecognised" });
        return;
      }
      try {
        const record = await requestJson<NamedRecord>(target.apiPath, {
          capability,
        });
        setSelected({
          target: photoTarget.target,
          id: photoTarget.id,
          title: recordTitle(record) ?? target.noun,
          detail: target.noun,
          href: result.route,
        });
      } catch (error: unknown) {
        if (isExpectedAuthCancellation(error)) return;
        if (error instanceof ApiError && error.status === 401) {
          onSessionExpired();
          return;
        }
        setScanError(
          error instanceof ApiError &&
            (error.status === 404 || error.status === 422)
            ? t("nativeLabelScan.thisLabelDoesNotMatch", {
                serverHost: serverHost(),
              })
            : t("nativeShareSheet.couldNotLoadRecords"),
        );
      }
    } finally {
      setScanning(false);
    }
  }

  async function startFieldCapture() {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      handOffSharedPhoto(await loadSharedFile(share));
    } catch {
      setSaveError(t("nativeShareSheet.couldNotReadSharedFile"));
      setSaving(false);
      return;
    }
    await clearPendingShare(share.id).catch(() => undefined);
    onDone();
    onNavigate("#/field-capture");
  }

  async function handleSubmit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || saving || !csrfToken) return;
    setSaving(true);
    setSaveError(null);
    try {
      let file: File;
      try {
        file = await loadSharedFile(share);
      } catch {
        setSaveError(t("nativeShareSheet.couldNotReadSharedFile"));
        return;
      }
      file = await resizePhoto(file);
      const check = validateImageFile(file);
      if (!check.ok) {
        setSaveError(
          rejectionMessage(
            check.reason === "too_large"
              ? "too_large"
              : check.reason === "unsupported_type"
                ? "unsupported_format"
                : "unreadable",
          ),
        );
        return;
      }
      await uploadPhoto(
        selected.target,
        selected.id,
        file,
        {
          caption,
          attribution: "",
          licence_label: "",
          licence_url: "",
        },
        csrfToken,
        capability,
      );
      await clearPendingShare(share.id).catch(() => undefined);
      onDone();
      onNavigate(selected.href);
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        onSessionExpired();
        return;
      }
      setSaveError(t("nativeShareSheet.couldNotSavePhoto"));
    } finally {
      setSaving(false);
    }
  }

  const { dismiss, discardDialog } = useFormDismissal({
    busy: saving,
    isDirty: () => caption !== "" || selected !== null,
    onClose: onCancel,
  });

  return (
    <>
      <TaskDialog
        title={t("nativeShareSheet.addSharedPhoto")}
        className="wb-sheet native-share-sheet"
        onClose={dismiss}
        dismissOnBackdrop
      >
        <div className="wb-sheet__header">
          <h2>{t("nativeShareSheet.addSharedPhoto")}</h2>
          <button
            type="button"
            className="button--secondary"
            disabled={saving}
            onClick={dismiss}
          >
            {t("nativeShareSheet.close")}
          </button>
        </div>

        <div className="native-share-sheet__preview">
          <img
            src={share.previewUrl}
            alt={t("nativeShareSheet.previewAlt", { filename: share.filename })}
          />
          <div className="native-share-sheet__meta">
            <p className="native-share-sheet__filename">{share.filename}</p>
            <p className="field-help">{formatByteSize(share.sizeBytes)}</p>
          </div>
        </div>

        {hasFieldCapture && (
          <div className="actions">
            <button
              type="button"
              className="button--secondary"
              disabled={saving}
              onClick={() => void startFieldCapture()}
            >
              <Icon name="camera" />
              {t("nativeShareSheet.startFieldCapture")}
            </button>
          </div>
        )}

        <form onSubmit={(event) => void handleSubmit(event)}>
          <h3 className="native-share-sheet__subheading">
            {t("nativeShareSheet.attachToExistingRecord")}
          </h3>

          {selected ? (
            <div className="native-share-sheet__selected">
              <div>
                <p className="native-share-sheet__selected-title">
                  {t("nativeShareSheet.selectedRecord", {
                    title: selected.title,
                  })}
                </p>
                {selected.detail && (
                  <p className="field-help">{selected.detail}</p>
                )}
              </div>
              <button
                type="button"
                className="button--secondary"
                disabled={saving}
                onClick={() => {
                  setSelected(null);
                  setSaveError(null);
                }}
              >
                {t("nativeShareSheet.changeRecord")}
              </button>
            </div>
          ) : (
            <div className="native-share-sheet__finder">
              <div className="field">
                <label htmlFor={searchInputId}>
                  {t("nativeShareSheet.searchRecords")}
                </label>
                <input
                  id={searchInputId}
                  type="search"
                  value={query}
                  placeholder={t("nativeShareSheet.findRecordPlaceholder")}
                  disabled={saving}
                  onChange={(event) => {
                    setQuery(event.currentTarget.value);
                  }}
                />
              </div>
              <div className="actions">
                <button
                  type="button"
                  className="button--secondary"
                  disabled={scanning || saving}
                  onClick={() => void handleScanLabel()}
                >
                  <Icon name="tag" />
                  {scanning
                    ? t("nativeShareSheet.scanning")
                    : t("nativeShareSheet.orScanALabel")}
                </button>
              </div>
              {scanOutcome && (
                <div className="notice notice--error" role="alert">
                  <p>{scanMessage(scanOutcome)}</p>
                  {scanOutcome.kind === "denied" && scanOutcome.permanent && (
                    <button
                      type="button"
                      className="button--secondary"
                      onClick={() =>
                        void openAppSettings().catch(() => undefined)
                      }
                    >
                      <Icon name="settings" />
                      {t("nativeLabelScan.openAndroidSettings")}
                    </button>
                  )}
                </div>
              )}
              {scanError && (
                <p className="notice notice--error" role="alert">
                  {scanError}
                </p>
              )}
              {searchError && (
                <p className="notice notice--error" role="alert">
                  {searchError}
                </p>
              )}
              {searching ? (
                <p role="status">{t("nativeShareSheet.searching")}</p>
              ) : query.trim().length < 2 ? (
                <p className="field-help">
                  {t("nativeShareSheet.typeToSearch")}
                </p>
              ) : hits.length === 0 ? (
                <p className="field-help">
                  {t("nativeShareSheet.noMatchingRecords")}
                </p>
              ) : (
                <ul className="native-share-sheet__results">
                  {hits.map((hit) => (
                    <li key={`${hit.kind}:${hit.id}`}>
                      <button
                        type="button"
                        className="button--secondary native-share-sheet__result"
                        disabled={saving}
                        onClick={() => {
                          setSelected({
                            target: hit.kind,
                            id: hit.id,
                            title: hit.title,
                            detail: hit.context || null,
                            href: hit.href,
                          });
                          setSaveError(null);
                        }}
                      >
                        <span>{hit.title}</span>
                        {hit.context && (
                          <span className="field-help">{hit.context}</span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="field">
            <label htmlFor={captionInputId}>
              {t("nativeShareSheet.caption")}
            </label>
            <textarea
              id={captionInputId}
              name="caption"
              maxLength={2000}
              value={caption}
              disabled={saving}
              onChange={(event) => {
                setCaption(event.currentTarget.value);
              }}
            />
          </div>

          {saveError && (
            <p className="notice notice--error" role="alert">
              {saveError}
            </p>
          )}

          <div className="actions">
            <button type="submit" disabled={!selected || saving}>
              {saving
                ? t("nativeShareSheet.saving")
                : t("nativeShareSheet.savePhoto")}
            </button>
            <button
              type="button"
              className="button--secondary"
              disabled={saving}
              onClick={dismiss}
            >
              {t("nativeShareSheet.cancel")}
            </button>
          </div>
        </form>
      </TaskDialog>
      {discardDialog}
    </>
  );
}
