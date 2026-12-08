import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
  type SyntheticEvent,
} from "react";

import { Icon } from "../components/Icon";
import { TaskDialog } from "../components/TaskDialog";
import { entryHref } from "../events/entryRequest";
import { isExpectedAuthCancellation, requestJson } from "../auth/api";
import { useAuth } from "../auth/context";
import { searchKindLabels, type SearchResponse } from "../collection/searchApi";
import { useServerCapability } from "../mobile/capabilities";
import { isNativeShell } from "../mobile/runtime";
import { useOutboxWaitingCount } from "../field-capture/outbox/context";
import { labelRoute } from "./labelRoute";
import { recordContext } from "./recordContext";
import { getT } from "../i18n";
import { shellCatalog } from "../i18n/catalogs/shell";
const t = getT(shellCatalog);

// MOBILE-005: the Android app scans with its own camera plugin. Loaded only on native, so the
// web/PWA bundle never fetches it.
const NativeScanButton = lazy(() =>
  import("../mobile/NativeLabelScan").then((module) => ({
    default: module.NativeScanButton,
  })),
);

// Recording workflows that already have their own routes (as in the Journal's Record menu).
const workflows = [
  {
    label: t("recordSheet.fieldCapture"),
    href: "#/field-capture",
    icon: "camera",
  },
  { label: t("recordSheet.quickAddPlant"), href: "#/quick-add", icon: "add" },
  {
    label: t("recordSheet.recordHarvest"),
    href: "#/harvests?action=create",
    icon: "harvest",
  },
  {
    label: t("recordSheet.recordSowing"),
    href: "#/sowings?action=create",
    icon: "sprout",
  },
  {
    label: t("recordSheet.completeScheduledWork"),
    href: "#/schedule",
    icon: "calendar",
  },
] as const;

type Hit = SearchResponse["groups"][number]["items"][number];
const recordKinds = ["plant", "plant_group", "sowing"] as const;

/** A Sowing opens its germination form; a Plant or Plant group its Journal entry form. */
function hitHref(hit: Hit) {
  return hit.kind === "sowing"
    ? entryHref(`#/sowings/${hit.id}?tab=germination`)
    : entryHref(
        `#/${hit.kind === "plant" ? "plants" : "plant-groups"}/${hit.id}?tab=events`,
      );
}

/** The existing global search, limited to the record kinds that have entry forms. */
function useRecordSearch(query: string) {
  const auth = useAuth();
  const { capability } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const trimmed = query.trim();
  const [answer, setAnswer] = useState<{
    query: string;
    hits: Hit[] | null;
  } | null>(null);
  useEffect(() => {
    if (!authorized || trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: trimmed, limit: "8" });
      for (const kind of recordKinds) params.append("kind", kind);
      requestJson<SearchResponse>(`/api/v1/search?${params.toString()}`, {
        capability,
        signal: controller.signal,
      })
        .then((response) => {
          setAnswer({
            query: trimmed,
            hits: response.groups
              .flatMap((group) => group.items)
              .filter((hit) =>
                (recordKinds as readonly string[]).includes(hit.kind),
              ),
          });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || isExpectedAuthCancellation(error))
            return;
          setAnswer({ query: trimmed, hits: null });
        });
    }, 200);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [authorized, capability, trimmed]);
  const current = answer?.query === trimmed ? answer : null;
  if (trimmed.length < 2)
    return { hits: [], message: t("recordSheet.typeAtLeastTwoCharacters") };
  if (!current) return { hits: [], message: t("recordSheet.searching") };
  if (!current.hits)
    return {
      hits: [],
      message: t("recordSheet.searchIsUnavailableOpenThe"),
    };
  return {
    hits: current.hits,
    message: current.hits.length
      ? t("recordSheet.countMatchingRecordsCount", {
          count: current.hits.length,
        })
      : t("recordSheet.noPlantPlantGroupOr", { trimmed }),
  };
}

interface Detector {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
}
type DetectorConstructor = new (options: { formats: string[] }) => Detector;
function detectorClass(): DetectorConstructor | null {
  const candidate = (window as { BarcodeDetector?: DetectorConstructor })
    .BarcodeDetector;
  // Undefined outside secure contexts (for example a plain-HTTP LAN address).
  const media = (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
  return candidate && typeof media?.getUserMedia === "function"
    ? candidate
    : null;
}

/**
 * Reads a label QR code with the browser's own BarcodeDetector and camera. Offered only where
 * both exist (no library, no upload, nothing leaves the device); elsewhere the phone camera
 * opens label links directly, and a USB scanner types into the label field.
 */
function CameraScan({ onRoute }: { onRoute: (route: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<
    "idle" | "starting" | "scanning" | "denied" | "unrecognised"
  >("idle");
  const stream = useRef<MediaStream | null>(null);
  useEffect(
    () => () => {
      stream.current?.getTracks().forEach((track) => {
        track.stop();
      });
    },
    [],
  );
  const Detector = detectorClass();
  if (!Detector) return null;
  async function start() {
    if (!Detector) return;
    setState("starting");
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
    } catch {
      setState("denied");
      return;
    }
    const element = video.current;
    if (!element) return;
    element.srcObject = stream.current;
    await element.play().catch(() => undefined);
    setState("scanning");
    const detector = new Detector({ formats: ["qr_code"] });
    const tick = async () => {
      if (!stream.current?.active) return;
      const codes = await detector.detect(element).catch(() => []);
      for (const code of codes) {
        const route = labelRoute(code.rawValue);
        if (route) {
          stream.current.getTracks().forEach((track) => {
            track.stop();
          });
          onRoute(route);
          return;
        }
        setState("unrecognised");
      }
      window.setTimeout(() => void tick(), 250);
    };
    void tick();
  }
  return (
    <div className="wb-scan">
      <video
        ref={video}
        className="wb-scan__video"
        hidden={state !== "scanning" && state !== "unrecognised"}
        muted
        playsInline
        aria-label={t("recordSheet.cameraPreview")}
      />
      {state === "idle" || state === "denied" ? (
        <button
          type="button"
          className="button--secondary"
          onClick={() => void start()}
        >
          <Icon name="tag" />
          {t("recordSheet.scanWithCamera")}
        </button>
      ) : null}
      <p className="field-help" role="status">
        {state === "starting"
          ? t("recordSheet.startingTheCamera")
          : state === "scanning"
            ? t("recordSheet.pointTheCameraAtA")
            : state === "unrecognised"
              ? t("recordSheet.thatCodeIsNotA")
              : state === "denied"
                ? t("recordSheet.theCameraIsUnavailableOr")
                : ""}
      </p>
    </div>
  );
}

export function RecordSheet({
  hash,
  follow,
  onNavigate,
  onClose,
  returnFocusTo,
}: {
  hash: string;
  follow: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
  onNavigate: (href: string) => void;
  onClose: () => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const context = recordContext(hash);
  const hasFieldCapture = useServerCapability("field-capture");
  const waitingCount = useOutboxWaitingCount();
  const visibleWorkflows = hasFieldCapture
    ? workflows
    : workflows.filter((workflow) => workflow.href !== "#/field-capture");
  const [query, setQuery] = useState("");
  const search = useRecordSearch(query);
  const [label, setLabel] = useState("");
  const [labelError, setLabelError] = useState(false);
  const labelId = useId();
  function openLabel(route: string) {
    onClose();
    onNavigate(route);
  }
  function submitLabel(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    const route = labelRoute(label);
    if (route) openLabel(route);
    else setLabelError(true);
  }
  return (
    <TaskDialog
      title={t("recordSheet.record")}
      className="wb-sheet wb-record"
      onClose={onClose}
      dismissOnBackdrop
      dismissOnRouteChange
      returnFocusTo={returnFocusTo}
    >
      <div className="wb-sheet__header">
        <h2>{t("recordSheet.record")}</h2>
        <button type="button" className="button--secondary" onClick={onClose}>
          {t("recordSheet.close")}
        </button>
      </div>

      {context && (
        <nav
          className="wb-record__group"
          aria-label={t("recordSheet.this", { noun: context.noun })}
        >
          <p className="wb-record__title" aria-hidden="true">
            {t("recordSheet.this", { noun: context.noun })}
          </p>
          {context.actions.map((action) => (
            <a
              key={action.href}
              href={action.href}
              className="wb-record__action"
              onClick={(event) => {
                follow(event, action.href);
                onClose();
              }}
            >
              <Icon name={action.icon} />
              {action.label}
            </a>
          ))}
        </nav>
      )}

      <section className="wb-record__group" aria-labelledby={`${labelId}-pick`}>
        <h3 id={`${labelId}-pick`} className="wb-record__title">
          {t("recordSheet.anotherRecord")}
        </h3>
        <label className="field">
          {t("recordSheet.findAPlantPlantGroup")}
          <input
            type="search"
            value={query}
            autoComplete="off"
            aria-describedby={`${labelId}-pick-status`}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
        </label>
        <p id={`${labelId}-pick-status`} className="field-help" role="status">
          {search.message}
        </p>
        {search.hits.length > 0 && (
          <ul
            className="wb-record__results"
            aria-label={t("recordSheet.matchingRecords")}
          >
            {search.hits.map((hit) => {
              const href = hitHref(hit);
              return (
                <li key={`${hit.kind}:${hit.id}`}>
                  <a
                    href={href}
                    className="wb-record__action"
                    onClick={(event) => {
                      follow(event, href);
                      onClose();
                    }}
                  >
                    <span>
                      {hit.title}
                      <span className="wb-record__hint">
                        {searchKindLabels[hit.kind]} ·{" "}
                        {hit.kind === "sowing"
                          ? t("recordSheet.germinationObservation")
                          : t("recordSheet.journalEntry")}
                      </span>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="wb-record__group" aria-labelledby={`${labelId}-qr`}>
        <h3 id={`${labelId}-qr`} className="wb-record__title">
          {t("recordSheet.openALabel")}
        </h3>
        <form className="wb-record__label" onSubmit={submitLabel} noValidate>
          <label className="field">
            {t("recordSheet.labelLink")}
            <input
              value={label}
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={labelError || undefined}
              aria-describedby={labelError ? `${labelId}-error` : undefined}
              onChange={(event) => {
                setLabel(event.target.value);
                setLabelError(false);
              }}
            />
          </label>
          <button type="submit" className="button--secondary">
            {t("recordSheet.open")}
          </button>
        </form>
        {labelError && (
          <p id={`${labelId}-error`} className="field-error" role="alert">
            {t("recordSheet.notAFlorabaseLabelLink")}
          </p>
        )}
        {isNativeShell() ? (
          <Suspense fallback={null}>
            <NativeScanButton onRoute={openLabel} />
          </Suspense>
        ) : (
          <CameraScan onRoute={openLabel} />
        )}
      </section>

      <nav
        className="wb-record__group"
        aria-label={t("recordSheet.otherRecording")}
      >
        <p className="wb-record__title" aria-hidden="true">
          {t("recordSheet.otherRecording")}
        </p>
        {visibleWorkflows.map((workflow) => (
          <a
            key={workflow.href}
            href={workflow.href}
            className="wb-record__action"
            onClick={(event) => {
              follow(event, workflow.href);
              onClose();
            }}
          >
            <Icon name={workflow.icon} />
            {workflow.label}
            {workflow.href === "#/field-capture" && waitingCount > 0 && (
              <span className="wb-outbox-badge">{waitingCount}</span>
            )}
          </a>
        ))}
      </nav>
    </TaskDialog>
  );
}
