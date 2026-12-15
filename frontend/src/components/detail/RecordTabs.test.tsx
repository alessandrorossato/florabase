import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { RecordTabs } from "./RecordTabs";

afterEach(() => {
  cleanup();
});

const tabs = [
  { id: "overview", label: "Overview" },
  { id: "activity", label: "Activity" },
  { id: "photos", label: "Photos" },
] as const;

test("a tab names only a panel that is in the document (F-29)", () => {
  const { rerender } = render(
    <>
      <RecordTabs
        tabs={tabs}
        activeTab="overview"
        onSelect={vi.fn()}
        syncHash={false}
      />
      <div id="panel-overview" role="tabpanel" aria-labelledby="tab-overview" />
    </>,
  );
  expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
    "aria-controls",
    "panel-overview",
  );
  expect(screen.getByRole("tab", { name: "Activity" })).not.toHaveAttribute(
    "aria-controls",
  );
  expect(screen.getByRole("tab", { name: "Photos" })).not.toHaveAttribute(
    "aria-controls",
  );

  rerender(
    <>
      <RecordTabs
        tabs={tabs}
        activeTab="activity"
        onSelect={vi.fn()}
        syncHash={false}
      />
      <div id="panel-activity" role="tabpanel" aria-labelledby="tab-activity" />
    </>,
  );
  expect(screen.getByRole("tab", { name: "Activity" })).toHaveAttribute(
    "aria-controls",
    "panel-activity",
  );
  expect(screen.getByRole("tab", { name: "Overview" })).not.toHaveAttribute(
    "aria-controls",
  );
});
