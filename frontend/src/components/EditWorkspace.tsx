import type { ReactNode, RefObject } from "react";
import { TaskDialog } from "./TaskDialog";
import "./edit-workspace.css";

/** Modal edit dialog rendered over a record detail page; the caller owns routes, dirty state and entity data. */
export function EditWorkspace({
  title,
  onClose,
  children,
  returnFocusTo,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  return (
    <TaskDialog
      title={title}
      className="edit-workspace-modal"
      onClose={onClose}
      dismissOnBackdrop
      returnFocusTo={returnFocusTo}
    >
      {children}
    </TaskDialog>
  );
}
