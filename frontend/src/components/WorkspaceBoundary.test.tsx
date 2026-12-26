import { cleanup, render, screen } from "@testing-library/react";
import { lazy, Suspense } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { WorkspaceBoundary } from "./WorkspaceBoundary";
import { loadWorkspaceChunk } from "./workspaceChunk";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test.each([
  new TypeError("Failed to fetch dynamically imported module"),
  // The page's style sheet, when the server went away.
  new Error("Unable to preload CSS for /assets/SettingsPage.css"),
])(
  "failed chunk loading ($message) leaves a recovery action and the application shell usable",
  async (cause) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const FailedWorkspace = lazy(() =>
      loadWorkspaceChunk(() => Promise.reject(cause)),
    );
    const { rerender } = render(
      <>
        <button>Sign out</button>
        <WorkspaceBoundary key="failed">
          <Suspense fallback={<p>Loading workspace…</p>}>
            <FailedWorkspace />
          </Suspense>
        </WorkspaceBoundary>
      </>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Florabase could not load this workspace.",
    );
    expect(screen.getByRole("button", { name: "Sign out" })).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Reload and try again" }),
    ).toBeEnabled();
    rerender(
      <>
        <button>Sign out</button>
        <WorkspaceBoundary key="other-route">
          <h2>Another workspace</h2>
        </WorkspaceBoundary>
      </>,
    );
    expect(
      screen.getByRole("heading", { name: "Another workspace" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  },
);

test("ordinary workspace render errors continue to surface", () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  function BrokenWorkspace(): never {
    throw new Error("Ordinary component failure");
  }

  expect(() =>
    render(
      <WorkspaceBoundary>
        <BrokenWorkspace />
      </WorkspaceBoundary>,
    ),
  ).toThrow("Ordinary component failure");
});

test("workspace module evaluation errors are not presented as download failures", async () => {
  const moduleError = new TypeError("Cannot read properties of undefined");
  await expect(
    loadWorkspaceChunk(() => Promise.reject(moduleError)),
  ).rejects.toBe(moduleError);
});

// Code under mobile/ ships inside the Android app, so it is never downloaded.
test("every lazily downloaded part of the interface can be tried again", () => {
  const sources = import.meta.glob<string>("../**/*.tsx", {
    query: "?raw",
    import: "default",
    eager: true,
  });
  const unprotected = Object.entries(sources)
    .filter(([path]) => !path.includes(".test."))
    .flatMap(([path, source]) =>
      [...source.matchAll(/\blazy\(([\s\S]{0,60})/g)]
        .filter(([, start]) => !/loadWorkspaceChunk|\/mobile\//.test(start))
        .map(() => path),
    );
  expect(unprotected).toEqual([]);
});
