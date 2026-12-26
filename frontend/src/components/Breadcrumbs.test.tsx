import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Breadcrumbs } from "./Breadcrumbs";
import { workspaceBreadcrumbs } from "./breadcrumbPaths";
afterEach(cleanup);
test.each([
  ["Seeds", "Collection", "#/seeds?q=keep"],
  ["Sowings", "Collection", "#/sowings"],
  ["Plants", "Collection", "#/plants?type=group"],
  ["Harvests", "Collection", "#/harvests"],
  ["Locations", "Collection", "#/locations"],
  ["Journal", "Activity", "#/events"],
  ["History", "Activity", "#/history"],
  ["Schedule", "Activity", "#/schedule"],
  ["Botanical identities", "Explore", "#/identities"],
  ["Taxonomy", "Explore", "#/taxonomy"],
  ["Media", "Explore", "#/media"],
  ["Suppliers", "Collection", "#/suppliers"],
  ["Orders", "Collection", "#/orders"],
  ["Acquisitions", "Collection", "#/acquisitions"],
  ["Spending", "Collection", "#/sourcing"],
  ["Settings", "Application", "#/settings"],
  ["Labels", "Tools", "#/labels"],
  ["Import / Export", "Tools", "#/import-export"],
])(
  "%s uses a group and current page; only a workspace with a home links its group",
  (title, group, hash) => {
    const items = workspaceBreadcrumbs(title, group, hash);
    if (!items) throw new Error("Expected workspace breadcrumb");
    render(<Breadcrumbs items={items} />);
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    const links = within(nav).queryAllByRole("link");
    if (["Application", "Tools"].includes(group)) expect(links).toHaveLength(0);
    else {
      expect(links).toHaveLength(1);
      expect(links[0]).toHaveAccessibleName(group);
      expect(links[0]).toHaveAttribute("href", `#/${group.toLowerCase()}`);
    }
    expect(
      within(nav)
        .getAllByRole("listitem")
        .map((i) => i.textContent),
    ).toEqual([group, title]);
    expect(within(nav).getAllByRole("listitem")[1]).toHaveAttribute(
      "aria-current",
      "page",
    );
  },
);
test("Dashboard, record and create tasks own their hierarchy rather than duplicating a workspace path", () => {
  expect(
    workspaceBreadcrumbs("Dashboard", "Overview", "#/dashboard"),
  ).toBeNull();
  expect(
    workspaceBreadcrumbs("Seeds", "Collection", "#/seeds/exact-id?tab=photos"),
  ).toBeNull();
  expect(
    workspaceBreadcrumbs("Seeds", "Collection", "#/seeds?action=create"),
  ).toBeNull();
});
test("detail group labels do not pretend Dashboard is their landing and exact parent URLs stay unchanged", () => {
  render(
    <Breadcrumbs
      items={[
        { label: "Collection", href: "#/dashboard" },
        { label: "Seeds", href: "#/seeds?q=retained&scope=historical" },
        { label: "Original packet" },
      ]}
    />,
  );
  expect(
    screen.queryByRole("link", { name: "Collection" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Seeds" })).toHaveAttribute(
    "href",
    "#/seeds?q=retained&scope=historical",
  );
});
test("the existing identity detail breadcrumb gains its actual Explore group without changing exact links", () => {
  render(
    <Breadcrumbs
      items={[
        { label: "Botanical identities", href: "#/identities?q=Ocimum" },
        { label: "Ocimum basilicum" },
      ]}
    />,
  );
  expect(
    screen.getByRole("navigation", { name: "Breadcrumb" }),
  ).toHaveTextContent("ExploreBotanical identitiesOcimum basilicum");
  expect(screen.getByRole("link")).toHaveAttribute(
    "href",
    "#/identities?q=Ocimum",
  );
});
