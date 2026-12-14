import { latLngBounds, Layer, point, type Map as LeafletMap } from "leaflet";

/** Web Mercator's world: the map never leaves it (PROD-FIX-001). */
export const WORLD_BOUNDS = latLngBounds([-85.0511, -180], [85.0511, 180]);
/** Regional cap: one R=512 cell is 32 CSS px at zoom 6; deeper zoom would imply false precision. */
export const MAX_ZOOM = 6;
export const DENSITY_LEVELS = [1, 2, 3, 4, 5] as const;
const TILE_SIZE = 256;

export interface DensityGrid {
  resolution: number;
  cells: Record<string, number[]>;
}

/** Container-pixel square of one stored cell (flat index row * R + col) at a world size. */
export function cellRect(
  index: number,
  resolution: number,
  worldPx: number,
  origin: { x: number; y: number },
): { x: number; y: number; size: number } {
  const size = worldPx / resolution;
  const col = index % resolution;
  const row = Math.floor(index / resolution);
  return { x: origin.x + col * size, y: origin.y + row * size, size };
}

/**
 * Draws a stored density grid on one canvas, batched into one fill per density class.
 * Non-interactive: no per-cell popups or counts. Colours come from --occurrence-density-N.
 */
export class DensityGridLayer extends Layer {
  private canvas?: HTMLCanvasElement;
  private observer?: MutationObserver;
  private colorScheme?: MediaQueryList;
  constructor(private grid: DensityGrid) {
    super({ pane: "occurrence-grid" });
  }
  setGrid(grid: DensityGrid): void {
    this.grid = grid;
    this.redraw();
  }
  override onAdd(map: LeafletMap): this {
    const canvas = document.createElement("canvas");
    canvas.className = "occurrence-grid-canvas";
    canvas.setAttribute("aria-hidden", "true");
    this.getPane()?.appendChild(canvas);
    this.canvas = canvas;
    map.on("move zoomend resize viewreset", this.redraw);
    map.on("zoomstart", this.clear);
    this.observer = new MutationObserver(() => {
      this.redraw();
    });
    this.observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-appearance", "data-palette"],
    });
    // The system appearance resolves the density tokens without touching data-appearance.
    this.colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
    this.colorScheme.addEventListener("change", this.redraw);
    this.redraw();
    return this;
  }
  override onRemove(map: LeafletMap): this {
    map.off("move zoomend resize viewreset", this.redraw);
    map.off("zoomstart", this.clear);
    this.observer?.disconnect();
    this.colorScheme?.removeEventListener("change", this.redraw);
    this.colorScheme = undefined;
    this.canvas?.remove();
    this.canvas = undefined;
    return this;
  }
  private readonly clear = (): void => {
    const context = this.canvas?.getContext("2d");
    if (this.canvas && context)
      context.clearRect(0, 0, this.canvas.width, this.canvas.height);
  };
  readonly redraw = (): void => {
    const map = this._map as LeafletMap | undefined;
    const canvas = this.canvas;
    if (!map || !canvas) return;
    const size = map.getSize();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.x * ratio);
    canvas.height = Math.round(size.y * ratio);
    canvas.style.width = `${String(size.x)}px`;
    canvas.style.height = `${String(size.y)}px`;
    // The pane moves with dragging; pin the canvas to the container's top-left corner.
    const topLeft = map.containerPointToLayerPoint(point(0, 0));
    canvas.style.transform = `translate(${String(topLeft.x)}px, ${String(topLeft.y)}px)`;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size.x, size.y);
    const worldPx = TILE_SIZE * 2 ** map.getZoom();
    const origin = map.layerPointToContainerPoint(
      map.getPixelOrigin().multiplyBy(-1),
    );
    const style = getComputedStyle(map.getContainer());
    for (const level of DENSITY_LEVELS) {
      const indices = this.grid.cells[String(level)] ?? [];
      if (!indices.length) continue;
      context.fillStyle =
        style
          .getPropertyValue(`--occurrence-density-${String(level)}`)
          .trim() || "currentColor";
      context.beginPath();
      for (const index of indices) {
        const rect = cellRect(index, this.grid.resolution, worldPx, origin);
        const side = Math.max(1, rect.size);
        if (
          rect.x + side < 0 ||
          rect.y + side < 0 ||
          rect.x > size.x ||
          rect.y > size.y
        )
          continue;
        context.rect(rect.x, rect.y, side, side);
      }
      context.fill();
    }
  };
}
