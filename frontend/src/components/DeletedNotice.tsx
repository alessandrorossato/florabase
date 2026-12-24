import { useEffect } from "react";
import {
  pageOfAddress,
  showedPage,
  useDeletionMessage,
} from "./deletionMessage";

/** Always present: a live region that appears together with its text is often not read out. */
export function DeletedNotice({ address }: { address: string }) {
  const message = useDeletionMessage();
  const page = pageOfAddress(address);
  useEffect(() => {
    showedPage(page);
  }, [page]);
  return (
    <div aria-live="polite" data-testid="deleted-notice">
      {message && <p className="notice notice--success">{message}</p>}
    </div>
  );
}
