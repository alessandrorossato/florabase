import { useEffect, useRef, useState } from "react";

import { getT } from "../../i18n";
import { componentsCatalog } from "../../i18n/catalogs/components";
import { useAnnounce } from "../announcer/context";
import { useFocusAfterRemoval } from "./focusAfterRemoval";
import "./stale-notice.css";
const t = getT(componentsCatalog);

/**
 * Said quietly above a value that a failed re-read could not renew; the value stays. Screens that
 * count their failures pass `failures`, so a retry shows as running until the next answer.
 */
export function StaleNotice({
  onRetry,
  pending = false,
  failures,
}: {
  onRetry: () => void;
  pending?: boolean;
  failures?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const announce = useAnnounce();
  const [retried, setRetried] = useState<number | null>(null);
  const retrying = pending || (failures !== undefined && retried === failures);
  useFocusAfterRemoval(ref);
  useEffect(() => {
    if (!retrying) announce(t("async.stale"));
  }, [announce, failures, retrying]);
  return (
    <div className="ui-stale-notice" ref={ref}>
      <p>{t("async.stale")}</p>
      <button
        type="button"
        className="button--secondary"
        aria-disabled={retrying || undefined}
        onClick={() => {
          if (retrying) return;
          if (failures !== undefined) setRetried(failures);
          onRetry();
        }}
      >
        {retrying ? t("async.retrying") : t("workspaceUI.retry")}
      </button>
    </div>
  );
}
