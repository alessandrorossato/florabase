import { useCallback, useEffect, useRef, useState } from "react";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
import { ConfirmDialog } from "./ConfirmDialog";

const t = getT(componentsCatalog);

export interface UnsavedChangesOptions {
  title?: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

interface PendingDiscard {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel?: () => void;
}

/**
 * Shared unsaved-changes confirmation guard built on ConfirmDialog.
 * Replaces native browser confirm dialogs across edit dialogs, create forms, and navigation guards.
 */
export function useUnsavedChangesGuard(defaultOptions?: UnsavedChangesOptions) {
  const [pending, setPending] = useState<PendingDiscard | null>(null);
  const defaultsRef = useRef<UnsavedChangesOptions | undefined>(defaultOptions);
  const openRef = useRef(false);

  useEffect(() => {
    defaultsRef.current = defaultOptions;
  });

  useEffect(() => {
    openRef.current = pending !== null;
  }, [pending]);

  const confirm = useCallback(
    (
      dirty: boolean,
      onProceed: () => void,
      overrides?: UnsavedChangesOptions & { onCancel?: () => void },
    ) => {
      if (!dirty) {
        onProceed();
        return;
      }
      if (openRef.current) return;
      const defaults = defaultsRef.current;
      openRef.current = true;
      setPending({
        title: overrides?.title ?? defaults?.title ?? t("unsavedChanges.title"),
        description:
          overrides?.description ??
          defaults?.description ??
          t("unsavedChanges.description"),
        confirmLabel:
          overrides?.confirmLabel ??
          defaults?.confirmLabel ??
          t("unsavedChanges.discardChanges"),
        cancelLabel:
          overrides?.cancelLabel ??
          defaults?.cancelLabel ??
          t("unsavedChanges.continueEditing"),
        onConfirm: onProceed,
        onCancel: overrides?.onCancel,
      });
    },
    [],
  );

  const dismiss = useCallback(() => {
    openRef.current = false;
    setPending((current) => {
      current?.onCancel?.();
      return null;
    });
  }, []);

  const dialog = pending ? (
    <ConfirmDialog
      title={pending.title}
      description={pending.description}
      confirmLabel={pending.confirmLabel}
      cancelLabel={pending.cancelLabel}
      tone="danger"
      onConfirm={() => {
        const proceed = pending.onConfirm;
        openRef.current = false;
        setPending(null);
        proceed();
      }}
      onClose={dismiss}
    />
  ) : null;

  return {
    confirm,
    dismiss,
    isOpen: pending !== null,
    dialog,
  };
}
