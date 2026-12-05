import { ActionButton } from "./Action";
import { TaskDialog } from "./TaskDialog";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
const t = getT(componentsCatalog);

export function FieldHelp({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  return (
    <small className="field-help" id={id}>
      {children}
    </small>
  );
}

export function InfoDisclosure({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const triggerId = useId();
  const trigger = useRef<HTMLButtonElement>(null);

  function close() {
    setOpen(false);
    window.setTimeout(() => trigger.current?.focus(), 0);
  }

  return (
    <div
      className="info-disclosure"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          close();
        }
      }}
    >
      <button
        aria-controls={panelId}
        aria-expanded={open}
        className="info-disclosure__trigger"
        id={triggerId}
        ref={trigger}
        type="button"
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        {label}
      </button>
      <div
        aria-labelledby={triggerId}
        className="info-disclosure__panel"
        hidden={!open}
        id={panelId}
        role="region"
      >
        {children}
      </div>
    </div>
  );
}

export function ContextHelpDialog({
  buttonLabel,
  title,
  children,
}: {
  buttonLabel: string;
  title: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) closeButton.current?.focus();
  }, [open]);

  function close() {
    setOpen(false);
  }

  return (
    <>
      <button
        className="button--secondary context-help-trigger"
        ref={trigger}
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        {buttonLabel}
      </button>
      {open && (
        <TaskDialog
          title={title}
          className="context-dialog context-help-dialog"
          dismissOnBackdrop
          returnFocusTo={trigger}
          onClose={close}
        >
          <h3 id={titleId}>{title}</h3>
          <div className="context-help-dialog__content">{children}</div>
          <ActionButton
            ref={closeButton}
            icon="close"
            className="button--secondary"
            type="button"
            onClick={close}
          >
            {t("contextualHelp.close")}
          </ActionButton>
        </TaskDialog>
      )}
    </>
  );
}
