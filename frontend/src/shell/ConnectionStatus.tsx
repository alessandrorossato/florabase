import { useEffect, useId, useRef, useState, type MouseEvent } from "react";

import { useAnnounce } from "../components/announcer/context";
import { useFocusAfterRemoval } from "../components/async/focusAfterRemoval";
import { Icon } from "../components/Icon";
import { useDismissable } from "../components/useDismissable";
import { useOptionalFieldOutbox } from "../field-capture/outbox/context";
import { getT } from "../i18n";
import { fieldCaptureCatalog } from "../i18n/catalogs/fieldCapture";
import { shellCatalog } from "../i18n/catalogs/shell";

const t = getT(shellCatalog);
const tFieldCapture = getT(fieldCaptureCatalog);

export interface Connection {
  /** "limited": opened without the server, only field capture works. "server": no answer now. */
  problem: "limited" | "server" | null;
  checking: boolean;
  onRetry: () => void;
}

const outboxHref = "#/field-capture/outbox";

/**
 * ASYNC-STATE-001: the one place that says how the app is connected: offline, captures waiting to
 * be sent, or sending them. It draws nothing while all is well.
 */
export function ConnectionStatus({
  connection,
  follow,
}: {
  connection: Connection;
  follow: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
}) {
  const outbox = useOptionalFieldOutbox();
  const waiting = outbox?.waitingCount ?? 0;
  const sending = outbox?.flushing ?? false;
  const offline = connection.problem !== null;
  const announce = useAnnounce();
  const wasOffline = useRef(false);
  const explanation =
    connection.problem === "limited"
      ? tFieldCapture("fieldCaptureOutbox.offlineBanner")
      : t("app.florabaseCannotCurrentlyReachIts");
  useEffect(() => {
    if (offline === wasOffline.current) return;
    wasOffline.current = offline;
    announce(offline ? explanation : t("connectionStatus.connectedAgain"));
  }, [announce, explanation, offline]);

  if (!offline && !sending && waiting === 0) return null;
  return (
    <ConnectionButton
      mode={offline ? "offline" : sending ? "sending" : "waiting"}
      waiting={waiting}
      explanation={
        offline
          ? explanation
          : outbox?.pausedForAuth
            ? tFieldCapture("fieldCaptureOutbox.authPaused")
            : null
      }
      connection={connection}
      follow={follow}
    />
  );
}

function ConnectionButton({
  mode,
  waiting,
  explanation,
  connection,
  follow,
}: {
  mode: "offline" | "sending" | "waiting";
  waiting: number;
  explanation: string | null;
  connection: Connection;
  follow: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useDismissable({
    open,
    containerRef: root,
    triggerRef: trigger,
    onClose: () => {
      setOpen(false);
    },
    dismissOnOutsideFocus: true,
  });
  useFocusAfterRemoval(root);

  const label =
    mode === "offline"
      ? t("connectionStatus.offline")
      : mode === "sending"
        ? t("connectionStatus.sending")
        : t("connectionStatus.waiting", { count: waiting });
  return (
    <div className="wb-connection" ref={root} data-connection={mode}>
      <button
        ref={trigger}
        type="button"
        className="wb-connection__button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <Icon
          name={
            mode === "offline"
              ? "offline"
              : mode === "sending"
                ? "refresh"
                : "clock"
          }
          shell
        />
        <span>{label}</span>
      </button>
      {open && (
        <div
          id={panelId}
          className="wb-connection__panel"
          role="group"
          aria-label={t("connectionStatus.connection")}
        >
          {explanation && <p>{explanation}</p>}
          {waiting > 0 && (
            <p>
              <a
                href={outboxHref}
                onClick={(event) => {
                  setOpen(false);
                  follow(event, outboxHref);
                }}
              >
                {tFieldCapture("fieldCaptureOutbox.waitingCount", {
                  count: waiting,
                })}
              </a>
            </p>
          )}
          {mode === "sending" && waiting === 0 && (
            <p>{tFieldCapture("fieldCaptureOutbox.sendingNow")}</p>
          )}
          {mode === "offline" && (
            <button
              type="button"
              className="button--secondary"
              aria-disabled={connection.checking || undefined}
              onClick={() => {
                if (!connection.checking) connection.onRetry();
              }}
            >
              {connection.checking
                ? t("connectionStatus.checking")
                : tFieldCapture("fieldCaptureOutbox.retryConnection")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
