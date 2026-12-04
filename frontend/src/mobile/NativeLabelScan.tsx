/**
 * MOBILE-005 native label scanning UI. Imported only through React.lazy from native-only
 * branches in RecordSheet and WorkbenchShell, so the web/PWA path never loads it.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { ApiError, isExpectedAuthCancellation, requestJson } from "../auth/api";
import { useAuth } from "../auth/context";
import { getConfiguredServerUrl } from "../auth/transport";
import { Icon } from "../components/Icon";
import { TaskDialog } from "../components/TaskDialog";
// MoveDialog stays inside this native-only lazy chunk (MOBILE-005 extension point).
import { MoveDialog } from "../move/MoveDialog";
import {
  openAppSettings,
  scanLabel,
  scanMessage,
  subscribeLaunchScan,
  type ScanOutcome,
} from "./qrScanner";
import {
  isScanSessionRoute,
  SCAN_MOVE_KIND,
  scanQuickActions,
  scanTarget,
  type ScanTarget,
} from "./scanActions";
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
 * "Scan next label" bar while a bench session is active, and the launcher shortcut.
 */
export function NativeScanLayer({
  hash,
  onNavigate,
}: {
  hash: string;
  onNavigate: (href: string) => void;
}) {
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
  useEffect(
    () =>
      subscribeLaunchScan(() => {
        void scanRef.current();
      }),
    [],
  );
  // Leaving the scanned records ends the bench session.
  useEffect(() => {
    if (session.route && !isScanSessionRoute(hash)) scanSession.end();
  }, [hash, session.route]);

  const target = session.route ? scanTarget(session.route) : null;
  const record = useScannedRecord(session.sheetOpen ? target : null);
  // A Move belongs to the scanned record: a new scan or a closed sheet drops it.
  const [moving, setMoving] = useState<string | null>(null);
  const movingThis =
    moving !== null && moving === session.route && session.sheetOpen;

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
    const actions = scanQuickActions(session.route);
    return (
      <TaskDialog
        title={t("nativeLabelScan.labelScanned")}
        className="wb-sheet wb-record native-scan-sheet"
        onClose={() => {
          scanSession.closeSheet();
        }}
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
            onClick={() => {
              scanSession.closeSheet();
            }}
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
        ) : (
          <nav
            className="wb-record__group"
            aria-label={t("nativeLabelScan.quickActionsForThis", {
              noun: target.noun,
            })}
          >
            {actions.map((action) => (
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
            ))}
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
          </nav>
        )}
        <div className="wb-record__group">
          <button
            type="button"
            className="button--secondary"
            disabled={scanner.busy}
            onClick={() => void scanner.scan()}
          >
            <Icon name="tag" />
            {t("nativeLabelScan.scanNextLabel")}
          </button>
          <ScanFeedback outcome={scanner.outcome} />
        </div>
      </TaskDialog>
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
