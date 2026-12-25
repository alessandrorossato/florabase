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
  const pendingRef = useRef<PendingDiscard | null>(null);

  useEffect(() => {
    defaultsRef.current = defaultOptions;
  });

  useEffect(() => {
    openRef.current = pending !== null;
    pendingRef.current = pending;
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
      // One question at a time: a second request while the dialog is open is dropped.
      if (openRef.current) return;
      const defaults = defaultsRef.current;
      openRef.current = true;
      const next: PendingDiscard = {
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
      };
      pendingRef.current = next;
      setPending(next);
    },
    [],
  );

  const dismiss = useCallback(() => {
    const current = pendingRef.current;
    openRef.current = false;
    pendingRef.current = null;
    setPending(null);
    current?.onCancel?.();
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
        pendingRef.current = null;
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

/**
 * One way out of a form dialog, shared by Cancel, Escape and a click outside: an unchanged form
 * closes, a changed one asks first, and nothing closes while a save is running. Render
 * `discardDialog` next to the form dialog, not inside its form. Pass `open` when the form can go
 * away on its own, such as with browser Back: its question goes with it.
 */
export function useFormDismissal({
  isDirty,
  busy,
  open = true,
  onClose,
}: {
  isDirty: () => boolean;
  busy: boolean;
  open?: boolean;
  onClose: () => void;
}) {
  const guard = useUnsavedChangesGuard();
  const { dismiss: dropQuestion } = guard;
  useEffect(() => {
    if (!open) dropQuestion();
  }, [open, dropQuestion]);
  return {
    dismiss: () => {
      if (!busy) guard.confirm(isDirty(), onClose);
    },
    discardDialog: open ? guard.dialog : null,
  };
}
