import { useId, type ReactNode } from "react";
import "./maps.css";

export interface MapMetric {
  label: string;
  /** Undefined while it is still being read. */
  value?: number | string;
  context: ReactNode;
  /** A card with an action is a button, a card with an address is a link. */
  onClick?: () => void;
  href?: string;
  /** For a button that narrows the page: whether it does so now. */
  pressed?: boolean;
}

function MetricCard({
  label,
  value,
  context,
  onClick,
  href,
  pressed,
  failed,
}: MapMetric & { failed: boolean }) {
  const id = useId();
  const shown = String(value ?? (failed ? "—" : "…"));
  const content = (
    <>
      <span className="map-metric__label">{label}</span>
      <small id={id} className="map-metric__context">
        {context}
      </small>
      <strong className="map-metric__value">{shown}</strong>
    </>
  );
  const shared = {
    className: "map-metric",
    "aria-label": `${label}: ${shown}`,
    "aria-describedby": id,
  };
  if (href)
    return (
      <a href={href} {...shared}>
        {content}
      </a>
    );
  return onClick ? (
    <button type="button" aria-pressed={pressed} onClick={onClick} {...shared}>
      {content}
    </button>
  ) : (
    <div role="group" {...shared}>
      {content}
    </div>
  );
}

/** The key numbers above a map: one row of equal cards, whatever their number. */
export function MapMetrics({
  label,
  items,
  failed = false,
}: {
  label: string;
  items: MapMetric[];
  /** The read failed: missing numbers are shown as unavailable, not as loading. */
  failed?: boolean;
}) {
  return (
    <div className="map-metrics" role="group" aria-label={label}>
      {items.map((item) => (
        <MetricCard key={item.label} failed={failed} {...item} />
      ))}
    </div>
  );
}
