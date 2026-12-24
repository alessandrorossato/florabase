import { useCanWrite } from "../auth/useCanWrite";
import {
  type ReactNode,
  type MouseEventHandler,
  type RefObject,
  type ComponentPropsWithRef,
  useEffect,
  useRef,
  useCallback,
} from "react";
import { OverflowMenu } from "./ReferenceUI";
import { Tooltip } from "./Tooltip";
import { ActionButton } from "./Action";
import { isPlainLinkClick } from "./recordNavigation";
import { TaskDialog } from "./TaskDialog";
import type { DirectoryView } from "./directoryPresentation";
import "../styles/directory.css";
import "../styles/directory-workspace.css";
import "../styles/directory-system.css";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
const t = getT(componentsCatalog);

/** Named layout slots only. The caller owns loading, URLs, filtering and mutations. */
export function DirectoryPage({
  titleId,
  header,
  toolbar,
  selection,
  content,
  pagination,
  feedback,
  inspector,
  className = "",
}: {
  titleId: string;
  header: ReactNode;
  toolbar?: ReactNode;
  selection?: ReactNode;
  content: ReactNode;
  pagination?: ReactNode;
  feedback?: ReactNode;
  inspector?: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-labelledby={titleId}
      className={`workspace ui-page ui-directory-page ${className}`.trim()}
    >
      {header}
      {toolbar}
      {selection}
      {feedback}
      <div
        className={`ui-directory-frame${inspector ? " ui-directory-frame--selected" : ""}`}
      >
        <div className="ui-directory-main">
          {content}
          {pagination}
        </div>
        {inspector}
      </div>
    </section>
  );
}

export function DirectoryViewSwitcher({
  value,
  onChange,
}: {
  value: DirectoryView;
  onChange: (value: DirectoryView) => void;
}) {
  return (
    <div
      className="ui-view-switcher segmented-control"
      role="group"
      aria-label={t("directoryPage.viewMode")}
    >
      <ActionButton
        variant="secondary"
        icon="list"
        aria-pressed={value === "list"}
        title={t("directoryPage.list")}
        onClick={() => {
          if (value !== "list") onChange("list");
        }}
      >
        {t("directoryPage.list")}
      </ActionButton>
      <ActionButton
        variant="secondary"
        icon="gallery"
        aria-pressed={value === "gallery"}
        title={t("directoryPage.gallery")}
        onClick={() => {
          if (value !== "gallery") onChange("gallery");
        }}
      >
        {t("directoryPage.gallery")}
      </ActionButton>
    </div>
  );
}

type DirectoryTriggerLinkProps = Omit<ComponentPropsWithRef<"a">, "href"> & {
  href: string;
  description?: string;
};

type DirectoryTriggerButtonProps = ComponentPropsWithRef<"button"> & {
  href?: undefined;
  description?: string;
};

/**
 * A native record surface: renders a link (`<a href>`) for record navigation,
 * or a `<button>` only when used in an explicit selection mode (without `href`).
 */
export function DirectoryTrigger(
  props: DirectoryTriggerLinkProps | DirectoryTriggerButtonProps,
) {
  if (props.href !== undefined) {
    const { description, children, className = "", href, ...rest } = props;
    const link = (
      <a
        href={href}
        {...rest}
        className={`ui-directory-trigger ${className}`.trim()}
      >
        {children}
      </a>
    );
    return description ? <Tooltip content={description}>{link}</Tooltip> : link;
  }
  const {
    description = t("directoryPage.openDetails"),
    children,
    className = "",
    ...rest
  } = props;
  return (
    <Tooltip content={description}>
      <button
        type="button"
        {...rest}
        className={`ui-directory-trigger ${className}`.trim()}
      >
        {children}
      </button>
    </Tooltip>
  );
}

export function DirectoryInspectorPlaceholder({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <aside
      className="ui-directory-inspector ui-directory-side-preview ui-inspector-placeholder"
      aria-label={t("directoryPage.quickPreview")}
    >
      <h3>{title}</h3>
      <p>{children}</p>
    </aside>
  );
}

/** Shared directory grid: results span the records and inspector columns. */
export function DirectoryWorkspace({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`${className.includes("is-detail-view") ? "ui-record-detail-workspace" : "ui-directory-workspace"} ${className}`}
    >
      {children}
    </div>
  );
}

/** Presentation slots only; domain state, routes and operations stay with the caller. */
export function DirectoryRecordContent({
  visual,
  name,
  secondary,
  summary,
  status,
}: {
  visual: ReactNode;
  name: ReactNode;
  secondary?: ReactNode;
  summary?: ReactNode;
  status?: ReactNode;
}) {
  return (
    <span className="ui-record-content">
      <span className="ui-record-visual">{visual}</span>
      <span className="ui-record-identity">
        <span className="ui-record-title">
          <strong>{name}</strong>
          <span className="ui-record-status">{status}</span>
        </span>
        {secondary && <span className="ui-record-secondary">{secondary}</span>}
      </span>
      {summary != null && <span className="ui-record-summary">{summary}</span>}
    </span>
  );
}

interface RecordPresentation {
  label: string;
  name: ReactNode;
  href: string;
  visual?: ReactNode;
  metadata: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  selected?: boolean;
  checked?: boolean;
  onCheck?: (checked: boolean) => void;
  onPreview?: (trigger: HTMLAnchorElement) => void;
  previewRef?: RefObject<HTMLAnchorElement | null>;
}

/** Existing domains can supply their own complete interaction without nesting buttons. */
interface DirectoryRecordComposition {
  previewId?: string;
  children: ReactNode;
  onClick?: MouseEventHandler<HTMLLIElement>;
  selected?: boolean;
}

function RecordControls({
  label,
  checked,
  onCheck,
  actions,
}: RecordPresentation) {
  if (!onCheck && !actions) return null;
  return (
    <div className="ui-directory-record-actions">
      {onCheck && (
        <label className="ui-record-selection">
          <input
            type="checkbox"
            checked={checked ?? false}
            onChange={(e) => {
              onCheck(e.currentTarget.checked);
            }}
          />
          <span className="sr-only">
            {t("directoryPage.select", { label })}
          </span>
        </label>
      )}
      {actions}
    </div>
  );
}

export function DirectoryRecords({
  view,
  label,
  children,
  listRef,
  photoTitles = false,
}: {
  view: DirectoryView;
  label: string;
  children: ReactNode;
  listRef?: RefObject<HTMLUListElement | null>;
  photoTitles?: boolean;
}) {
  return (
    <ul
      ref={listRef}
      tabIndex={listRef ? 0 : undefined}
      className={`ui-directory-records ui-directory-records--${view}${photoTitles ? " ui-directory-records--photo-titles" : ""}`}
      aria-label={label}
    >
      {children}
    </ul>
  );
}

function RecordSurface({
  previewRef,
  onPreview,
  href,
  label,
  visual,
  name,
  status,
  metadata,
  gallery = false,
}: RecordPresentation & { gallery?: boolean }) {
  return (
    <DirectoryTrigger
      ref={previewRef}
      href={href}
      onClick={
        onPreview
          ? (event) => {
              if (!isPlainLinkClick(event)) return;
              event.preventDefault();
              onPreview(event.currentTarget);
            }
          : undefined
      }
    >
      <span
        className={gallery ? "ui-directory-visual" : "ui-directory-thumbnail"}
      >
        {visual ?? (
          <span className="ui-directory-no-image">
            {t("directoryPage.noImageFor", { label })}
          </span>
        )}
      </span>
      <span className="ui-directory-record-name">
        <strong>{name}</strong>
      </span>
      {status}
      <span className="ui-directory-metadata">{metadata}</span>
    </DirectoryTrigger>
  );
}
export function DirectoryRow(
  props: RecordPresentation | DirectoryRecordComposition,
) {
  return (
    <li
      data-preview-id={"children" in props ? props.previewId : undefined}
      onClick={"children" in props ? props.onClick : undefined}
      className="ui-directory-row ui-directory-row--composed"
      data-selected={props.selected ? true : undefined}
    >
      {"children" in props ? (
        props.children
      ) : (
        <>
          <RecordSurface {...props} />
          <RecordControls {...props} />
        </>
      )}
    </li>
  );
}
export function DirectoryCard(
  props: RecordPresentation | DirectoryRecordComposition,
) {
  return (
    <li
      data-preview-id={"children" in props ? props.previewId : undefined}
      onClick={"children" in props ? props.onClick : undefined}
      className="ui-directory-card ui-directory-card--composed"
      data-selected={props.selected ? true : undefined}
    >
      {"children" in props ? (
        props.children
      ) : (
        <>
          <RecordSurface {...props} gallery />
          <RecordControls {...props} />
        </>
      )}
    </li>
  );
}

export function DirectoryInspector({
  title,
  children,
  onClose,
  returnFocusTo,
  fallbackFocusTo,
  mode = "side",
  focusOnOpen = true,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  returnFocusTo: RefObject<HTMLElement | null>;
  fallbackFocusTo: RefObject<HTMLElement | null>;
  mode?: "modal" | "side";
  focusOnOpen?: boolean;
}) {
  if (mode === "side")
    return (
      <SideInspector
        focusOnOpen={focusOnOpen}
        title={title}
        onClose={onClose}
        returnFocusTo={returnFocusTo}
        fallbackFocusTo={fallbackFocusTo}
      >
        {children}
      </SideInspector>
    );
  return (
    <TaskDialog
      title={title}
      className="ui-directory-preview-overlay"
      onClose={onClose}
      returnFocusTo={returnFocusTo}
      fallbackFocusTo={fallbackFocusTo}
      dismissOnBackdrop
    >
      <div className="ui-inspector-heading">
        <h3>{title}</h3>
        <ActionButton icon="close" variant="quiet" onClick={onClose}>
          {t("directoryPage.closePreview")}
        </ActionButton>
      </div>
      {children}
    </TaskDialog>
  );
}

/** Nonmodal Collection inspection; no backdrop, inert directory or focus trap. */
function SideInspector({
  focusOnOpen,
  title,
  children,
  onClose,
  returnFocusTo,
  fallbackFocusTo,
}: {
  focusOnOpen: boolean;
  title: string;
  children: ReactNode;
  onClose: () => void;
  returnFocusTo: RefObject<HTMLElement | null>;
  fallbackFocusTo: RefObject<HTMLElement | null>;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const latest = useRef({ onClose, returnFocusTo, fallbackFocusTo });
  useEffect(() => {
    latest.current = { onClose, returnFocusTo, fallbackFocusTo };
  });
  const dismiss = useCallback(() => {
    const current = latest.current;
    current.onClose();
    const trigger = current.returnFocusTo.current;
    const fallback = current.fallbackFocusTo.current;
    (trigger?.isConnected
      ? trigger
      : fallback?.isConnected
        ? fallback
        : null
    )?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (focusOnOpen) closeButton.current?.focus({ preventScroll: true });
    function escape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        document.querySelector("dialog[open]")
      )
        return;
      event.preventDefault();
      dismiss();
    }
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("keydown", escape);
    };
  }, [dismiss, focusOnOpen]);
  return (
    <aside
      className="ui-directory-inspector ui-directory-side-preview"
      aria-label={title}
    >
      <div className="ui-inspector-heading">
        <h3>{title}</h3>
        <ActionButton
          ref={closeButton}
          aria-label={t("directoryPage.closePreview")}
          title={t("directoryPage.closePreview")}
          icon="close"
          variant="quiet"
          onClick={dismiss}
        >
          {t("directoryPage.closePreview")}
        </ActionButton>
      </div>
      <div className="ui-inspector-content">{children}</div>
    </aside>
  );
}

/**
 * Per-row overflow menu of domain create/record actions (no inline Details or Edit icons).
 * All of them change data, so a session that cannot save has no menu.
 */
export function DirectoryRecordActions({
  label,
  extraActions,
}: {
  label: string;
  extraActions?: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const canWrite = useCanWrite();
  if (!extraActions || !canWrite) return null;
  return (
    <div
      className="ui-directory-record-actions"
      role="group"
      aria-label={t("directoryPage.actionsFor", { label })}
    >
      <OverflowMenu
        ariaLabel={t("directoryPage.createOrRecordFor", { label })}
        triggerRef={trigger}
        keepMounted
        closeOnAction={false}
        popoverClassName="ui-directory-action-menu"
      >
        {extraActions}
      </OverflowMenu>
    </div>
  );
}
