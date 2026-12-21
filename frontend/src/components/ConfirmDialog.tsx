import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
import { FormActions } from "./ReferenceUI";
import { TaskDialog } from "./TaskDialog";
import type { DeleteRefusalBlocker } from "./deleteRefusal";

const t = getT(componentsCatalog);

/**
 * Shared confirmation modal for destructive or irreversible record actions.
 * Built on TaskDialog with dismissOnBackdrop=false, Cancel (secondary) left,
 * confirm (button--danger by default) right, and an inline refusal alert slot.
 */
export function ConfirmDialog({
  title,
  heading,
  description,
  confirmLabel,
  pendingLabel,
  cancelLabel,
  tone = "danger",
  pending = false,
  confirmDisabled = false,
  error,
  blockers,
  onConfirm,
  onClose,
  returnFocusTo,
  fallbackFocusTo,
  children,
}: {
  title: string;
  heading?: string;
  description: ReactNode;
  confirmLabel: string;
  pendingLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  pending?: boolean;
  confirmDisabled?: boolean;
  error?: string | null;
  blockers?: readonly DeleteRefusalBlocker[];
  onConfirm: () => void;
  onClose: () => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
  fallbackFocusTo?: RefObject<HTMLElement | null>;
  children?: ReactNode;
}) {
  const alertRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (error) alertRef.current?.focus();
  }, [error]);

  return (
    <TaskDialog
      title={title}
      dismissOnBackdrop={false}
      returnFocusTo={returnFocusTo}
      fallbackFocusTo={fallbackFocusTo}
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <h3>{heading ?? title}</h3>
      <p>{description}</p>
      {children}
      {error &&
        (blockers && blockers.length > 0 ? (
          <div
            className="notice notice--error"
            ref={alertRef as RefObject<HTMLDivElement | null>}
            role="alert"
            tabIndex={-1}
          >
            <p>{error}</p>
            <ul className="confirm-dialog__blockers">
              {blockers.map((blocker) => (
                <li key={blocker.label}>
                  {blocker.href ? (
                    <a
                      href={blocker.href}
                      onClick={() => {
                        onClose();
                      }}
                    >
                      {blocker.label}
                    </a>
                  ) : (
                    blocker.label
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p
            className="notice notice--error"
            ref={alertRef as RefObject<HTMLParagraphElement | null>}
            role="alert"
            tabIndex={-1}
          >
            {error}
          </p>
        ))}
      <FormActions>
        <button
          type="button"
          className="button--secondary"
          disabled={pending}
          onClick={onClose}
        >
          {cancelLabel ?? t("confirmDialog.cancel")}
        </button>
        <button
          type="button"
          className={tone === "danger" ? "button--danger" : "button--primary"}
          disabled={pending || confirmDisabled}
          onClick={onConfirm}
        >
          {pending && pendingLabel ? pendingLabel : confirmLabel}
        </button>
      </FormActions>
    </TaskDialog>
  );
}
