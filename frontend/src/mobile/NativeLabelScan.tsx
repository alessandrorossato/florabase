/**
 * MOBILE-005 native label scanning UI. Imported only through React.lazy from native-only
 * branches in LabelScanFlow and WorkbenchShell, so the web/PWA path never loads it.
 */
import { useCanWrite } from "../auth/useCanWrite";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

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
// MoveDialog stays inside this native-only lazy chunk (MOBILE-005 extension point).
import { MoveDialog } from "../move/MoveDialog";
import { uploadPhoto } from "../photos/api";
import {
  cleanupCapturedPhotoIfNative,
  validateImageFile,
} from "../photos/imageValidation";
import { lightHaptic } from "./haptics";
import { resizePhoto } from "../photos/resizePhoto";
import { rejectionMessage } from "./incomingShare";
import {
  openAppSettings,
  scanLabel,
  scanMessage,
  subscribeLaunchAction,
  type ScanOutcome,
} from "./qrScanner";
import {
  isScanSessionRoute,
  SCAN_MOVE_KIND,
  scanQuickActions,
  scanTarget,
  scanTargetToPhotoTarget,
  type ScanTarget,
} from "./scanActions";
import { SCAN_REQUEST_EVENT } from "./scanRequest";
import { scanSession } from "./scanSession";
import "./native-scan.css";
import { getT } from "../i18n";
import { mobileCatalog } from "../i18n/catalogs/mobile";
const t = getT(mobileCatalog);

/** Runs the native scanner; a label starts a bench session, anything else returns a message. */
function useScanner(onRoute: (route: string) => void) {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ScanOutcome | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function scan() {
    if (busy) return;
    setBusy(true);
    setOutcome(null);
    const result = await scanLabel();
    if (result.kind === "route") lightHaptic();
    if (!mounted.current) {
      if (result.kind === "route") {
        scanSession.start(result.route);
        onRoute(result.route);
      }
      return;
    }
    setBusy(false);
    if (result.kind === "route") {
      scanSession.start(result.route);
      onRoute(result.route);
      return;
    }
    setOutcome(result.kind === "cancelled" ? null : result);
  }
  return { busy, outcome, scan };
}

function ScanFeedback({ outcome }: { outcome: ScanOutcome | null }) {
  if (!outcome) return null;
  return (
    <div className="native-scan__feedback" role="alert">
      <p>{scanMessage(outcome)}</p>
      {outcome.kind === "denied" && outcome.permanent && (
        <button
          type="button"
          className="button--secondary"
          onClick={() => void openAppSettings().catch(() => undefined)}
        >
          <Icon name="settings" />
          {t("nativeLabelScan.openAndroidSettings")}
        </button>
      )}
    </div>
  );
}

/** Replaces the browser camera scan in the Record sheet when running in the Android app. */
export function NativeScanButton({
  onRoute,
}: {
  onRoute: (route: string) => void;
}) {
  const { busy, outcome, scan } = useScanner(onRoute);
  return (
    <div className="wb-scan native-scan">
      <button
        type="button"
        className="button--secondary"
        disabled={busy}
        onClick={() => void scan()}
      >
        <Icon name="tag" />
        {busy ? t("nativeLabelScan.scanning") : t("nativeLabelScan.scanLabel")}
      </button>
      <ScanFeedback outcome={outcome} />
    </div>
  );
}

type RecordState =
  | { status: "loading" }
  | { status: "found"; title: string | null }
  | { status: "missing" }
  | { status: "error" };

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

/** Names the scanned record and tells a deleted or foreign-instance label apart. */
function useScannedRecord(target: ScanTarget | null): RecordState {
  const auth = useAuth();
  const { capability } = auth;
  const [answer, setAnswer] = useState<{
    path: string;
    state: RecordState;
  } | null>(null);
  const path = target?.apiPath ?? null;
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    requestJson<NamedRecord>(path, { capability, signal: controller.signal })
      .then((record) => {
        setAnswer({
          path,
          state: { status: "found", title: recordTitle(record) },
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        setAnswer({
          path,
          state:
            error instanceof ApiError &&
            (error.status === 404 || error.status === 422)
              ? { status: "missing" }
              : { status: "error" },
        });
      });
    return () => {
      controller.abort();
    };
  }, [capability, path]);
  return answer?.path === path ? answer.state : { status: "loading" };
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

/**
 * Mounted once in the shell (native only): the quick-action sheet after a scan, the
 * "Scan next label" bar while a bench session is active, and the launcher shortcuts.
 */
export function NativeScanLayer({
  hash,
  onNavigate,
}: {
  hash: string;
  onNavigate: (href: string) => void;
}) {
  const canWrite = useCanWrite();
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const csrfToken = activeCsrfToken(auth.state);
  const captionId = useId();
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const session = useSyncExternalStore(scanSession.subscribe, scanSession.get);
  const navigate = useRef(onNavigate);
  useEffect(() => {
    navigate.current = onNavigate;
  });
  const scanner = useScanner((route) => {
    navigate.current(route);
  });
  const scanRef = useRef(scanner.scan);
  useEffect(() => {
    scanRef.current = scanner.scan;
  });
  // MOBILE-UX-001: the phone header's Scan button.
  useEffect(() => {
    const scan = () => void scanRef.current();
    window.addEventListener(SCAN_REQUEST_EVENT, scan);
    return () => {
      window.removeEventListener(SCAN_REQUEST_EVENT, scan);
    };
  }, []);
  useEffect(
    () =>
      subscribeLaunchAction((action) => {
        if (action === "scan") {
          void scanRef.current();
        } else {
          scanSession.closeSheet();
          navigate.current("#/field-capture?camera=1");
        }
      }),
    [],
  );
  // Leaving the scanned records ends the bench session.
  useEffect(() => {
    if (session.route && !isScanSessionRoute(hash)) scanSession.end();
  }, [hash, session.route]);

  const target = session.route ? scanTarget(session.route) : null;
  useWhatsNewBlocker(
    "native-scan-layer",
    Boolean(session.route && session.sheetOpen && target) || scanner.busy,
  );
  const photoTarget = target ? scanTargetToPhotoTarget(target) : null;
  const record = useScannedRecord(session.sheetOpen ? target : null);
  // A Move belongs to the scanned record: a new scan or a closed sheet drops it.
  const [moving, setMoving] = useState<string | null>(null);
  const movingThis =
    moving !== null && moving === session.route && session.sheetOpen;

  const [photoState, setPhotoState] = useState<{
    route: string | null;
    file: File | null;
    caption: string;
    saving: boolean;
    saved: boolean;
    error: string | null;
  }>({
    route: null,
    file: null,
    caption: "",
    saving: false,
    saved: false,
    error: null,
  });

  const activePhoto =
    photoState.route === session.route
      ? photoState
      : {
          route: session.route,
          file: null,
          caption: "",
          saving: false,
          saved: false,
          error: null,
        };

  const [preparingPhoto, setPreparingPhoto] = useState(false);

  function clearStagedPhoto(cleanupFile = true) {
    if (cleanupFile && activePhoto.file) {
      cleanupCapturedPhotoIfNative(activePhoto.file);
    }
    if (cameraInputRef.current) cameraInputRef.current.value = "";
    setPhotoState({
      route: session.route,
      file: null,
      caption: "",
      saving: false,
      saved: false,
      error: null,
    });
  }

  const { dismiss: dismissSheet, discardDialog } = useFormDismissal({
    open: session.sheetOpen,
    busy: activePhoto.saving,
    isDirty: () => activePhoto.file !== null,
    onClose: () => {
      clearStagedPhoto(true);
      scanSession.closeSheet();
    },
  });

  async function saveTakenPhoto() {
    if (!photoTarget || !activePhoto.file || !csrfToken || activePhoto.saving) {
      return;
    }
    const fileToUpload = activePhoto.file;
    setPhotoState((prev) => ({
      ...prev,
      route: session.route,
      saving: true,
      error: null,
    }));
    try {
      await uploadPhoto(
        photoTarget.target,
        photoTarget.id,
        fileToUpload,
        {
          caption: activePhoto.caption,
          attribution: "",
          licence_label: "",
          licence_url: "",
        },
        csrfToken,
        capability,
      );
      cleanupCapturedPhotoIfNative(fileToUpload);
      if (cameraInputRef.current) cameraInputRef.current.value = "";
      setPhotoState({
        route: session.route,
        file: null,
        caption: "",
        saving: false,
        saved: true,
        error: null,
      });
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      setPhotoState((prev) => ({
        ...prev,
        route: session.route,
        saving: false,
        error: t("nativeLabelScan.photoSaveFailed"),
      }));
    }
  }

  if (session.route && session.sheetOpen && target && movingThis) {
    return (
      <MoveDialog
        targets={[{ kind: SCAN_MOVE_KIND[target.kind], id: target.recordId }]}
        onCancel={() => {
          setMoving(null);
        }}
        onDone={() => {
          setMoving(null);
          scanSession.closeSheet();
        }}
      />
    );
  }

  if (session.route && session.sheetOpen && target) {
    // Field actions are pinned; label printing is a bench task, so it sits apart below.
    const allActions = scanQuickActions(session.route).filter(
      (action) => canWrite || !action.writes,
    );
    const actions = allActions.filter((a) => !a.href.startsWith("#/labels"));
    const secondaryActions = allActions.filter((a) =>
      a.href.startsWith("#/labels"),
    );
    const showQuickActions =
      record.status !== "missing" && !preparingPhoto && !activePhoto.file;
    const renderAction = (action: (typeof allActions)[number]) => (
      <a
        key={action.href}
        href={action.href}
        className="wb-record__action"
        onClick={(event) => {
          event.preventDefault();
          scanSession.closeSheet();
          onNavigate(action.href);
        }}
      >
        <Icon name={action.icon} />
        {action.label}
      </a>
    );
    const scanNextClass = showQuickActions
      ? "wb-record__action"
      : "button--secondary";
    const scanNextButton = (
      <button
        type="button"
        className={scanNextClass}
        disabled={scanner.busy || activePhoto.saving}
        onClick={() => {
          clearStagedPhoto(true);
          void scanner.scan();
        }}
      >
        <Icon name="tag" />
        {t("nativeLabelScan.scanNextLabel")}
      </button>
    );
    return (
      <>
        <TaskDialog
          title={t("nativeLabelScan.labelScanned")}
          className="wb-sheet wb-record native-scan-sheet"
          onClose={dismissSheet}
          dismissOnBackdrop
        >
          <div className="wb-sheet__header">
            <h2>
              {target.noun}
              {record.status === "found" && record.title ? (
                <span className="wb-record__hint">{record.title}</span>
              ) : null}
            </h2>
            <button
              type="button"
              className="button--secondary"
              disabled={activePhoto.saving}
              onClick={dismissSheet}
            >
              {t("nativeLabelScan.close")}
            </button>
          </div>
          {record.status === "missing" ? (
            <p className="field-error" role="alert">
              {t("nativeLabelScan.thisLabelDoesNotMatch", {
                serverHost: serverHost(),
              })}
            </p>
          ) : preparingPhoto ? (
            <p className="field-help" role="status">
              {t("nativeLabelScan.preparingPhoto")}
            </p>
          ) : activePhoto.file ? (
            <div className="wb-record__group">
              <p className="field-help">
                {t("nativeLabelScan.photoSelected", {
                  filename: activePhoto.file.name,
                })}
              </p>
              <div className="field">
                <label htmlFor={captionId}>
                  {t("nativeLabelScan.photoCaption")}
                </label>
                <textarea
                  id={captionId}
                  maxLength={2000}
                  value={activePhoto.caption}
                  disabled={activePhoto.saving}
                  onChange={(event) => {
                    const nextCaption = event.currentTarget.value;
                    setPhotoState((prev) => ({
                      ...prev,
                      route: session.route,
                      caption: nextCaption,
                    }));
                  }}
                />
              </div>
              {activePhoto.error && (
                <p className="field-error" role="alert">
                  {activePhoto.error}
                </p>
              )}
              <div className="actions">
                <button
                  type="button"
                  className="button--primary"
                  disabled={activePhoto.saving || !csrfToken}
                  onClick={() => {
                    void saveTakenPhoto();
                  }}
                >
                  {activePhoto.saving
                    ? t("nativeLabelScan.savingPhoto")
                    : activePhoto.error
                      ? t("nativeLabelScan.retryPhoto")
                      : t("nativeLabelScan.savePhoto")}
                </button>
                <button
                  type="button"
                  className="button--secondary"
                  disabled={activePhoto.saving}
                  onClick={() => {
                    clearStagedPhoto(true);
                  }}
                >
                  {t("nativeLabelScan.cancelPhoto")}
                </button>
              </div>
            </div>
          ) : (
            <nav
              className="wb-record__group"
              aria-label={t("nativeLabelScan.quickActionsForThis", {
                noun: target.noun,
              })}
            >
              {actions.map(renderAction)}
              {canWrite && photoTarget && (
                <>
                  <button
                    type="button"
                    className="wb-record__action"
                    onClick={() => {
                      cameraInputRef.current?.click();
                    }}
                  >
                    <Icon name="camera" />
                    {t("nativeLabelScan.takePhoto")}
                  </button>
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="sr-only"
                    tabIndex={-1}
                    aria-label={t("nativeLabelScan.takePhoto")}
                    onChange={(event) => {
                      const input = event.currentTarget;
                      void (async () => {
                        const chosen = input.files?.[0];
                        if (!chosen) return;
                        setPreparingPhoto(true);
                        let picked: File;
                        try {
                          picked = await resizePhoto(chosen);
                        } finally {
                          setPreparingPhoto(false);
                        }
                        const check = validateImageFile(picked);
                        if (!check.ok) {
                          cleanupCapturedPhotoIfNative(picked);
                          input.value = "";
                          setPhotoState({
                            route: session.route,
                            file: null,
                            caption: "",
                            saving: false,
                            saved: false,
                            error: rejectionMessage(
                              check.reason === "too_large"
                                ? "too_large"
                                : check.reason === "unsupported_type"
                                  ? "unsupported_format"
                                  : "unreadable",
                            ),
                          });
                          return;
                        }
                        setPhotoState({
                          route: session.route,
                          file: picked,
                          caption: "",
                          saving: false,
                          saved: false,
                          error: null,
                        });
                      })();
                    }}
                  />
                </>
              )}
              {canWrite && (
                <button
                  type="button"
                  className="wb-record__action"
                  onClick={() => {
                    setMoving(session.route);
                  }}
                >
                  <Icon name="pin" />
                  {t("nativeLabelScan.move")}
                </button>
              )}
              {scanNextButton}
            </nav>
          )}
          {!activePhoto.file && activePhoto.error && (
            <p className="field-error" role="alert">
              {activePhoto.error}
            </p>
          )}
          {activePhoto.saved && (
            <p className="notice notice--success" role="status">
              {t("nativeLabelScan.photoAdded")}
            </p>
          )}
          <div className="wb-record__group native-scan-sheet__secondary">
            {showQuickActions
              ? secondaryActions.map(renderAction)
              : scanNextButton}
            <ScanFeedback outcome={scanner.outcome} />
          </div>
        </TaskDialog>
        {discardDialog}
      </>
    );
  }

  if (session.route && isScanSessionRoute(hash)) {
    return (
      <div
        className="native-scan-bar"
        role="region"
        aria-label={t("nativeLabelScan.labelScanning")}
      >
        <ScanFeedback outcome={scanner.outcome} />
        <div className="native-scan-bar__actions">
          <button
            type="button"
            className="button--primary"
            disabled={scanner.busy}
            onClick={() => void scanner.scan()}
          >
            <Icon name="tag" />
            {t("nativeLabelScan.scanNextLabel")}
          </button>
          <button
            type="button"
            className="button--secondary"
            onClick={() => {
              scanSession.end();
            }}
          >
            {t("nativeLabelScan.done")}
          </button>
        </div>
      </div>
    );
  }

  // The launcher shortcut can scan before any session exists; show its feedback alone.
  return scanner.outcome ? (
    <div
      className="native-scan-bar"
      role="region"
      aria-label={t("nativeLabelScan.labelScanning")}
    >
      <ScanFeedback outcome={scanner.outcome} />
    </div>
  ) : null;
}
