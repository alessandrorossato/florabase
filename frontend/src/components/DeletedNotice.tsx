import { useDeletedNotice } from "./deletionMessage";

/** Always present: a live region that appears together with its text is often not read out. */
export function DeletedNotice() {
  const message = useDeletedNotice();
  return (
    <div aria-live="polite" data-testid="deleted-notice">
      {message && <p className="notice notice--success">{message}</p>}
    </div>
  );
}
