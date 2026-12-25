import { map as createMap } from "leaflet";
import { afterEach, expect, test, vi } from "vitest";
import {
  buildDensityMipmaps,
  cellRect,
  chooseMipmap,
  DensityGridLayer,
  MAX_ZOOM,
  parseCssColor,
  renderMipmapToBuffer,
  WORLD_BOUNDS,
  type RgbColor,
} from "./DensityGridLayer";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  for (const level of [1, 2, 3, 4, 5]) {
    document.documentElement.style.removeProperty(
      `--occurrence-density-${String(level)}`,
    );
  }
});

function mockCanvasContext() {
  const rendered: ImageData[] = [];
  const context = {
    clearRect: vi.fn(),
    createImageData: vi.fn((w: number, h: number) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(w * h * 4),
    })),
    putImageData: vi.fn((imageData: ImageData) => {
      rendered.push(imageData);
    }),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as never,
  );
  return { context, rendered };
}

test("cells map to exact Web Mercator squares and regional bounds stay capped at zoom 6", () => {
  expect(cellRect(277 * 512 + 273, 512, 512, { x: 0, y: 0 })).toEqual({
    x: 273,
    y: 277,
    size: 1,
  });
  expect(cellRect(3, 256, 512, { x: 10, y: -5 })).toEqual({
    x: 16,
    y: -5,
    size: 2,
  });
  expect(cellRect(1, 1024, 256 * 2 ** MAX_ZOOM, { x: 0, y: 0 }).size).toBe(16);
  expect(MAX_ZOOM).toBe(6);
  expect(WORLD_BOUNDS.getNorth()).toBeCloseTo(85.0511);
  expect(WORLD_BOUNDS.getWest()).toBe(-180);
});

test("precomputes cumulative 0.25/0.5/0.25 blurred masks and mip chain for 1024, 512 and 256", () => {
  const mips1024 = buildDensityMipmaps({
    resolution: 1024,
    cells: { "3": [512 * 1024 + 512] },
  });
  expect(mips1024.map((m) => m.resolution)).toEqual([1024, 512, 256]);
  const base = mips1024[0];
  expect(base.boxWidth).toBe(3);
  expect(base.boxHeight).toBe(3);
  // Exact 3x3 separable blur weights [1,2,1; 2,4,2; 1,2,1] in classes 1..3, zero in classes 4..5.
  const expected = [1, 2, 1, 2, 4, 2, 1, 2, 1];
  expect(Array.from(base.masks[0])).toEqual(expected);
  expect(Array.from(base.masks[1])).toEqual(expected);
  expect(Array.from(base.masks[2])).toEqual(expected);
  expect(Array.from(base.masks[3])).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  expect(Array.from(base.masks[4])).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);

  expect(
    buildDensityMipmaps({ resolution: 512, cells: { "1": [10] } }).map(
      (m) => m.resolution,
    ),
  ).toEqual([512, 256]);
  expect(
    buildDensityMipmaps({ resolution: 256, cells: { "1": [10] } }).map(
      (m) => m.resolution,
    ),
  ).toEqual([256]);
});

test("an isolated cell stays visible as a rounded shape at least 4 pixels wide at every zoom 1..6", () => {
  const mips = buildDensityMipmaps({
    resolution: 1024,
    cells: { "1": [512 * 1024 + 512] },
  });
  const colors: [RgbColor, RgbColor, RgbColor, RgbColor, RgbColor] = [
    [233, 176, 79],
    [217, 132, 63],
    [192, 82, 76],
    [146, 42, 94],
    [86, 14, 90],
  ];

  for (let zoom = 1; zoom <= MAX_ZOOM; zoom += 1) {
    const worldPx = 256 * 2 ** zoom;
    const mip = chooseMipmap(mips, worldPx);
    if (!mip) throw new Error("expected mip level");
    const width = 120;
    const height = 120;
    const buf = new Uint8ClampedArray(width * height * 4);
    // Place the isolated cell's centre at (60, 60) in the buffer.
    const originX = 60 - 0.5 * worldPx;
    const originY = 60 - 0.5 * worldPx;
    renderMipmapToBuffer(
      mip,
      buf,
      width,
      height,
      worldPx,
      originX,
      originY,
      colors,
    );
    let minX = width;
    let maxX = -1;
    let minY = height;
    let maxY = -1;
    let maxAlpha = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const a = buf[(y * width + x) * 4 + 3];
        if (a > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          if (a > maxAlpha) maxAlpha = a;
        }
      }
    }
    const spanX = maxX - minX + 1;
    const spanY = maxY - minY + 1;
    expect(spanX).toBeGreaterThanOrEqual(4);
    expect(spanY).toBeGreaterThanOrEqual(4);
    // ~85% opacity cap so coasts and borders show through.
    expect(maxAlpha).toBeGreaterThan(200);
    expect(maxAlpha).toBeLessThanOrEqual(220);
  }
});

test("sparse regular rows of an older coarse grid join without half-transparent bands", () => {
  // Every second column on every third row, as grids saved before the finer GBIF data look in Europe.
  const cells: number[] = [];
  for (let row = 240; row <= 270; row += 3) {
    for (let col = 240; col <= 270; col += 2) cells.push(row * 512 + col);
  }
  const mips = buildDensityMipmaps({ resolution: 512, cells: { "4": cells } });
  const colors: [RgbColor, RgbColor, RgbColor, RgbColor, RgbColor] = [
    [233, 176, 79],
    [217, 132, 63],
    [192, 82, 76],
    [146, 42, 94],
    [86, 14, 90],
  ];

  // Zoom 3 and up: below that a coarser level is drawn, with no gaps between the rows.
  for (let zoom = 3; zoom <= MAX_ZOOM; zoom += 1) {
    const worldPx = 256 * 2 ** zoom;
    const mip = chooseMipmap(mips, worldPx);
    if (!mip) throw new Error("expected mip level");
    // A window well inside the occupied square: columns and rows 246 to 264.
    const size = (18 * worldPx) / 512;
    const origin = (-246 * worldPx) / 512;
    const buf = new Uint8ClampedArray(size * size * 4);
    renderMipmapToBuffer(mip, buf, size, size, worldPx, origin, origin, colors);
    const seen = new Set<string>();
    for (let i = 0; i < buf.length; i += 4) {
      seen.add(buf.slice(i, i + 4).join(","));
    }
    expect([...seen]).toEqual(["146,42,94,217"]);
  }
});

test("parses hex and rgb CSS color tokens cleanly", () => {
  expect(parseCssColor("#e9b04f")).toEqual([233, 176, 79]);
  expect(parseCssColor("#123")).toEqual([17, 34, 51]);
  expect(parseCssColor("rgb(10, 20, 30)")).toEqual([10, 20, 30]);
});

test("draws smooth areas for 256, 512 and 1024 grids and redraws on theme and palette change without network", () => {
  const { rendered } = mockCanvasContext();
  const fetch = vi.spyOn(globalThis, "fetch");
  document.documentElement.style.setProperty(
    "--occurrence-density-1",
    "#112233",
  );
  document.documentElement.style.setProperty(
    "--occurrence-density-5",
    "#556677",
  );
  const container = document.createElement("div");
  Object.defineProperties(container, {
    clientWidth: { value: 300 },
    clientHeight: { value: 300 },
  });
  document.body.append(container);
  const map = createMap(container, { zoomAnimation: false }).setView([0, 0], 2);
  map.createPane("occurrence-grid");
  const layer = new DensityGridLayer({
    resolution: 1024,
    cells: { "1": [512 * 1024 + 512], "5": [512 * 1024 + 513] },
  }).addTo(map);

  // Below the country names: Leaflet's default overlay pane would cover them.
  expect(
    container.querySelector(".occurrence-grid-canvas")?.parentElement,
  ).toBe(map.getPane("occurrence-grid"));
  expect(rendered).toHaveLength(1);
  expect(rendered[0].data.some((v, idx) => idx % 4 === 3 && v > 0)).toBe(true);

  // Supports old 512 and coarsened 256 grids without errors.
  layer.setGrid({ resolution: 512, cells: { "2": [256 * 512 + 256] } });
  layer.setGrid({ resolution: 256, cells: { "4": [128 * 256 + 128] } });
  expect(rendered).toHaveLength(3);

  const countBeforeTheme = rendered.length;
  document.documentElement.setAttribute("data-appearance", "dark");
  return Promise.resolve().then(() => {
    expect(rendered.length).toBeGreaterThan(countBeforeTheme);
    expect(fetch).not.toHaveBeenCalled();
    layer.remove();
    map.remove();
    document.documentElement.removeAttribute("data-appearance");
  });
});

test("redraws when the system colour scheme changes and stops listening once removed", () => {
  const { rendered } = mockCanvasContext();
  const listeners = new Set<() => void>();
  const query = {
    addEventListener: vi.fn((_: string, listener: () => void) =>
      listeners.add(listener),
    ),
    removeEventListener: vi.fn((_: string, listener: () => void) =>
      listeners.delete(listener),
    ),
  };
  const matchMedia = vi.fn(() => query);
  vi.stubGlobal("matchMedia", matchMedia);
  document.documentElement.style.setProperty(
    "--occurrence-density-2",
    "#223344",
  );
  const container = document.createElement("div");
  Object.defineProperties(container, {
    clientWidth: { value: 300 },
    clientHeight: { value: 300 },
  });
  document.body.append(container);
  const map = createMap(container, { zoomAnimation: false }).setView([0, 0], 1);
  map.createPane("occurrence-grid");
  const layer = new DensityGridLayer({
    resolution: 512,
    cells: { "2": [256 * 512 + 256] },
  }).addTo(map);

  expect(matchMedia).toHaveBeenCalledWith("(prefers-color-scheme: dark)");
  expect(listeners.size).toBe(1);
  const before = rendered.length;
  document.documentElement.style.setProperty(
    "--occurrence-density-2",
    "#998877",
  );
  listeners.forEach((listener) => {
    listener();
  });
  expect(rendered.length).toBe(before + 1);

  layer.remove();
  expect(listeners.size).toBe(0);
  map.remove();
  vi.unstubAllGlobals();
});
