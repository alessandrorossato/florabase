import type { ReactNode } from "react";

import "./skeleton.css";

/**
 * A region that is loading for the first time: one polite status for screen readers and a frame
 * sized like the content to come. The frame is static, hidden from assistive technology and
 * appears only after a short delay, so a quick answer never flashes it.
 */
export function LoadingRegion({
  label,
  children,
  className = "",
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`ui-loading ${className}`.trim()}>
      <p className="sr-only" role="status">
        {label}
      </p>
      <Skeleton>{children}</Skeleton>
    </div>
  );
}

/** The silent frame alone, for a part of a region that already has its status. */
export function Skeleton({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`ui-skeleton ${className}`.trim()} aria-hidden="true">
      {children}
    </div>
  );
}

export type SkeletonSize = "short" | "medium" | "long" | "full";

/** One line of text; it takes the line height of the text around it. */
export function SkeletonText({ size = "medium" }: { size?: SkeletonSize }) {
  return <span className={`ui-skeleton__text ui-skeleton__text--${size}`} />;
}

/** A short value (a count) inside text that is already on screen. */
export function SkeletonValue() {
  return (
    <span className="ui-skeleton ui-skeleton__value" aria-hidden="true">
      {"\u00a0"}
    </span>
  );
}

const range = (count: number) => Array.from({ length: count }, (_, i) => i);
const sizes: SkeletonSize[] = ["medium", "long", "medium", "short"];

/** Rows or cards of a directory, with the results line and its pagination above. */
export function DirectorySkeleton({
  view = "list",
  results = "pagination",
  rows = 8,
}: {
  view?: "list" | "gallery" | "tree" | "tiles" | "cards";
  results?: "pagination" | "line" | "none";
  rows?: number;
}) {
  return (
    <div className={`ui-skeleton-directory ui-skeleton-directory--${view}`}>
      {results !== "none" && (
        <div
          className={`ui-skeleton-directory__results ui-skeleton-directory__results--${results}`}
        >
          <SkeletonText size="short" />
        </div>
      )}
      <div className="ui-skeleton-directory__records">
        {range(rows).map((index) => (
          <div key={index} className="ui-skeleton-directory__record">
            {view !== "tree" && view !== "cards" && (
              <span className="ui-skeleton__image" />
            )}
            <span className="ui-skeleton-directory__name">
              <SkeletonText size={sizes[index % sizes.length]} />
              <SkeletonText size="short" />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Search field and controls of a directory whose filter choices are still loading. */
export function ToolbarSkeleton() {
  return (
    <Skeleton className="ui-skeleton-toolbar">
      <span />
      <span />
      <span />
    </Skeleton>
  );
}

/** Dated rows: Schedule, History, Journal. */
export function TimelineSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="ui-skeleton-timeline">
      {range(rows).map((index) => (
        <div key={index}>
          <SkeletonText size="short" />
          <span className="ui-skeleton-directory__name">
            <SkeletonText size={sizes[index % sizes.length]} />
            <SkeletonText size="long" />
          </span>
        </div>
      ))}
    </div>
  );
}

/** A record page below its header: tabs, key numbers and the first panel. */
export function RecordBodySkeleton() {
  return (
    <div className="ui-skeleton-record">
      <div className="ui-skeleton-record__tabs">
        {range(4).map((index) => (
          <SkeletonText key={index} size="full" />
        ))}
      </div>
      <div className="ui-skeleton-record__stats">
        {range(4).map((index) => (
          <span key={index} className="ui-skeleton-directory__name">
            <SkeletonText size="short" />
            <SkeletonText size="medium" />
          </span>
        ))}
      </div>
      <div className="ui-skeleton-record__panel">
        {range(5).map((index) => (
          <SkeletonText key={index} size={sizes[index % sizes.length]} />
        ))}
      </div>
    </div>
  );
}
