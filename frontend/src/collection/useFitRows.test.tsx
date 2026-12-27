import { cleanup, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { useFitRows, useFitSide } from "./useFitRows";

// jsdom has no layout: heights come from data-h, and hidden elements take no room.
const ROW = 50;
let available = 0;

function contentHeight(element: Element): number {
  if (element instanceof HTMLElement && element.hidden) return 0;
  const own = Number((element as HTMLElement).dataset.h ?? "0");
  return Array.from(element.children).reduce(
    (sum, child) => sum + contentHeight(child),
    own,
  );
}

function rect(this: HTMLElement): DOMRect {
  if (this.dataset.box !== undefined) return new DOMRect(0, 0, 100, available);
  const box = this.closest("[data-box]");
  if (!box) return new DOMRect();
  let top = 0;
  for (const other of box.querySelectorAll<HTMLElement>("[data-h]")) {
    if (other === this) break;
    if (!other.closest("[hidden]")) top += Number(other.dataset.h);
  }
  return new DOMRect(0, top, 100, Number(this.dataset.h ?? "0"));
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    rect,
  );
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(
    () => available,
  );
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(
    function (this: Element) {
      return contentHeight(this);
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Work({ enabled = true, deps = "a" }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const shown = useFitRows(ref, enabled, deps);
  return (
    <>
      <output>{JSON.stringify(shown)}</output>
      <div ref={ref} data-box="">
        {["overdue", "today"].map((group) => (
          <section key={group} data-fit-group={group}>
            <h3 data-h="30">{group}</h3>
            {[1, 2].map((row) => (
              <a
                key={row}
                href="#/"
                data-fit-row="true"
                data-h={ROW}
              >{`${group} ${String(row)}`}</a>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}

test("rows that do not fit whole are hidden, and a group without rows loses its heading", () => {
  // 30 + 50 + 50 for the first group, 30 for the second heading, 48 for a row of 50 (one pixel is tolerated).
  available = 208;
  const view = render(<Work />);
  expect(
    screen.getAllByRole("link").map((link) => link.textContent),
  ).toStrictEqual(["overdue 1", "overdue 2"]);
  expect(screen.queryByRole("heading", { name: "today" })).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent(
    '{"overdue":2,"today":0}',
  );

  available = 260;
  view.rerender(<Work deps="b" />);
  expect(screen.getAllByRole("link")).toHaveLength(4);
  expect(screen.getByRole("heading", { name: "today" })).toBeInTheDocument();
});

test("every row shows when fitting is off or there is no layout", () => {
  available = 100;
  const view = render(<Work />);
  expect(screen.getAllByRole("link")).toHaveLength(1);
  view.rerender(<Work enabled={false} />);
  expect(screen.getAllByRole("link")).toHaveLength(4);
  available = 0;
  view.rerender(<Work deps="b" />);
  expect(screen.getAllByRole("link")).toHaveLength(4);
});

function Side({ enabled = true, deps = "a" }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useFitSide(ref, enabled, deps);
  return (
    <div ref={ref}>
      <ul className="today-panel" aria-label="Record">
        {[1, 2, 3, 4, 5, 6].map((choice) => (
          <li key={choice} className="record-grid__item" data-h={ROW} />
        ))}
      </ul>
      <ul className="today-panel" aria-label="To review">
        {[1, 2, 3, 4].map((row) => (
          <li key={row} data-fit-review="true" data-h={ROW} />
        ))}
      </ul>
    </div>
  );
}

function sideCounts() {
  const items = screen.getAllByRole("listitem");
  return [
    items.filter((item) => item.className === "record-grid__item").length,
    items.filter((item) => item.dataset.fitReview).length,
  ];
}

test.each([
  [500, [6, 4]],
  [498, [4, 4]],
  [398, [2, 4]],
  // Only here does To review give up rows, whole and from the end.
  [298, [2, 3]],
  [0, [6, 4]],
])(
  "a side column of %i px shows these choices and review rows: %j",
  (height, counts) => {
    available = height;
    const view = render(<Side />);
    expect(sideCounts()).toStrictEqual(counts);

    available = 500;
    view.rerender(<Side deps="b" />);
    expect(sideCounts()).toStrictEqual([6, 4]);

    available = 298;
    view.rerender(<Side enabled={false} />);
    expect(sideCounts()).toStrictEqual([6, 4]);
  },
);
