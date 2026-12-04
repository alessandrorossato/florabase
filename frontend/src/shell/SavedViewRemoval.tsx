import {
  useEffect,
  useState,
  type RefObject,
  type SyntheticEvent,
} from "react";

import { activeCsrfToken } from "../auth/api";
import { useOptionalAuth } from "../auth/context";
import { ActionButton } from "../components/Action";
import { TaskDialog } from "../components/TaskDialog";
import { deleteSavedView } from "../saved-views/api";
import { savedViewsChanged } from "../saved-views/events";
import type { SavedViewLink } from "./useSavedViewLinks";
import { getT } from "../i18n";
import { shellCatalog } from "../i18n/catalogs/shell";
const t = getT(shellCatalog);

/** Confirms removing a Saved View from the Workbench menu; records are never touched. */
export function SavedViewRemoval({
  view,
  returnFocusTo,
  onClose,
  onRemoved,
}: {
  view: SavedViewLink;
  returnFocusTo: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Called after a successful delete, before closing, so the caller can move focus. */
  onRemoved?: () => void;
}) {
  const auth = useOptionalAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [removed, setRemoved] = useState(false);
  // Close one render after onRemoved, so the dialog has picked up the new return-focus target.
  useEffect(() => {
    if (removed) onClose();
  }, [removed, onClose]);
  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    const capability = auth?.capability;
    const token = auth ? activeCsrfToken(auth.state) : "";
    if (pending) return;
    if (!capability || !token) {
      setError(t("savedViewRemoval.yourSessionExpiredSignIn"));
      return;
    }
    setPending(true);
    setError("");
    try {
      await deleteSavedView(view.id, token, capability);
      onRemoved?.();
      window.dispatchEvent(new Event(savedViewsChanged));
      setRemoved(true);
    } catch {
      setError(t("savedViewRemoval.couldNotRemoveTheSaved"));
      setPending(false);
    }
  };
  return (
    <TaskDialog
      title={t("savedViewRemoval.removeSavedView")}
      returnFocusTo={returnFocusTo}
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <h3>{t("savedViewRemoval.removeSavedView")}</h3>
        <p>
          {t("savedViewRemoval.removeFromCollectionAndReference", {
            name: view.name,
            surface: view.surface,
          })}
        </p>
        {error && (
          <p role="alert" className="notice notice--error">
            {error}
          </p>
        )}
        <div className="actions">
          <ActionButton type="submit" variant="danger" disabled={pending}>
            {pending
              ? t("savedViewRemoval.removing")
              : t("savedViewRemoval.removeSavedView")}
          </ActionButton>
          <button
            type="button"
            className="button--secondary"
            disabled={pending}
            onClick={onClose}
          >
            {t("savedViewRemoval.cancel")}
          </button>
        </div>
      </form>
    </TaskDialog>
  );
}
