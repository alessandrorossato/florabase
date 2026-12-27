import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { useRef, type ReactNode } from "react";
import { afterEach, expect, test } from "vitest";

import { pageOfHash, usePageTitle } from "./usePageTitle";

afterEach(() => {
  cleanup();
  document.title = "";
});

function Shell({
  hash,
  workspace,
  children,
}: {
  hash: string;
  workspace: string | null;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const title = usePageTitle(root, hash, workspace);
  return (
    <div ref={root}>
      <span data-testid="phone-title">{title ?? ""}</span>
      <main>{children}</main>
    </div>
  );
}

test("page of a hash drops the query and the Edit suffix", () => {
  expect(pageOfHash("#/plants/abc/edit?tab=events")).toBe("#/plants/abc");
  expect(pageOfHash("#/history?category=status")).toBe("#/history");
});

test("UX-40/F-08: the document and phone titles name the page and its workspace", async () => {
  const view = render(
    <Shell hash="#/history" workspace="Activity">
      <h1>History</h1>
    </Shell>,
  );
  expect(document.title).toBe("History · Activity · Florabase");
  expect(screen.getByTestId("phone-title")).toHaveTextContent("History");
  // A record page names its record once it loads; a loading placeholder never counts.
  view.rerender(
    <Shell hash="#/plants/abc" workspace={null}>
      <div role="status">
        <h1>Loading workspace…</h1>
      </div>
    </Shell>,
  );
  expect(document.title).toBe("Florabase");
  view.rerender(
    <Shell hash="#/plants/abc" workspace={null}>
      <h1>Basil</h1>
    </Shell>,
  );
  await waitFor(() => {
    expect(document.title).toBe("Basil · Florabase");
  });
  expect(screen.getByTestId("phone-title")).toHaveTextContent("Basil");
  // A workspace home is not repeated.
  view.rerender(
    <Shell hash="#/collection" workspace="Collection">
      <h1>Collection</h1>
    </Shell>,
  );
  await waitFor(() => {
    expect(document.title).toBe("Collection · Florabase");
  });
});

test("UX-41: navigation focuses the new page's h1, but not on first load", async () => {
  const view = render(
    <Shell hash="#/history" workspace="Activity">
      <h1>History</h1>
    </Shell>,
  );
  const first = screen.getByRole("heading", { name: "History" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(first).not.toHaveFocus();
  view.rerender(
    <Shell hash="#/events" workspace="Activity">
      <h1>Journal</h1>
    </Shell>,
  );
  const heading = screen.getByRole("heading", { name: "Journal" });
  await waitFor(() => {
    expect(heading).toHaveFocus();
  });
  expect(heading).toHaveAttribute("tabindex", "-1");
});

test("UX-41: a tab change on the same page keeps focus on the control", async () => {
  const view = render(
    <Shell hash="#/plants/abc" workspace={null}>
      <h1>Basil</h1>
      <button type="button">Events</button>
    </Shell>,
  );
  const tab = screen.getByRole("button", { name: "Events" });
  tab.focus();
  view.rerender(
    <Shell hash="#/plants/abc?tab=events" workspace={null}>
      <h1>Basil</h1>
      <button type="button">Events</button>
    </Shell>,
  );
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(tab).toHaveFocus();
});

test("UX-41: an open dialog and a page that placed focus itself keep their focus", async () => {
  const view = render(
    <Shell hash="#/plants" workspace="Collection">
      <h1>Plants</h1>
    </Shell>,
  );
  view.rerender(
    <Shell hash="#/plants/abc/edit" workspace={null}>
      <h1>Basil</h1>
      <div role="dialog" aria-modal="true" aria-label="Edit">
        <input aria-label="Name" />
      </div>
    </Shell>,
  );
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(screen.getByRole("heading", { name: "Basil" })).not.toHaveFocus();
  view.rerender(
    <Shell hash="#/plants" workspace="Collection">
      <h1>Plants</h1>
      <a href="#/plants/abc">Basil</a>
    </Shell>,
  );
  // A directory returning to its row focuses that row first.
  const row = screen.getByRole("link", { name: "Basil" });
  row.focus();
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(row).toHaveFocus();
});

test("UX-41: a late heading leaves focus alone once another control was used", async () => {
  const page = (hash: string, heading: string | null) => (
    <Shell hash={hash} workspace="Explore">
      <a href="#/identities">Open</a>
      <button type="button">Hide panel</button>
      {heading && <h1>{heading}</h1>}
    </Shell>
  );
  const view = render(page("#/history", "History"));
  const link = screen.getByRole("link", { name: "Open" });
  link.focus();
  view.rerender(page("#/identities", null));
  // Hiding the side panel sends focus back to the link that opened the page.
  screen.getByRole("button", { name: "Hide panel" }).focus();
  link.focus();
  view.rerender(page("#/identities", "Botanical identities"));
  await waitFor(() => {
    expect(document.title).toBe("Botanical identities · Explore · Florabase");
  });
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(link).toHaveFocus();
});

test("UX-41: the heading takes focus when the control used meanwhile is gone", async () => {
  const view = render(
    <Shell hash="#/history" workspace="Activity">
      <h1>History</h1>
    </Shell>,
  );
  view.rerender(
    <Shell hash="#/plants/abc" workspace={null}>
      <button type="button">Retry</button>
    </Shell>,
  );
  screen.getByRole("button", { name: "Retry" }).focus();
  view.rerender(
    <Shell hash="#/plants/abc" workspace={null}>
      <h1>Basil</h1>
    </Shell>,
  );
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "Basil" })).toHaveFocus();
  });
});

test("leaving the shell (sign-out) resets the document title", async () => {
  const view = render(
    <Shell hash="#/history" workspace="Activity">
      <h1>History</h1>
    </Shell>,
  );
  await waitFor(() => {
    expect(document.title).toBe("History · Activity · Florabase");
  });
  view.unmount();
  expect(document.title).toBe("Florabase");
});

test("TOUR-001: a page opened by the guided tour leaves focus on the tour card", async () => {
  const card = document.createElement("aside");
  card.dataset.keepsFocus = "";
  const step = document.createElement("h2");
  step.tabIndex = -1;
  card.append(step);
  document.body.append(card);
  const view = render(
    <Shell hash="#/history" workspace="Activity">
      <h1>History</h1>
    </Shell>,
  );
  step.focus();
  view.rerender(
    <Shell hash="#/plants/abc" workspace={null}>
      <h1>Basil</h1>
    </Shell>,
  );
  await waitFor(() => {
    expect(document.title).toBe("Basil · Florabase");
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(step).toHaveFocus();
  card.remove();
});
