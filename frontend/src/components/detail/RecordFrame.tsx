import { useCanWrite } from "../../auth/useCanWrite";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type MouseEventHandler,
  type ReactNode,
  type RefObject,
} from "react";
import { ActionButton, IconButton } from "../Action";
import { BottomSheet } from "../BottomSheet";
import { Breadcrumbs, type BreadcrumbItem } from "../Breadcrumbs";
import { Icon, type IconName } from "../Icon";
import { useLookOnly } from "../lookOnly";
import { OverflowMenu } from "../ReferenceUI";
import { usePhoneWidth } from "../usePhoneWidth";
import { getT } from "../../i18n";
import { componentsCatalog } from "../../i18n/catalogs/components";
import { RecordTabs, type RecordTabItem } from "./RecordTabs";
import "./detail-redesign.css";

const t = getT(componentsCatalog);

export interface RecordActionItem {
  id: string;
  label: string;
  icon?: IconName;
  onSelect?: (trigger: HTMLButtonElement | null) => void;
  href?: string;
  disabled?: boolean;
  title?: string;
  danger?: boolean;
  /** Keep this action available while reading offline (never in the public read-only demo). */
  offlineAvailable?: boolean;
  /** Only reads or prints; stays where the session cannot save (`useCanWrite`). */
  reads?: boolean;
  /** Also an icon button beside the Actions menu on wide screens; needs an icon. */
  quick?: boolean;
}

export interface RecordStatItem {
  id: string;
  label: string;
  value: ReactNode;
  sublabel?: string;
  muted?: boolean;
  onClick?: () => void;
  href?: string;
}

/**
 * Actions menu for RecordFrame: regular actions first, optional danger action
 * (Delete…) always last after a separator.
 */
export function RecordActions({
  primaryAction,
  onEdit,
  editLabel = t("collectionUI.edit"),
  actions,
  deleteAction,
  resetKey,
}: {
  primaryAction?: ReactNode;
  onEdit?: (trigger: HTMLButtonElement) => void;
  editLabel?: string;
  actions: RecordActionItem[];
  deleteAction?: RecordActionItem | null;
  resetKey?: string;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const phone = usePhoneWidth();
  const hasMenu = actions.length > 0 || Boolean(deleteAction);
  if (phone)
    return (
      <PhoneRecordActions
        primaryAction={primaryAction}
        onEdit={onEdit}
        editLabel={editLabel}
        actions={actions}
        deleteAction={deleteAction}
        resetKey={resetKey}
      />
    );
  return (
    <div className="record-header__actions">
      {primaryAction}
      {onEdit && (
        <ActionButton
          icon="edit"
          variant="secondary"
          onClick={(event) => {
            onEdit(event.currentTarget);
          }}
        >
          {editLabel}
        </ActionButton>
      )}
      {actions.map(
        (item) =>
          item.quick &&
          item.icon && (
            <IconButton
              key={item.id}
              icon={item.icon}
              label={item.label}
              tooltip={item.label}
              disabled={item.disabled}
              onClick={(event) => {
                item.onSelect?.(event.currentTarget);
              }}
            />
          ),
      )}
      {hasMenu && (
        <OverflowMenu
          label={t("detail.actions")}
          ariaLabel={t("detail.actions")}
          triggerRef={triggerRef}
          triggerContent={
            <span className="record-actions__trigger-label">
              <span>{t("detail.actions")}</span>
              <Icon name="chevron-down" />
            </span>
          }
        >
          <div className="record-actions__menu-list" role="menu">
            {actions.map((item) =>
              item.href ? (
                <a
                  key={item.id}
                  href={item.href}
                  role="menuitem"
                  className="record-actions__item"
                  title={item.title}
                  onClick={
                    item.onSelect
                      ? () => {
                          item.onSelect?.(triggerRef.current);
                        }
                      : undefined
                  }
                >
                  {item.icon && <Icon name={item.icon} />}
                  <span>{item.label}</span>
                </a>
              ) : (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  className="record-actions__item"
                  disabled={item.disabled}
                  title={item.title}
                  onClick={() => {
                    item.onSelect?.(triggerRef.current);
                  }}
                >
                  {item.icon && <Icon name={item.icon} />}
                  <span>{item.label}</span>
                </button>
              ),
            )}
            {deleteAction && (
              <>
                {actions.length > 0 && (
                  <div className="record-actions__separator" role="separator" />
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="record-actions__item record-actions__item--danger button--danger"
                  disabled={deleteAction.disabled}
                  title={deleteAction.title}
                  onClick={() => {
                    deleteAction.onSelect?.(triggerRef.current);
                  }}
                >
                  {deleteAction.icon && <Icon name={deleteAction.icon} />}
                  <span>{deleteAction.label || t("detail.delete")}</span>
                </button>
              </>
            )}
          </div>
        </OverflowMenu>
      )}
    </div>
  );
}

function PhoneRecordActions({
  primaryAction,
  onEdit,
  editLabel = t("collectionUI.edit"),
  actions,
  deleteAction,
  resetKey,
}: {
  primaryAction?: ReactNode;
  onEdit?: (trigger: HTMLButtonElement) => void;
  editLabel?: string;
  actions: RecordActionItem[];
  deleteAction?: RecordActionItem | null;
  resetKey?: string;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [seenResetKey, setSeenResetKey] = useState(resetKey);
  if (seenResetKey !== resetKey) {
    setSeenResetKey(resetKey);
    if (open) setOpen(false);
  }
  const hasMenu = actions.length > 0 || Boolean(deleteAction);
  if (!primaryAction && !onEdit && !hasMenu) return null;
  const select = (item: RecordActionItem) => {
    setOpen(false);
    item.onSelect?.(triggerRef.current);
  };
  const close = () => {
    setOpen(false);
  };
  return (
    <div className="record-cta-bar" data-phone-action-bar="">
      {primaryAction}
      {onEdit && (
        <ActionButton
          icon="edit"
          variant="secondary"
          className="record-cta-bar__edit"
          onClick={(event) => {
            onEdit(event.currentTarget);
          }}
        >
          {editLabel}
        </ActionButton>
      )}
      {hasMenu && (
        <button
          ref={triggerRef}
          type="button"
          className="button--secondary record-cta-bar__more"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={t("detail.actions")}
          onClick={() => {
            setOpen(true);
          }}
        >
          <Icon name="more" />
        </button>
      )}
      {open && (
        <BottomSheet
          title={t("detail.actions")}
          onClose={close}
          className="record-actions-sheet"
        >
          <div className="record-actions-sheet__list" role="menu">
            {actions.map((item) =>
              item.href ? (
                <a
                  key={item.id}
                  href={item.href}
                  role="menuitem"
                  className="record-actions__item"
                  title={item.title}
                  onClick={() => {
                    select(item);
                  }}
                >
                  {item.icon && <Icon name={item.icon} />}
                  <span>{item.label}</span>
                </a>
              ) : (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  className="record-actions__item"
                  disabled={item.disabled}
                  title={item.title}
                  onClick={() => {
                    select(item);
                  }}
                >
                  {item.icon && <Icon name={item.icon} />}
                  <span>{item.label}</span>
                </button>
              ),
            )}
            {deleteAction && (
              <>
                {actions.length > 0 && (
                  <hr className="record-actions__separator" role="separator" />
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="record-actions__item record-actions__item--danger button--danger"
                  disabled={deleteAction.disabled}
                  title={deleteAction.title}
                  onClick={() => {
                    select(deleteAction);
                  }}
                >
                  {deleteAction.icon && <Icon name={deleteAction.icon} />}
                  <span>{deleteAction.label || t("detail.delete")}</span>
                </button>
              </>
            )}
          </div>
        </BottomSheet>
      )}
    </div>
  );
}

function PhoneBackBar({
  breadcrumbs,
  navControls,
}: {
  breadcrumbs: BreadcrumbItem[];
  navControls?: ReactNode;
}) {
  const parent = breadcrumbs
    .slice(0, -1)
    .reverse()
    .find((item) => item.href);
  return (
    <div className="record-header__backbar">
      {parent?.href && (
        <nav aria-label={t("breadcrumbs.breadcrumb")}>
          <a
            href={parent.href}
            className="record-header__back"
            onClick={parent.onClick}
          >
            <span aria-hidden="true">←</span>
            <span>{parent.label}</span>
          </a>
        </nav>
      )}
      {navControls}
    </div>
  );
}

/**
 * Summary KPI cards rendered at the top of the Overview tab (UX-55 Option A).
 * Kept outside `<header className="record-header">` so the header height stays identical on every tab.
 */
export function RecordStats({ stats }: { stats: readonly RecordStatItem[] }) {
  if (stats.length === 0) return null;
  return (
    <section
      className="record-stats"
      aria-label={t("detail.summary")}
      style={
        {
          "--record-stat-cols": Math.min(Math.max(stats.length, 2), 5),
        } as CSSProperties
      }
    >
      {stats.map((stat) => {
        const inner = (
          <>
            <span
              className={`record-stat__value${stat.muted ? " record-stat__value--muted" : ""}`}
            >
              {stat.value}
            </span>
            <span className="record-stat__label">{stat.label}</span>
            {stat.sublabel && (
              <span className="record-stat__sub">{stat.sublabel}</span>
            )}
          </>
        );
        if (stat.href) {
          return (
            <a
              key={stat.id}
              href={stat.href}
              className="record-stat record-stat--clickable"
              onClick={stat.onClick}
            >
              {inner}
            </a>
          );
        }
        if (stat.onClick) {
          return (
            <button
              key={stat.id}
              type="button"
              className="record-stat record-stat--clickable"
              onClick={stat.onClick}
            >
              {inner}
            </button>
          );
        }
        return (
          <div key={stat.id} className="record-stat">
            {inner}
          </div>
        );
      })}
    </section>
  );
}

export interface RecordFrameProps<T extends string = string> extends Omit<
  HTMLAttributes<HTMLElement>,
  "title"
> {
  breadcrumbs?: BreadcrumbItem[];
  kindLabel: string;
  title: ReactNode;
  titleId?: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  headingLevel?: 1 | 2;
  scientificName?: ReactNode;
  status?: ReactNode;
  location?: ReactNode;
  subtitle?: ReactNode;
  thumbnail?: ReactNode;
  onAddPhoto?: MouseEventHandler<HTMLButtonElement>;
  primaryAction?: ReactNode;
  onEdit?: (trigger: HTMLButtonElement) => void;
  editLabel?: string;
  actions?: RecordActionItem[];
  deleteAction?: RecordActionItem | null;
  stats?: RecordStatItem[];
  /** Optional shared tabs owned by the frame. */
  tabs?: readonly RecordTabItem<T>[];
  activeTab?: T;
  onSelectTab?: (id: T) => void;
  defaultTab?: string;
  syncHash?: boolean;
  tabsAriaLabel?: string;
  /** Optional pre-built RecordTabs element when the caller builds its own tab strip. */
  tabsSlot?: ReactNode;
  /** When tabs are rendered separately by the caller, controls whether Overview stats show. */
  showStats?: boolean;
  navControls?: ReactNode;
  resetKey?: string;
  /** Outer landmark tag when wrapping record content (`children`). */
  as?: "article" | "section" | "div";
  children?: ReactNode;
}

/**
 * Single record detail frame (UI-FOUNDATIONS-001, UX-55 Option A).
 * Header keeps identical height on every tab; summary stats render below the tab bar on Overview.
 * Replaces RecordHeader, DetailHeader, DetailTabs, and DetailPage.
 */
export function RecordFrame<T extends string = string>({
  breadcrumbs,
  kindLabel,
  title,
  titleId,
  headingRef,
  headingLevel = 1,
  scientificName,
  status,
  location,
  subtitle,
  thumbnail,
  onAddPhoto,
  primaryAction,
  onEdit,
  editLabel,
  actions = [],
  deleteAction,
  stats = [],
  tabs,
  activeTab,
  onSelectTab,
  defaultTab = "overview",
  syncHash = true,
  tabsAriaLabel,
  tabsSlot,
  showStats,
  navControls,
  resetKey,
  as: Element = "article",
  className = "",
  children,
  ...rest
}: RecordFrameProps<T>) {
  const titleText = typeof title === "string" ? title : kindLabel;
  const phone = usePhoneWidth();
  const lookOnly = useLookOnly();
  const canWrite = useCanWrite();
  const Heading = headingLevel === 2 ? "h2" : "h1";
  const prevTabRef = useRef<T | undefined>(activeTab);

  // If a stat card on Overview navigated to another tab and unmounted, move focus to the new tab.
  useEffect(() => {
    if (
      activeTab !== undefined &&
      prevTabRef.current !== undefined &&
      prevTabRef.current !== activeTab &&
      document.activeElement === document.body
    ) {
      document.getElementById(`tab-${activeTab}`)?.focus();
    }
    prevTabRef.current = activeTab;
  }, [activeTab]);

  const shouldShowStats =
    stats.length > 0 &&
    (showStats ?? (activeTab === undefined || activeTab === defaultTab));

  const headerAndTabs = (
    <>
      <header className="record-header">
        {phone && breadcrumbs && breadcrumbs.length > 0 && (
          <PhoneBackBar breadcrumbs={breadcrumbs} navControls={navControls} />
        )}
        {!phone && breadcrumbs && breadcrumbs.length > 0 && (
          <div className="record-header__breadcrumbs">
            <Breadcrumbs items={breadcrumbs} />
            {navControls}
          </div>
        )}

        <div className="record-header__main">
          {thumbnail ? (
            <div className="record-header__thumb">{thumbnail}</div>
          ) : onAddPhoto && canWrite && !lookOnly ? (
            <button
              type="button"
              className="record-header__add-photo"
              aria-label={t("detail.addPhotoFor", { title: titleText })}
              onClick={onAddPhoto}
            >
              <Icon name="camera" />
              <span>{t("detail.addPhoto")}</span>
            </button>
          ) : null}

          <div className="record-header__identity">
            <p className="record-header__kind">{kindLabel}</p>
            <Heading
              id={titleId}
              ref={headingRef}
              tabIndex={headingRef ? -1 : undefined}
              className="record-header__title"
            >
              {title}
            </Heading>
            <div className="record-header__meta">
              {scientificName && (
                <span className="record-header__scientific">
                  {scientificName}
                </span>
              )}
              {status}
              {location && (
                <span className="record-header__location">{location}</span>
              )}
              {subtitle}
            </div>
          </div>

          {!lookOnly ? (
            <RecordActions
              primaryAction={canWrite ? primaryAction : undefined}
              onEdit={canWrite ? onEdit : undefined}
              editLabel={editLabel}
              actions={
                canWrite ? actions : actions.filter((item) => item.reads)
              }
              deleteAction={canWrite ? deleteAction : undefined}
              resetKey={resetKey}
            />
          ) : (
            (() => {
              const offlineActions = actions.filter(
                (item) => item.offlineAvailable,
              );
              return offlineActions.length > 0 ? (
                <RecordActions actions={offlineActions} resetKey={resetKey} />
              ) : null;
            })()
          )}
        </div>
      </header>

      {tabs && tabs.length > 0 && activeTab !== undefined && onSelectTab ? (
        <RecordTabs
          tabs={tabs}
          activeTab={activeTab}
          onSelect={onSelectTab}
          defaultTab={defaultTab}
          syncHash={syncHash}
          ariaLabel={tabsAriaLabel}
        />
      ) : (
        tabsSlot
      )}

      {shouldShowStats && <RecordStats stats={stats} />}
    </>
  );

  if (children === undefined) {
    return headerAndTabs;
  }

  return (
    <Element
      {...rest}
      className={`collection-detail ui-detail-page ${className}`.trim()}
    >
      {headerAndTabs}
      {children}
    </Element>
  );
}
