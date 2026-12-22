import { useId, type ReactNode } from "react";

import { SkeletonText } from "../components/async/Skeleton";
import { PageFrame } from "../components/PageFrame";
import type { SettingScope } from "./settingScope";
import "./settings.css";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

const scopeLabels: Record<SettingScope, string> = {
  browser: t("settingScope.thisBrowser"),
  device: t("settingScope.thisDevice"),
  server: t("settingScope.thisServer"),
  account: t("settingScope.yourAccount"),
};

function ScopeLabel({ id, scope }: { id?: string; scope: SettingScope }) {
  return (
    <p className="setting-scope" id={id}>
      <span className="sr-only">{t("settingScope.appliesTo")}</span>{" "}
      {scopeLabels[scope]}
    </p>
  );
}

/** Frame of every Settings page: header, then its groups. */
export function SettingsPage({
  title,
  titleId,
  eyebrow = t("settingsPage.settings"),
  description,
  className,
  children,
}: {
  title: string;
  titleId: string;
  eyebrow?: string;
  description?: string;
  /** Extra class on the content, not on the page. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <PageFrame
      className="settings-workspace"
      title={title}
      titleId={titleId}
      eyebrow={eyebrow}
      description={description}
    >
      <div
        className={["settings-content", className].filter(Boolean).join(" ")}
      >
        {children}
      </div>
    </PageFrame>
  );
}

/**
 * A titled block of settings. Give `scope` when the block is a form, a list or a table rather
 * than `SettingRow`s; rows carry their own.
 */
export function SettingsGroup({
  id,
  title,
  hideTitle = false,
  description,
  scope,
  actions,
  children,
}: {
  /** Id of the heading. */
  id?: string;
  title: string;
  /** The only group of a page: the page title says the same, so the name is not shown. */
  hideTitle?: boolean;
  description?: ReactNode;
  scope?: SettingScope;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const ownId = useId();
  const headingId = id ?? ownId;
  return (
    <section
      className="settings-panel"
      aria-label={hideTitle ? title : undefined}
      aria-labelledby={hideTitle ? undefined : headingId}
    >
      <div className="settings-panel__header">
        {!hideTitle && <h2 id={headingId}>{title}</h2>}
        {scope && <ScopeLabel scope={scope} />}
        {actions}
      </div>
      {description && <p>{description}</p>}
      {children}
    </section>
  );
}

/** What a row gives its control: spread `id` and `aria-describedby` on one native control. */
export interface SettingControl {
  id: string;
  "aria-describedby": string;
}

/** One setting: label, description, where it applies, its control and an optional status. */
export function SettingRow({
  label,
  description,
  scope,
  status,
  error,
  layout = "inline",
  group = false,
  children,
}: {
  label: string;
  description?: ReactNode;
  scope: SettingScope;
  status?: ReactNode;
  error?: ReactNode;
  /** `toggle` keeps a checkbox beside its label on phones; `stacked` puts a wide control below. */
  layout?: "inline" | "stacked" | "toggle";
  /** The control is not one labelable element (radios, a button): the row names a group. */
  group?: boolean;
  children: (control: SettingControl, labelId: string) => ReactNode;
}) {
  const id = useId();
  const labelId = `${id}-label`;
  const descriptionId = `${id}-description`;
  const scopeId = `${id}-scope`;
  const errorId = `${id}-error`;
  const describedBy = [description && descriptionId, scopeId, error && errorId]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className={`setting-row setting-row--${layout}`}
      role={group ? "group" : undefined}
      aria-labelledby={group ? labelId : undefined}
      aria-describedby={group ? describedBy : undefined}
    >
      <div className="setting-row__text">
        {group ? (
          <p className="setting-row__label" id={labelId}>
            {label}
          </p>
        ) : (
          <label className="setting-row__label" id={labelId} htmlFor={id}>
            {label}
          </label>
        )}
        {description && (
          <p className="field-help" id={descriptionId}>
            {description}
          </p>
        )}
        <ScopeLabel id={scopeId} scope={scope} />
      </div>
      <div className="setting-row__control">
        {children({ id, "aria-describedby": describedBy }, labelId)}
      </div>
      {error && (
        <p className="setting-row__message" id={errorId} role="alert">
          {error}
        </p>
      )}
      {status && (
        <p className="setting-row__message" role="status">
          {status}
        </p>
      )}
    </div>
  );
}

/** The frame of rows that are still loading, for `AsyncBoundary` or `LoadingRegion`. */
export function SettingRowsSkeleton({ rows = 1 }: { rows?: number }) {
  return Array.from({ length: rows }, (_, index) => (
    <div key={index} className="setting-row">
      <div className="setting-row__text setting-row__text--loading">
        <SkeletonText size="short" />
        <SkeletonText size="long" />
        <SkeletonText size="short" />
      </div>
      <SkeletonText size="full" />
    </div>
  ));
}

/** The frame of a list of devices or tokens that is still loading. */
export function SettingsListSkeleton() {
  return (
    <div className="device-sessions-item">
      <div className="device-sessions-meta device-sessions-meta--loading">
        <SkeletonText />
        <SkeletonText size="long" />
      </div>
    </div>
  );
}

/** The on/off control of a `toggle` row. */
export function SettingToggle({
  control,
  name,
  checked,
  disabled,
  onChange,
}: {
  control: SettingControl;
  /** Fuller name than the row label, for assistive technology. */
  name?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    // The wrapper only enlarges the touch target; the row label names the checkbox.
    <label className="setting-row__toggle">
      <input
        {...control}
        type="checkbox"
        aria-label={name}
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.currentTarget.checked);
        }}
      />
    </label>
  );
}
