import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PageHeader } from "../components/ReferenceUI";
import { RecordHeader } from "../components/detail";
import { WorkbenchShell } from "./WorkbenchShell";

vi.mock("./useSavedViewLinks", () => ({
  useSavedViewLinks: () => [],
}));

afterEach(() => {
  cleanup();
});

describe("Heading contract (R1): exactly one h1 per routed page, shell brand is not a heading", () => {
  function renderInShell(
    section: "dashboard" | "plants" | "seeds",
    hash: string,
    content: React.ReactNode,
  ) {
    return render(
      <WorkbenchShell
        section={section}
        hash={hash}
        signedInAs="tester"
        signingOut={false}
        onSignOut={vi.fn()}
        onNavigate={vi.fn()}
      >
        <main>{content}</main>
      </WorkbenchShell>,
    );
  }

  it("home route renders exactly one h1 and shell brand is not a heading", () => {
    renderInShell(
      "dashboard",
      "#/dashboard",
      <PageHeader title="Today" titleId="today-title" eyebrow="Overview" />,
    );
    const h1s = screen.getAllByRole("heading", { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent("Today");
    expect(
      screen.queryByRole("heading", { name: "Florabase" }),
    ).not.toBeInTheDocument();
  });

  it("list route renders exactly one h1", () => {
    renderInShell(
      "plants",
      "#/plants",
      <PageHeader
        title="Plants"
        titleId="plants-title"
        eyebrow="Collection"
        directory
      />,
    );
    const h1s = screen.getAllByRole("heading", { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent("Plants");
  });

  it("detail route renders exactly one h1", () => {
    renderInShell(
      "seeds",
      "#/seeds/s1",
      <RecordHeader kindLabel="Seed lot" title="Golden mix packet j0024" />,
    );
    const h1s = screen.getAllByRole("heading", { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent("Golden mix packet j0024");
  });
});
