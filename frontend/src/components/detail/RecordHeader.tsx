import {
  useRef,
  useState,
  type MouseEventHandler,
  type ReactNode,
  type RefObject,
} from "react";
import { ActionButton, IconButton } from "../Action";
import { BottomSheet } from "../BottomSheet";
import { Breadcrumbs, type BreadcrumbItem } from "../Breadcrumbs";
import { Icon, type IconName } from "../Icon";
import { OverflowMenu } from "../ReferenceUI";
import { usePhoneWidth } from "../usePhoneWidth";
import { getT } from "../../i18n";
import { componentsCatalog } from "../../i18n/catalogs/components";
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
 * Actions menu for RecordHeader: regular actions first, optional danger action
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

/**
 * MOBILE-UX-001 (c): on a phone the primary action and the Actions menu move to a sticky
 * thumb-reach bar that replaces the bottom tab bar (`data-phone-action-bar`); the menu opens
 * as a BottomSheet with Delete last after a divider.
 */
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

/**
 * Phone detail bar: one "← Parent" link replaces the breadcrumb trail (MOBILE-UX-001 c). The
 * system Back (Android Back, browser Back) still walks history and restores scroll.
 */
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
 * Unified record detail header (UI-POLISH-008):
 * - Breadcrumb + inline square/4:3 thumbnail (or Add photo button)
 * - Kind eyebrow, single <h1> title, scientific name + status chip + location
 * - One primary action + Actions ▾ OverflowMenu (Delete… last after separator)
 * - 3–4 clickable stat cards (hidden when collapsed on non-Overview tabs)
 * - No header lineage strip (R2: lineage lives in LineageChain)
 */
export function RecordHeader({
  breadcrumbs,
  kindLabel,
  title,
  titleId,
  headingRef,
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
  collapsed = false,
  navControls,
  resetKey,
}: {
  breadcrumbs?: BreadcrumbItem[];
  kindLabel: string;
  title: ReactNode;
  titleId?: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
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
  collapsed?: boolean;
  navControls?: ReactNode;
  resetKey?: string;
}) {
  const titleText = typeof title === "string" ? title : kindLabel;
  const phone = usePhoneWidth();
  return (
    <header
      className={`record-header${collapsed ? " record-header--collapsed" : ""}`}
    >
      {phone && breadcrumbs && breadcrumbs.length > 0 && (
        <PhoneBackBar breadcrumbs={breadcrumbs} navControls={navControls} />
      )}
      {!phone && breadcrumbs && breadcrumbs.length > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "var(--space-3)",
            flexWrap: "wrap",
          }}
        >
          <Breadcrumbs items={breadcrumbs} />
          {navControls}
        </div>
      )}

      <div className="record-header__main">
        {!collapsed &&
          (thumbnail ? (
            <div className="record-header__thumb">{thumbnail}</div>
          ) : onAddPhoto ? (
            <button
              type="button"
              className="record-header__add-photo"
              aria-label={t("detail.addPhotoFor", { title: titleText })}
              onClick={onAddPhoto}
            >
              <Icon name="camera" />
              <span>{t("detail.addPhoto")}</span>
            </button>
          ) : null)}

        <div className="record-header__identity">
          {!collapsed && <p className="record-header__kind">{kindLabel}</p>}
          <h1
            id={titleId}
            ref={headingRef}
            tabIndex={headingRef ? -1 : undefined}
            className="record-header__title"
          >
            {title}
          </h1>
          <div className="record-header__meta">
            {scientificName && (
              <span className="record-header__scientific">
                {scientificName}
              </span>
            )}
            {status}
            {!collapsed && location && (
              <span className="record-header__location">{location}</span>
            )}
            {!collapsed && subtitle}
          </div>
        </div>

        <RecordActions
          primaryAction={primaryAction}
          onEdit={onEdit}
          editLabel={editLabel}
          actions={actions}
          deleteAction={deleteAction}
          resetKey={resetKey}
        />
      </div>

      {!collapsed && stats.length > 0 && (
        <section
          className="record-stats"
          aria-label={t("detail.summary")}
          style={
            {
              "--record-stat-cols": Math.min(Math.max(stats.length, 2), 5),
            } as React.CSSProperties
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
      )}
    </header>
  );
}
