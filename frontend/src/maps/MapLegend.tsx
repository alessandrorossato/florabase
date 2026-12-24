export interface MapLegendItem {
  label: string;
  color?: string;
  /** Drawn as a map marker instead of a colour square. */
  marker?: "filled" | "hollow";
}

export function MapLegend({
  label,
  items,
}: {
  label: string;
  items: MapLegendItem[];
}) {
  return (
    <div className="maps-legend" role="group" aria-label={label}>
      <strong>{label}</strong>
      <ul>
        {items.map((item) => (
          <li key={item.label}>
            <span
              aria-hidden="true"
              data-marker={item.marker}
              style={item.color ? { background: item.color } : undefined}
            />
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
