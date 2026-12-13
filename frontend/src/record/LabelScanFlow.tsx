import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";

import { Icon } from "../components/Icon";
import { isNativeShell } from "../mobile/runtime";
import { labelRoute } from "../shell/labelRoute";
import { getT } from "../i18n";
import { recordCatalog } from "../i18n/catalogs/record";

const t = getT(recordCatalog);

// MOBILE-005: the Android app scans with its own camera plugin. Loaded only on native, so the
// web/PWA bundle never fetches it.
const NativeScanButton = lazy(() =>
  import("../mobile/NativeLabelScan").then((module) => ({
    default: module.NativeScanButton,
  })),
);

interface Detector {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
}
type DetectorConstructor = new (options: { formats: string[] }) => Detector;

function detectorClass(): DetectorConstructor | null {
  const candidate = (window as { BarcodeDetector?: DetectorConstructor })
    .BarcodeDetector;
  const media = (navigator as { mediaDevices?: MediaDevices }).mediaDevices;
  return candidate && typeof media?.getUserMedia === "function"
    ? candidate
    : null;
}

/** Browser BarcodeDetector QR scan; offered only when supported (no upload, stays on device). */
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
    <div className="record-scan__camera">
      <video
        ref={video}
        className="record-scan__video"
        hidden={state !== "scanning" && state !== "unrecognised"}
        muted
        playsInline
        aria-label={t("scan.cameraPreview")}
      />
      {(state === "idle" || state === "denied") && (
        <button
          type="button"
          className="button--secondary"
          onClick={() => void start()}
        >
          <Icon name="tag" />
          {t("scan.scanWithCamera")}
        </button>
      )}
      <p className="field-help" role="status">
        {state === "starting"
          ? t("scan.starting")
          : state === "scanning"
            ? t("scan.pointing")
            : state === "unrecognised"
              ? t("scan.unrecognised")
              : state === "denied"
                ? t("scan.denied")
                : ""}
      </p>
    </div>
  );
}

export function LabelScanFlow({
  onOpenRoute,
}: {
  onOpenRoute: (route: string) => void;
}) {
  const [label, setLabel] = useState("");
  const [labelError, setLabelError] = useState(false);
  const labelId = useId();

  function submitLabel(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    const route = labelRoute(label);
    if (route) onOpenRoute(route);
    else setLabelError(true);
  }

  return (
    <section className="card record-flow-card" aria-labelledby={`${labelId}-h`}>
      <h2 id={`${labelId}-h`}>{t("scan.title")}</h2>
      <form className="record-scan__form" onSubmit={submitLabel} noValidate>
        <label className="field">
          {t("scan.labelLink")}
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
        <button type="submit" className="button--primary">
          {t("scan.open")}
        </button>
      </form>
      {labelError && (
        <p id={`${labelId}-error`} className="field-error" role="alert">
          {t("scan.notFlorabase")}
        </p>
      )}
      {isNativeShell() ? (
        <Suspense fallback={null}>
          <NativeScanButton onRoute={onOpenRoute} />
        </Suspense>
      ) : (
        <CameraScan onRoute={onOpenRoute} />
      )}
    </section>
  );
}
