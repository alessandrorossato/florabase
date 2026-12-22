import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const gates = vi.hoisted(() => {
  const gate = () => {
    let release: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      pending,
      release: () => {
        release();
      },
    };
  };
  return { seeds: gate(), labels: gate() };
});

vi.mock("./collection/DashboardScreen", () => ({
  DashboardScreen: () => <h2>Dashboard workspace</h2>,
}));
vi.mock("./seed-lots/SeedLotScreen", async () => {
  await gates.seeds.pending;
  return { SeedLotScreen: () => <h2>Seeds workspace</h2> };
});
vi.mock("./labels/LabelsScreen", async () => {
  await gates.labels.pending;
  return { LabelsScreen: () => <h2>Labels workspace</h2> };
});
vi.mock("./sowings/SowingScreen", async () => {
  const { WorkspaceChunkLoadError } =
    await import("./components/workspaceChunk");
  return {
    SowingScreen: () => {
      throw new WorkspaceChunkLoadError(new TypeError("Failed to fetch"));
    },
  };
});

import { App } from "./App";
import { openSection } from "./test/navigation";

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const path =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const body = path.endsWith("/auth/session")
      ? {
          user_id: "01900000-0000-7000-8000-000000000001",
          login_name: "owner",
          owner: true,
          canonical_origin: "http://localhost:5173",
        }
      : path.endsWith("/auth/csrf")
        ? { csrf_token: "test-token" }
        : { status: "ok" };
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

const dashboard = () =>
  screen.findByRole(
    "heading",
    { name: "Dashboard workspace" },
    { timeout: 10_000 },
  );

test("an unresolved chunk of the first page shows a compact placeholder and one h1", async () => {
  window.history.replaceState(null, "", "/#/labels");
  render(<App />);
  const loading = (
    await screen.findByText("Loading workspace…", {}, { timeout: 10_000 })
  ).closest("[role='status']");
  expect(loading).toHaveClass("workspace-route-loading");
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  await act(async () => {
    gates.labels.release();
    await gates.labels.pending;
  });
  expect(
    await screen.findByRole("heading", { name: "Labels workspace" }),
  ).toBeInTheDocument();
  expect(screen.queryByText("Loading workspace…")).toBeNull();
});

test("a change of section keeps the page on screen until the next one can be drawn", async () => {
  window.history.replaceState(null, "", "/#/collection");
  render(<App />);
  await screen.findByRole(
    "heading",
    { level: 1, name: "Collection" },
    { timeout: 10_000 },
  );
  await openSection(userEvent.setup(), "Seeds");
  expect(window.location.hash).toBe("#/seeds");
  expect(
    screen.getByRole("heading", { level: 1, name: "Collection" }),
  ).toBeInTheDocument();
  expect(screen.queryByText("Loading workspace…")).toBeNull();
  // The navigation already marks the section that was chosen.
  expect(
    within(
      screen.getByRole("navigation", { name: "Primary navigation" }),
    ).getByRole("link", { name: "Seeds" }),
  ).toHaveAttribute("aria-current", "page");
  // The page that is leaving takes no more input.
  const main = document.getElementById("main-content");
  expect(main).toHaveAttribute("inert");
  expect(main).toHaveAttribute("aria-busy", "true");

  await act(async () => {
    gates.seeds.release();
    await gates.seeds.pending;
  });
  expect(
    await screen.findByRole("heading", { name: "Seeds workspace" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { level: 1, name: "Collection" }),
  ).toBeNull();
  expect(main).not.toHaveAttribute("inert");
  expect(main).not.toHaveAttribute("aria-busy");
});

test("a page whose code cannot be downloaded shows its error in place, and leaving it resets the error", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  window.history.replaceState(null, "", "/#/dashboard");
  render(<App />);
  await dashboard();
  const user = userEvent.setup();
  await openSection(user, "Sowings");
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Dashboard workspace" }),
  ).toBeNull();
  await openSection(user, "Today");
  await dashboard();
  expect(screen.queryByRole("alert")).toBeNull();
});
