import { act, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { DetailLoading } from "./CollectionUI";
import { PageFrame } from "./PageFrame";

test("PageFrame never defaults eyebrow to Collection reference (F-41)", () => {
  window.location.hash = "#/custom-route";
  render(<PageFrame title="Custom view" titleId="custom-title" />);
  expect(screen.queryByText(/Collection reference/i)).toBeNull();
  expect(
    screen.getByRole("heading", { level: 1, name: "Custom view" }),
  ).toBeInTheDocument();
});

test("PageFrame updates breadcrumbs and eyebrow when navigating within the same section", () => {
  window.location.hash = "#/seeds";
  const { rerender } = render(
    <PageFrame title="Seed lots" titleId="seeds-title" eyebrow="Collection" />,
  );
  expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Collection" })).toHaveAttribute(
    "href",
    "#/collection",
  );

  // Navigate to a create sub-route inside the same section: breadcrumbs drop, eyebrow stays accurate.
  act(() => {
    window.location.hash = "#/seeds?action=create";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  rerender(
    <PageFrame title="Seed lots" titleId="seeds-title" eyebrow="Collection" />,
  );
  expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
  expect(screen.getByText("Collection")).toBeInTheDocument();
});

test("PageFrame clips mobile h1 only, never dialog h2 or keepMobileTitle (UX-56)", () => {
  window.location.hash = "#/seeds";
  const { container: pageC } = render(
    <PageFrame title="Seed lots" titleId="seeds-title" eyebrow="Collection" />,
  );
  expect(pageC.querySelector("header")).toHaveClass(
    "page-frame__header--clip-mobile-title",
  );

  const { container: dialogC } = render(
    <PageFrame
      headerOnly
      headingLevel={2}
      title="Edit seed lot"
      titleId="edit-seed-title"
      eyebrow="Seed lot"
    />,
  );
  expect(dialogC.querySelector("header")).not.toHaveClass(
    "page-frame__header--clip-mobile-title",
  );

  const { container: keepC } = render(
    <PageFrame
      keepMobileTitle
      title="Very long ancestry title"
      titleId="long-title"
    />,
  );
  expect(keepC.querySelector("header")).not.toHaveClass(
    "page-frame__header--clip-mobile-title",
  );
});

test("record loading renders DetailLoading without a directory PageFrame h1 (Ruling 4)", () => {
  window.location.hash = "#/seeds/01a29280-0000-7000-8000-000000000001";
  const { container } = render(
    <section aria-labelledby="seeds-title">
      <span className="sr-only" id="seeds-title">
        Seed lots
      </span>
      <DetailLoading
        eyebrow="Seed lot"
        label="Loading seed lot…"
        parents={[
          { label: "Collection", href: "#/collection" },
          { label: "Seed lots", href: "#/seeds" },
        ]}
        className="seed-detail"
      />
    </section>,
  );
  // Directory title is not rendered as an h1 while a record is loading.
  expect(container.querySelectorAll("h1")).toHaveLength(0);
  expect(screen.getByRole("status")).toHaveTextContent("Loading seed lot…");
});
