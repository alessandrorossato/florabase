import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { RecordFrame } from "./RecordFrame";

afterEach(cleanup);

function Harness() {
  const [tab, setTab] = useState<"overview" | "events">("overview");
  return (
    <RecordFrame
      kindLabel="Seed lot"
      title="Lavandula angustifolia"
      tabs={[
        { id: "overview", label: "Overview" },
        { id: "events", label: "Events", count: 3 },
      ]}
      activeTab={tab}
      onSelectTab={setTab}
      syncHash={false}
      stats={[
        {
          id: "events",
          label: "Events",
          value: 3,
          onClick: () => {
            setTab("events");
          },
        },
      ]}
    />
  );
}

test("RecordFrame keeps header invariant across tabs, places stats below tabs on Overview only, and preserves focus (UX-55)", async () => {
  const user = userEvent.setup();
  const { container } = render(<Harness />);

  const header = container.querySelector("header.record-header");
  const tablist = screen.getByRole("tablist");
  const stats = screen.getByRole("region", { name: /summary/i });

  expect(header).not.toBeNull();
  expect(header).not.toHaveClass("record-header--collapsed");
  // Stats sit outside header and after tablist so header + tabs never shift height.
  expect(header?.contains(stats)).toBe(false);
  expect(
    tablist.compareDocumentPosition(stats) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();

  // Clicking a stat card switches to Events, unmounts stats, keeps header unchanged, and moves focus to the Events tab.
  await user.click(within(stats).getByRole("button", { name: /3.*Events/i }));
  expect(screen.queryByRole("region", { name: /summary/i })).toBeNull();
  expect(header).not.toHaveClass("record-header--collapsed");
  expect(screen.getByRole("tab", { name: /Events/i })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByRole("tab", { name: /Events/i })).toHaveFocus();
});

test("RecordFrame renders quick QR action button and puts Delete last in Actions menu", async () => {
  const user = userEvent.setup();
  const onQr = vi.fn();
  const onDelete = vi.fn();
  render(
    <RecordFrame
      kindLabel="Plant"
      title="Salvia officinalis"
      actions={[
        {
          id: "qr",
          label: "Show QR code",
          icon: "qr",
          quick: true,
          onSelect: onQr,
        },
        { id: "move", label: "Move", onSelect: vi.fn() },
      ]}
      deleteAction={{
        id: "delete",
        label: "Delete plant",
        danger: true,
        onSelect: onDelete,
      }}
    />,
  );

  await user.click(screen.getByRole("button", { name: "Show QR code" }));
  expect(onQr).toHaveBeenCalledTimes(1);

  await user.click(screen.getByRole("button", { name: "Actions" }));
  const items = screen.getAllByRole("menuitem");
  expect(items[items.length - 1]).toHaveTextContent("Delete plant");
});
