import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { RecordHeader, RecordTabs } from "./index";

beforeEach(() => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: query === "(max-width: 48rem)",
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

function renderHeader() {
  const onMove = vi.fn();
  const onDelete = vi.fn();
  render(
    <RecordHeader
      breadcrumbs={[
        { label: "Collection", href: "#/collection" },
        { label: "Seeds", href: "#/seeds" },
        { label: "Lot #24" },
      ]}
      kindLabel="Seed lot"
      title="Lot #24"
      onAddPhoto={vi.fn()}
      primaryAction={<button type="button">Start sowing</button>}
      actions={[{ id: "move", label: "Move…", onSelect: onMove }]}
      deleteAction={{ id: "delete", label: "Delete…", onSelect: onDelete }}
    />,
  );
  return { onMove, onDelete };
}

test("on a phone the header has a parent Back link, one h1 and a sticky CTA bar that replaces the bottom bar (MOBILE-UX-001 c)", () => {
  renderHeader();
  const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
  expect(within(nav).getAllByRole("link")).toHaveLength(1);
  expect(within(nav).getByRole("link", { name: "Seeds" })).toHaveAttribute(
    "href",
    "#/seeds",
  );
  expect(nav).not.toHaveTextContent("Collection");
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  const bar = screen
    .getByRole("button", { name: "Start sowing" })
    .closest("[data-phone-action-bar]");
  expect(bar).toHaveClass("record-cta-bar");
  expect(
    within(bar as HTMLElement).getByRole("button", { name: "Actions" }),
  ).toHaveAttribute("aria-haspopup", "dialog");
});

test("on a phone Actions opens a bottom sheet with Delete last after a divider", async () => {
  const user = userEvent.setup();
  const { onMove, onDelete } = renderHeader();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  const sheet = screen.getByRole("dialog", { name: "Actions" });
  expect(sheet).toHaveClass("bottom-sheet", "record-actions-sheet");
  const list = sheet.querySelector(".record-actions-sheet__list");
  const children = Array.from(list?.children ?? []);
  expect(children.map((node) => node.textContent)).toEqual([
    "Move…",
    "",
    "Delete…",
  ]);
  expect(children[1].tagName).toBe("HR");
  await user.click(within(sheet).getByRole("menuitem", { name: "Delete…" }));
  expect(onDelete).toHaveBeenCalledTimes(1);
  expect(onMove).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("dialog", { name: "Actions" }),
  ).not.toBeInTheDocument();
});

test("phone tabs and the Add photo trigger render with the classes that carry the 44 px phone rules", () => {
  renderHeader();
  render(
    <RecordTabs
      tabs={[
        { id: "overview", label: "Overview" },
        { id: "activity", label: "Activity" },
      ]}
      activeTab="activity"
      onSelect={vi.fn()}
      syncHash={false}
    />,
  );
  expect(screen.getByRole("tablist")).toHaveClass("record-tabs");
  expect(screen.getByRole("tab", { name: "Activity" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(
    screen.getByRole("button", { name: "Add photo to Lot #24" }),
  ).toHaveClass("record-header__add-photo");
});
