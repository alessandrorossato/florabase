import { useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { Breadcrumbs } from "./Breadcrumbs";
import { workspaceBreadcrumbs, type BreadcrumbItem } from "./breadcrumbPaths";
import "./page-frame.css";

function subscribeHash(callback: () => void): () => void {
  window.addEventListener("hashchange", callback);
  return () => {
    window.removeEventListener("hashchange", callback);
  };
}

function getHashSnapshot(): string {
  return window.location.hash;
}

export interface PageFrameProps {
  title: ReactNode;
  titleId?: string;
  titleClassName?: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  /** Workspace label for breadcrumbs/eyebrow. Never defaults to "Collection reference" (F-41). */
  eyebrow?: string;
  /** Explicit breadcrumb trail when the caller owns a deeper hierarchy (e.g. Geography subviews). */
  breadcrumbs?: BreadcrumbItem[];
  description?: ReactNode;
  tools?: ReactNode;
  actions?: ReactNode;
  directory?: boolean;
  headingLevel?: 1 | 2;
  /** Keep the h1 visible on <= 48rem (e.g. long titles where app-bar truncation hides meaning). */
  keepMobileTitle?: boolean;
  /** Extra classes on the outer `<section>` when wrapping page content. */
  className?: string;
  /** Render only breadcrumbs + `<header>` without an outer `<section>` wrapper. */
  headerOnly?: boolean;
  children?: ReactNode;
}

/**
 * Single page frame and header for every non-record screen (UI-FOUNDATIONS-001).
 * Replaces PageHeader, WorkspaceIntro, GeographyHeader, ActivityPageHeader, Page, and ActivityPage.
 */
export function PageFrame({
  title,
  titleId,
  titleClassName,
  headingRef,
  eyebrow = "",
  breadcrumbs: explicitBreadcrumbs,
  description,
  tools,
  actions,
  directory = false,
  headingLevel = 1,
  keepMobileTitle = false,
  className = "",
  headerOnly = false,
  children,
}: PageFrameProps) {
  const hash = useSyncExternalStore(subscribeHash, getHashSnapshot, () => "");
  const titleText = typeof title === "string" ? title : "";
  const breadcrumbs =
    explicitBreadcrumbs ??
    (titleText ? workspaceBreadcrumbs(titleText, eyebrow, hash) : null);
  const Heading = headingLevel === 2 ? "h2" : "h1";
  const clipMobileTitle = headingLevel === 1 && !keepMobileTitle;
  const headerClasses = [
    "page-header",
    "page-frame__header",
    tools ? "page-header--with-tools" : "",
    directory ? "page-header--directory" : "",
    clipMobileTitle ? "page-frame__header--clip-mobile-title" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const headerContent = (
    <>
      {breadcrumbs && <Breadcrumbs items={breadcrumbs} />}
      <header className={headerClasses}>
        <div className="page-identity">
          {!breadcrumbs && eyebrow && <p className="eyebrow">{eyebrow}</p>}
          <Heading
            id={titleId}
            ref={headingRef}
            tabIndex={headingRef ? -1 : undefined}
          >
            {titleClassName ? (
              <span className={titleClassName}>{title}</span>
            ) : (
              title
            )}
          </Heading>
          {description &&
            (typeof description === "string" ? (
              <p>{description}</p>
            ) : (
              description
            ))}
        </div>
        {tools && <div className="page-tools">{tools}</div>}
        {actions && <div className="page-actions">{actions}</div>}
      </header>
    </>
  );

  if (headerOnly || children === undefined) {
    return headerContent;
  }

  return (
    <section
      aria-labelledby={titleId}
      className={`workspace ui-page ${className}`.trim()}
    >
      {headerContent}
      {children}
    </section>
  );
}
