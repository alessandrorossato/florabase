import type { ComponentPropsWithRef, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { Tooltip } from "./Tooltip";

interface ActionStyle {
  icon?: IconName;
  trailingIcon?: IconName;
  variant?: "primary" | "secondary" | "quiet" | "danger";
}
export function ActionButton({
  icon,
  trailingIcon,
  variant,
  children,
  className = "",
  ...props
}: ComponentPropsWithRef<"button"> & ActionStyle) {
  const variantClass =
    !variant || variant === "primary"
      ? "button--primary"
      : `button--${variant}`;
  return (
    <button
      type="button"
      {...props}
      className={`control-action ${variantClass} ${className}`.trim()}
    >
      {icon && <Icon name={icon} />}
      <span>{children}</span>
      {trailingIcon && <Icon name={trailingIcon} />}
    </button>
  );
}
export function ActionLink({
  icon,
  variant,
  children,
  className = "",
  ...props
}: ComponentPropsWithRef<"a"> & {
  icon?: IconName;
  variant?: "primary" | "secondary" | "quiet" | "danger";
}) {
  const needsButtonLink =
    Boolean(variant) ||
    /\bbutton--(primary|secondary|quiet|danger)\b/.test(className);
  const variantClass = variant ? `button--${variant}` : "";
  const classes = [
    "control-action",
    needsButtonLink && !/\bbutton-link\b/.test(className) ? "button-link" : "",
    variantClass,
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <a {...props} className={classes}>
      {icon && <Icon name={icon} />}
      <span>{children}</span>
    </a>
  );
}
export function IconButton({
  icon,
  label,
  tooltip,
  visibleLabel = label,
  tooltipDisabled = false,
  shell = false,
  className = "",
  ...props
}: Omit<
  ComponentPropsWithRef<"button">,
  "children" | "aria-label" | "title"
> & {
  icon: IconName;
  label: string;
  tooltip: string;
  visibleLabel?: ReactNode;
  tooltipDisabled?: boolean;
  shell?: boolean;
}) {
  return (
    <Tooltip content={tooltip} disabled={tooltipDisabled}>
      <button
        type="button"
        {...props}
        aria-label={label}
        className={`control-icon-button button--secondary ${className}`.trim()}
      >
        <Icon name={icon} shell={shell} />
        <span className="control-icon-button__label">{visibleLabel}</span>
      </button>
    </Tooltip>
  );
}
