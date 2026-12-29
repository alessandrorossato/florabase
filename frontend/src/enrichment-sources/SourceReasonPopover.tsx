import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import {
  isExpectedAuthCancellation,
  type ProtectedRequestCapability,
} from "../auth/api";
import { controlOverlayHost } from "../components/controlLayers";
import { Icon } from "../components/Icon";
import { useDismissable } from "../components/useDismissable";
import { getT } from "../i18n";
import { enrichmentSourcesCatalog } from "../i18n/catalogs/enrichmentSources";
import {
  retryIdentitySource,
  type EnrichmentSourceCell,
  type SourceSetting,
} from "./api";
import { cellChipMeta, sourceName } from "./labels";
import { reasonAction, reasonExplanation } from "./reasons";
import "./enrichment-sources.css";

const t = getT(enrichmentSourcesCatalog);

/** Keyboard- and touch-accessible interactive popover for Enrichment page cells that need an explanation. */
export function SourceReasonPopover({
  identityId,
  sourceKey,
  cell,
  availability,
  checkedText,
  readOnly,
  csrfToken,
  capability,
  onRetried,
}: {
  identityId: string;
  sourceKey: string;
  cell: EnrichmentSourceCell;
  availability?: SourceSetting["availability"];
  checkedText: string;
  readOnly: boolean;
  csrfToken: string;
  capability: ProtectedRequestCapability;
  onRetried: () => void;
}) {
  const popoverId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setPosition(null);
    setRetryError(null);
  }, []);

  useDismissable({
    open,
    containerRef: surfaceRef,
    triggerRef,
    onClose: close,
    priority: 2,
  });

  const hasPosition = position !== null;

  useEffect(() => {
    if (!open || !hasPosition) return;
    surfaceRef.current?.focus();
  }, [open, hasPosition]);

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const surface = surfaceRef.current;
    if (!open || !trigger || !surface) return;
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const width = surface.offsetWidth || 280;
      const height = surface.offsetHeight || 120;
      const gutter = 8;
      const viewportWidth =
        document.documentElement.clientWidth || window.innerWidth;
      const viewportHeight =
        document.documentElement.clientHeight || window.innerHeight;
      const left = Math.min(
        Math.max(gutter, rect.left),
        Math.max(gutter, viewportWidth - width - gutter),
      );
      const fitsBelow =
        rect.bottom + gutter + height <= viewportHeight - gutter;
      const top = fitsBelow
        ? rect.bottom + gutter
        : Math.max(gutter, rect.top - height - gutter);
      setPosition({ left, top });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  const meta = cellChipMeta(cell);
  const explanation = reasonExplanation(
    cell.reason_code,
    cell.reason,
    sourceKey,
    { status: cell.status },
  );
  const action = reasonAction({
    sourceKey,
    status: cell.status,
    reasonCode: cell.reason_code,
    availability,
  });

  async function handleRetry(targetKey: string) {
    setRetrying(true);
    setRetryError(null);
    try {
      await retryIdentitySource(identityId, targetKey, csrfToken, capability);
      close();
      onRetried();
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught)) {
        setRetryError(t("popover.retryError"));
      }
    } finally {
      setRetrying(false);
    }
  }

  function renderAction() {
    if (!action) return null;
    if (action.kind === "retry") {
      if (readOnly) return null;
      const targetKey = action.retrySourceKey ?? sourceKey;
      return (
        <button
          type="button"
          className="button--primary enrichment-popover__action"
          disabled={retrying}
          onClick={() => {
            void handleRetry(targetKey);
          }}
        >
          {retrying ? t("action.retrying") : action.label}
        </button>
      );
    }
    if (action.kind === "open_data_sources") {
      return (
        <a
          className="enrichment-popover__link"
          href="#/data-sources"
          onClick={close}
        >
          {action.label}
        </a>
      );
    }
    if (action.kind === "open_wfo_review") {
      return (
        <a
          className="enrichment-popover__link"
          href={`#/taxonomy?panel=unresolved&identity=${encodeURIComponent(identityId)}`}
          onClick={close}
        >
          {action.label}
        </a>
      );
    }
    if (action.kind === "open_gbif_review") {
      return (
        <a
          className="enrichment-popover__link"
          href={`#/identities/${encodeURIComponent(identityId)}?tab=source`}
          onClick={close}
        >
          {action.label}
        </a>
      );
    }
    if (action.kind === "edit_name") {
      return (
        <a
          className="enrichment-popover__link"
          href={`#/identities/${encodeURIComponent(identityId)}?tab=reference`}
          onClick={close}
        >
          {action.label}
        </a>
      );
    }
    if (
      action.kind === "open_native_range" ||
      action.kind === "open_wcvp_review"
    ) {
      const part =
        action.kind === "open_wcvp_review"
          ? "native-range&review=wcvp"
          : "native-range";
      return (
        <a
          className="enrichment-popover__link"
          href={`#/identities/${encodeURIComponent(identityId)}?tab=${readOnly ? "native-range" : `edit&part=${part}`}`}
          onClick={close}
        >
          {action.label}
        </a>
      );
    }
    return (
      <a
        className="enrichment-popover__link"
        href={`#/identities/${encodeURIComponent(identityId)}?tab=reference`}
        onClick={close}
      >
        {action.label}
      </a>
    );
  }

  const labelSummary = explanation.headline
    ? `${sourceName(sourceKey)}: ${meta.label}. ${explanation.headline}`
    : `${sourceName(sourceKey)}: ${meta.label}. ${checkedText}`;

  const popoverNode =
    open && host
      ? createPortal(
          <div
            ref={surfaceRef}
            id={popoverId}
            role="dialog"
            tabIndex={-1}
            aria-label={`${sourceName(sourceKey)}: ${meta.label}`}
            className="enrichment-popover"
            style={
              position
                ? {
                    left: `${String(position.left)}px`,
                    top: `${String(position.top)}px`,
                  }
                : { visibility: "hidden" }
            }
          >
            <div className="enrichment-popover__header">
              <strong>
                {sourceName(sourceKey)} · {meta.label}
              </strong>
              <button
                type="button"
                className="enrichment-popover__close"
                aria-label={t("popover.close")}
                onClick={close}
              >
                <Icon name="close" />
              </button>
            </div>
            {explanation.headline && (
              <p className="enrichment-popover__headline">
                {explanation.headline}
              </p>
            )}
            {explanation.detail && (
              <p className="field-help enrichment-popover__detail">
                {explanation.detail}
              </p>
            )}
            <p className="field-help enrichment-popover__checked">
              {checkedText}
            </p>
            {retryError && (
              <p role="alert" className="enrichment-popover__error">
                {retryError}
              </p>
            )}
            {renderAction()}
          </div>,
          host,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`enrichment-chip enrichment-chip--button enrichment-chip--${meta.tone}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? popoverId : undefined}
        aria-label={labelSummary}
        onClick={() => {
          if (open) {
            close();
          } else {
            if (triggerRef.current) {
              setHost(controlOverlayHost(triggerRef.current));
            }
            setOpen(true);
          }
        }}
      >
        <Icon name={meta.icon} />
        <span>{meta.label}</span>
      </button>
      {popoverNode}
    </>
  );
}
