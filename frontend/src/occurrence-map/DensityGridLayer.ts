import { latLngBounds, Layer, point, type Map as LeafletMap } from "leaflet";

/** Web Mercator's world: the map never leaves it (PROD-FIX-001). */
export const WORLD_BOUNDS = latLngBounds([-85.0511, -180], [85.0511, 180]);
/** Regional cap: one R=1024 cell is 16 CSS px at zoom 6; deeper zoom would imply false precision. */
export const MAX_ZOOM = 6;
export const DENSITY_LEVELS = [1, 2, 3, 4, 5] as const;
const TILE_SIZE = 256;
/** Extra CSS pixels rendered around the viewport so normal drags never reveal an empty edge. */
const DRAG_MARGIN_PX = 128;
/** Minimum CSS pixels per mip cell so an isolated cell stays >= 4 px wide at every zoom. */
const MIN_CELL_PX = 2;
const MIN_MIP_RESOLUTION = 256;
/**
 * Mask threshold, on the 3x3 kernel sum of 16. Mask values are whole numbers, and sparse regular
 * data leaves wide flat stretches at one value: halfway between two of them, with a soft edge of at
 * most half a step, such a stretch is either filled or empty, never a half-transparent band.
 */
const MASK_THRESHOLD = 1.5;
const MAX_EDGE_HALF_WIDTH = 0.5;
/** Area opacity (~85%) so coasts and borders underneath remain readable. */
const AREA_ALPHA_255 = 0.85 * 255;

export interface DensityGrid {
  resolution: number;
  cells: Record<string, number[]>;
}

export type RgbColor = readonly [number, number, number];

export interface BlurredMipLevel {
  resolution: number;
  minCol: number;
  maxCol: number;
  minRow: number;
  maxRow: number;
  boxWidth: number;
  boxHeight: number;
  /** Five cumulative masks (k=0..4 for class >= k+1), each cell in 0..16 (exact /16 blur). */
  masks: readonly [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array];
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

/** Build one blurred mip level from deduplicated occupied cell coordinates and max classes. */
function buildSingleMip(
  resolution: number,
  occupiedCols: number[],
  occupiedRows: number[],
  occupiedLevels: number[],
): BlurredMipLevel | null {
  if (occupiedCols.length === 0) return null;
  let minCol = resolution;
  let maxCol = -1;
  let minRow = resolution;
  let maxRow = -1;
  for (let i = 0; i < occupiedCols.length; i += 1) {
    const c = occupiedCols[i];
    const r = occupiedRows[i];
    if (c < minCol) minCol = c;
    if (c > maxCol) maxCol = c;
    if (r < minRow) minRow = r;
    if (r > maxRow) maxRow = r;
  }
  // Pad by 1 cell on each side to hold the 3x3 separable [0.25, 0.5, 0.25] blur footprint.
  minCol = Math.max(0, minCol - 1);
  maxCol = Math.min(resolution - 1, maxCol + 1);
  minRow = Math.max(0, minRow - 1);
  maxRow = Math.min(resolution - 1, maxRow + 1);
  const boxWidth = maxCol - minCol + 1;
  const boxHeight = maxRow - minRow + 1;
  const area = boxWidth * boxHeight;
  const masks: [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array] = [
    new Uint8Array(area),
    new Uint8Array(area),
    new Uint8Array(area),
    new Uint8Array(area),
    new Uint8Array(area),
  ];

  // Separable [0.25, 0.5, 0.25] horizontal then vertical is exact 3x3 [[1,2,1],[2,4,2],[1,2,1]] / 16.
  for (let i = 0; i < occupiedCols.length; i += 1) {
    const lx = occupiedCols[i] - minCol;
    const ly = occupiedRows[i] - minRow;
    const level = occupiedLevels[i];
    for (let dy = -1; dy <= 1; dy += 1) {
      const ny = ly + dy;
      if (ny < 0 || ny >= boxHeight) continue;
      const rowOffset = ny * boxWidth;
      const wy = dy === 0 ? 2 : 1;
      for (let dx = -1; dx <= 1; dx += 1) {
        const nx = lx + dx;
        if (nx < 0 || nx >= boxWidth) continue;
        const w = wy * (dx === 0 ? 2 : 1);
        const idx = rowOffset + nx;
        for (let k = 0; k < level; k += 1) {
          masks[k][idx] += w;
        }
      }
    }
  }

  return {
    resolution,
    minCol,
    maxCol,
    minRow,
    maxRow,
    boxWidth,
    boxHeight,
    masks,
  };
}

/**
 * Precompute cumulative blurred masks once per grid, plus max-pooled mip levels down to 256
 * so isolated cells stay >= 4 CSS px wide and never vanish at low zooms.
 */
export function buildDensityMipmaps(grid: DensityGrid): BlurredMipLevel[] {
  const baseRes = grid.resolution;
  if (!Number.isInteger(baseRes) || baseRes <= 0) return [];

  // Deduplicate base cells and record the highest density class per cell.
  const baseMax = new Map<number, number>();
  const maxIndex = baseRes * baseRes;
  for (const level of DENSITY_LEVELS) {
    const indices = grid.cells[String(level)] as number[] | undefined;
    if (!indices || indices.length === 0) continue;
    for (const index of indices) {
      if (index < 0 || index >= maxIndex) continue;
      const prev = baseMax.get(index) ?? 0;
      if (level > prev) baseMax.set(index, level);
    }
  }
  if (baseMax.size === 0) return [];

  const levels: BlurredMipLevel[] = [];
  let res = baseRes;
  let current = baseMax;

  while (res > 0) {
    const cols: number[] = [];
    const rows: number[] = [];
    const classes: number[] = [];
    for (const [index, level] of current) {
      const col = index % res;
      const row = (index - col) / res;
      cols.push(col);
      rows.push(row);
      classes.push(level);
    }
    const mip = buildSingleMip(res, cols, rows, classes);
    if (mip) levels.push(mip);
    if (res <= MIN_MIP_RESOLUTION || res % 2 !== 0) break;

    const nextRes = res / 2;
    const next = new Map<number, number>();
    for (let i = 0; i < cols.length; i += 1) {
      const nc = cols[i] >> 1;
      const nr = rows[i] >> 1;
      const nIdx = nr * nextRes + nc;
      const prev = next.get(nIdx) ?? 0;
      if (classes[i] > prev) next.set(nIdx, classes[i]);
    }
    res = nextRes;
    current = next;
  }

  return levels;
}

/** Choose the finest mip level whose cell width is at least 2 CSS px at the given world size. */
export function chooseMipmap(
  mipmaps: readonly BlurredMipLevel[],
  worldPx: number,
): BlurredMipLevel | null {
  if (mipmaps.length === 0) return null;
  for (const mip of mipmaps) {
    if (worldPx / mip.resolution >= MIN_CELL_PX) return mip;
  }
  return mipmaps[mipmaps.length - 1];
}

let colorProbeContext: CanvasRenderingContext2D | null | undefined;

/** Resolve a CSS color token (hex, rgb/rgba, or system color like Highlight) to [r, g, b]. */
export function parseCssColor(value: string): RgbColor {
  const trimmed = value.trim();
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b))
        return [r, g, b];
    } else if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b))
        return [r, g, b];
    }
  }
  const rgbMatch = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(
    trimmed,
  );
  if (rgbMatch) {
    return [
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[1])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[2])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[3])))),
    ];
  }
  if (typeof document !== "undefined") {
    if (colorProbeContext === undefined) {
      const probe = document.createElement("canvas");
      probe.width = 1;
      probe.height = 1;
      colorProbeContext = probe.getContext("2d", {
        willReadFrequently: true,
      });
    }
    if (
      colorProbeContext &&
      typeof colorProbeContext.getImageData === "function"
    ) {
      colorProbeContext.clearRect(0, 0, 1, 1);
      colorProbeContext.fillStyle = "#000000";
      colorProbeContext.fillStyle = trimmed;
      colorProbeContext.fillRect(0, 0, 1, 1);
      const data = colorProbeContext.getImageData(0, 0, 1, 1).data;
      return [data[0], data[1], data[2]];
    }
  }
  return [128, 128, 128];
}

/**
 * Sample precomputed blurred masks with bilinear interpolation into an RGBA pixel buffer.
 * Class 1 is painted first and class 5 last at ~85% opacity with a 1-2 px soft edge.
 */
export function renderMipmapToBuffer(
  mip: BlurredMipLevel,
  data: Uint8ClampedArray,
  width: number,
  height: number,
  worldPx: number,
  /** Container-pixel position of world (0, 0) relative to the buffer's top-left corner. */
  originX: number,
  originY: number,
  colors: readonly [RgbColor, RgbColor, RgbColor, RgbColor, RgbColor],
): void {
  const cellPx = worldPx / mip.resolution;
  const invCellPx = mip.resolution / worldPx;

  // Restrict pixel iteration to the screen rectangle intersecting the mip's occupied bounding box.
  const pxStart = Math.max(0, Math.floor(originX + (mip.minCol - 1) * cellPx));
  const pxEnd = Math.min(width, Math.ceil(originX + (mip.maxCol + 2) * cellPx));
  const pyStart = Math.max(0, Math.floor(originY + (mip.minRow - 1) * cellPx));
  const pyEnd = Math.min(
    height,
    Math.ceil(originY + (mip.maxRow + 2) * cellPx),
  );
  if (pxStart >= pxEnd || pyStart >= pyEnd) return;

  const { minCol, minRow, boxWidth, boxHeight, masks } = mip;
  const m0 = masks[0];
  const m1 = masks[1];
  const m2 = masks[2];
  const m3 = masks[3];
  const m4 = masks[4];

  const halfWidth = Math.min(MAX_EDGE_HALF_WIDTH, Math.max(0.15, 1.5 / cellPx));
  const lo = MASK_THRESHOLD - halfWidth;
  const hi = MASK_THRESHOLD + halfWidth;
  const invSpan = 1 / (2 * halfWidth);

  const c0r = colors[0][0];
  const c0g = colors[0][1];
  const c0b = colors[0][2];

  for (let py = pyStart; py < pyEnd; py += 1) {
    const gy = (py + 0.5 - originY) * invCellPx - 0.5;
    const y0 = Math.floor(gy);
    const fy = gy - y0;
    const fy0 = 1 - fy;
    const ly0 = y0 - minRow;
    const ly1 = ly0 + 1;
    const row0Valid = ly0 >= 0 && ly0 < boxHeight;
    const row1Valid = ly1 >= 0 && ly1 < boxHeight;
    if (!row0Valid && !row1Valid) continue;
    const row0Off = ly0 * boxWidth;
    const row1Off = ly1 * boxWidth;
    const outRow = py * width;

    let gx = (pxStart + 0.5 - originX) * invCellPx - 0.5;
    for (let px = pxStart; px < pxEnd; px += 1, gx += invCellPx) {
      const x0 = Math.floor(gx);
      const fx = gx - x0;
      const fx0 = 1 - fx;
      const lx0 = x0 - minCol;
      const lx1 = lx0 + 1;
      const col0Valid = lx0 >= 0 && lx0 < boxWidth;
      const col1Valid = lx1 >= 0 && lx1 < boxWidth;
      if (!col0Valid && !col1Valid) continue;

      const has00 = row0Valid && col0Valid;
      const has10 = row0Valid && col1Valid;
      const has01 = row1Valid && col0Valid;
      const has11 = row1Valid && col1Valid;
      const i00 = row0Off + lx0;
      const i10 = row0Off + lx1;
      const i01 = row1Off + lx0;
      const i11 = row1Off + lx1;

      const a00 = has00 ? m0[i00] : 0;
      const a10 = has10 ? m0[i10] : 0;
      const a01 = has01 ? m0[i01] : 0;
      const a11 = has11 ? m0[i11] : 0;
      if ((a00 | a10 | a01 | a11) === 0) continue;

      const v0 = (a00 * fx0 + a10 * fx) * fy0 + (a01 * fx0 + a11 * fx) * fy;
      if (v0 <= lo) continue;

      const cov0 = v0 >= hi ? 1 : (v0 - lo) * invSpan;
      let r = c0r;
      let g = c0g;
      let b = c0b;

      // Blend higher classes in order 2..5; stop as soon as a mask is empty at all 4 corners.
      const higher = [m1, m2, m3, m4];
      for (let k = 0; k < 4; k += 1) {
        const mk = higher[k];
        const b00 = has00 ? mk[i00] : 0;
        const b10 = has10 ? mk[i10] : 0;
        const b01 = has01 ? mk[i01] : 0;
        const b11 = has11 ? mk[i11] : 0;
        if ((b00 | b10 | b01 | b11) === 0) break;
        const vk = (b00 * fx0 + b10 * fx) * fy0 + (b01 * fx0 + b11 * fx) * fy;
        if (vk <= lo) break;
        const cov = vk >= hi ? 1 : (vk - lo) * invSpan;
        const target = colors[k + 1];
        r += (target[0] - r) * cov;
        g += (target[1] - g) * cov;
        b += (target[2] - b) * cov;
      }

      const out = (outRow + px) * 4;
      data[out] = r | 0;
      data[out + 1] = g | 0;
      data[out + 2] = b | 0;
      data[out + 3] = Math.round(cov0 * AREA_ALPHA_255);
    }
  }
}

/**
 * Draws a stored density grid as smooth filled areas on one non-interactive canvas.
 * Masks are precomputed once per grid; normal drags move the drawn canvas without redrawing.
 * Colours come from --occurrence-density-1..5 and update on theme, palette, and system changes.
 */
export class DensityGridLayer extends Layer {
  private canvas?: HTMLCanvasElement;
  private observer?: MutationObserver;
  private colorScheme?: MediaQueryList;
  private mipmaps: BlurredMipLevel[];
  private drawnBounds?: {
    left: number;
    top: number;
    right: number;
    bottom: number;
    zoom: number;
  };

  constructor(grid: DensityGrid) {
    super();
    // Leaflet's Layer ignores constructor arguments: without this the canvas lands in the overlay
    // pane, above the country names.
    this.options = { ...this.options, pane: "occurrence-grid" };
    this.mipmaps = buildDensityMipmaps(grid);
  }

  setGrid(grid: DensityGrid): void {
    this.mipmaps = buildDensityMipmaps(grid);
    this.redraw();
  }

  override onAdd(map: LeafletMap): this {
    const canvas = document.createElement("canvas");
    canvas.className = "occurrence-grid-canvas";
    canvas.setAttribute("aria-hidden", "true");
    this.getPane()?.appendChild(canvas);
    this.canvas = canvas;
    map.on("moveend zoomend resize viewreset", this.redraw);
    map.on("move", this.onMove);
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
    map.off("moveend zoomend resize viewreset", this.redraw);
    map.off("move", this.onMove);
    map.off("zoomstart", this.clear);
    this.observer?.disconnect();
    this.colorScheme?.removeEventListener("change", this.redraw);
    this.colorScheme = undefined;
    this.drawnBounds = undefined;
    this.canvas?.remove();
    this.canvas = undefined;
    return this;
  }

  private readonly clear = (): void => {
    this.drawnBounds = undefined;
    const context = this.canvas?.getContext("2d");
    if (this.canvas && context) {
      context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  };

  /** During drag, move the pre-rendered canvas via the Leaflet pane; redraw only if dragged past the margin. */
  private readonly onMove = (): void => {
    const map = this._map as LeafletMap | undefined;
    const drawn = this.drawnBounds;
    if (!map || !drawn) return;
    if (map.getZoom() !== drawn.zoom) return;
    const size = map.getSize();
    const viewTopLeft = map.containerPointToLayerPoint(point(0, 0));
    if (
      viewTopLeft.x < drawn.left ||
      viewTopLeft.y < drawn.top ||
      viewTopLeft.x + size.x > drawn.right ||
      viewTopLeft.y + size.y > drawn.bottom
    ) {
      this.redraw();
    }
  };

  readonly redraw = (): void => {
    const map = this._map as LeafletMap | undefined;
    const canvas = this.canvas;
    if (!map || !canvas) return;
    const size = map.getSize();
    if (size.x <= 0 || size.y <= 0) return;

    const margin = DRAG_MARGIN_PX;
    const drawWidth = Math.round(size.x + 2 * margin);
    const drawHeight = Math.round(size.y + 2 * margin);
    if (canvas.width !== drawWidth) canvas.width = drawWidth;
    if (canvas.height !== drawHeight) canvas.height = drawHeight;
    canvas.style.width = `${String(drawWidth)}px`;
    canvas.style.height = `${String(drawHeight)}px`;

    // Anchor the oversized canvas in layer coordinates so panning moves it smoothly with the pane.
    const topLeft = map.containerPointToLayerPoint(point(-margin, -margin));
    canvas.style.transform = `translate(${String(topLeft.x)}px, ${String(topLeft.y)}px)`;
    this.drawnBounds = {
      left: topLeft.x,
      top: topLeft.y,
      right: topLeft.x + drawWidth,
      bottom: topLeft.y + drawHeight,
      zoom: map.getZoom(),
    };

    const context = canvas.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, drawWidth, drawHeight);

    const worldPx = TILE_SIZE * 2 ** map.getZoom();
    const mip = chooseMipmap(this.mipmaps, worldPx);
    if (!mip) return;

    const style = getComputedStyle(map.getContainer());
    const colors: [RgbColor, RgbColor, RgbColor, RgbColor, RgbColor] = [
      parseCssColor(
        style.getPropertyValue("--occurrence-density-1").trim() || "#e9b04f",
      ),
      parseCssColor(
        style.getPropertyValue("--occurrence-density-2").trim() || "#d9843f",
      ),
      parseCssColor(
        style.getPropertyValue("--occurrence-density-3").trim() || "#c0524c",
      ),
      parseCssColor(
        style.getPropertyValue("--occurrence-density-4").trim() || "#922a5e",
      ),
      parseCssColor(
        style.getPropertyValue("--occurrence-density-5").trim() || "#560e5a",
      ),
    ];

    const origin = map.layerPointToContainerPoint(
      map.getPixelOrigin().multiplyBy(-1),
    );
    const imageData = context.createImageData(drawWidth, drawHeight);
    renderMipmapToBuffer(
      mip,
      imageData.data,
      drawWidth,
      drawHeight,
      worldPx,
      origin.x + margin,
      origin.y + margin,
      colors,
    );
    context.putImageData(imageData, 0, 0);
  };
}
