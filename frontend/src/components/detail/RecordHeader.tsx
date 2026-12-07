import {
  useRef,
  type MouseEventHandler,
  type ReactNode,
  type RefObject,
} from "react";
import { Breadcrumbs, type BreadcrumbItem } from "../Breadcrumbs";
import { Icon, type IconName } from "../Icon";
import { OverflowMenu } from "../ReferenceUI";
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
  actions,
  deleteAction,
}: {
  primaryAction?: ReactNode;
  actions: RecordActionItem[];
  deleteAction?: RecordActionItem | null;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const hasMenu = actions.length > 0 || Boolean(deleteAction);
  return (
    <div className="record-header__actions">
      {primaryAction}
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
  actions = [],
  deleteAction,
  stats = [],
  collapsed = false,
  navControls,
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
  actions?: RecordActionItem[];
  deleteAction?: RecordActionItem | null;
  stats?: RecordStatItem[];
  collapsed?: boolean;
  navControls?: ReactNode;
}) {
  const titleText = typeof title === "string" ? title : kindLabel;
  return (
    <header
      className={`record-header${collapsed ? " record-header--collapsed" : ""}`}
    >
      {breadcrumbs && breadcrumbs.length > 0 && (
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
          actions={actions}
          deleteAction={deleteAction}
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
