import { useEffect, useLayoutEffect, useState } from "react";

import { getT } from "../i18n";
import { shellCatalog } from "../i18n/catalogs/shell";
import "./server-error.css";
import { subscribeServerError } from "./serverErrorNotice";

const t = getT(shellCatalog);

export function ErrorReference({ requestId }: { requestId: string }) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copied = copiedId === requestId;

  useEffect(() => {
    if (!copied) return;
    const timerId = window.setTimeout(() => {
      setCopiedId(null);
    }, 2500);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [copied]);

  const handleCopy = () => {
    const clipboard = navigator.clipboard as Clipboard | undefined;
    if (!clipboard) return;
    void clipboard.writeText(requestId).then(
      () => {
        setCopiedId(requestId);
      },
      () => {
        setCopiedId(null);
      },
    );
  };

  return (
    <span className="error-reference">
      <span>
        {t.rich("errors.reference", {
          requestId,
          code: (chunks) => (
            <code className="error-reference__id">{chunks}</code>
          ),
        })}
      </span>
      <button type="button" className="button--secondary" onClick={handleCopy}>
        {copied ? t("errors.copied") : t("errors.copyReference")}
      </button>
    </span>
  );
}

export function ServerErrorNotice() {
  const [requestId, setRequestId] = useState<string | null>(null);

  useLayoutEffect(() => {
    return subscribeServerError((id) => {
      setRequestId(id);
    });
  }, []);

  if (!requestId) return null;

  return (
    <div className="notice notice--error server-error-notice" role="alert">
      <div className="server-error-notice__body">
        <p>{t("errors.serverError")}</p>
        <ErrorReference requestId={requestId} />
      </div>
      <button
        type="button"
        className="button--quiet server-error-notice__dismiss"
        onClick={() => {
          setRequestId(null);
        }}
      >
        {t("errors.dismiss")}
      </button>
    </div>
  );
}
