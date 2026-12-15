import { useLayoutEffect } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const { plantMounts, seenProps } = vi.hoisted(() => ({
  plantMounts: vi.fn(),
  seenProps: [] as {
    initialId?: string;
    initialTypeFilter?: string;
    startCreating?: boolean;
  }[],
}));

vi.mock("./plants/PlantScreen", () => ({
  PlantScreen: function MockPlantScreen(props: {
    initialId?: string;
    initialTypeFilter?: string;
    startCreating?: boolean;
  }) {
    // Count in the commit itself: a passive effect can run after the heading is already visible.
    useLayoutEffect(() => {
      plantMounts();
    }, []);
    seenProps.push({
      initialId: props.initialId,
      initialTypeFilter: props.initialTypeFilter,
      startCreating: props.startCreating,
    });
    return (
      <section>
        <h1>Plants workspace</h1>
        <p data-testid="plant-route-state">
          {`id:${props.initialId ?? "none"}|type:${props.initialTypeFilter ?? "all"}|create:${String(Boolean(props.startCreating))}`}
        </p>
        <a href="#/plants?action=create&kind=plant">New plant link</a>
      </section>
    );
  },
}));

import { App } from "./App";
import { openSection } from "./test/navigation";

function mockAuthenticatedFetch() {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (url.endsWith("/auth/session")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            user_id: "01900000-0000-7000-8000-000000000001",
            login_name: "owner",
            display_name: "Owner",
            owner: true,
            canonical_origin: "http://localhost:5173",
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    if (url.endsWith("/auth/csrf")) {
      return Promise.resolve(
        new Response(JSON.stringify({ csrf_token: "test-token" }), {
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.includes("/api/v1/search")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            query: "Hoya",
            total: 1,
            offset: 0,
            limit: 5,
            groups: [
              {
                kind: "plant",
                total: 1,
                items: [
                  {
                    kind: "plant",
                    id: "plant-b",
                    title: "Hoya bella",
                    context: "Hoya bella",
                    href: "#/plants/plant-b",
                  },
                ],
              },
            ],
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ status: "ok" }), {
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  plantMounts.mockClear();
  seenProps.length = 0;
  window.history.replaceState(null, "", "/");
});

describe("KPI-NO-REMOUNT-001: same-section navigation preserves workspace mount", () => {
  it("delivers updated route props without remounting the workspace, scrolls to top, and keeps Back and collectionPageParent intact", async () => {
    mockAuthenticatedFetch();
    const scrollToSpy = vi
      .spyOn(window, "scrollTo")
      .mockImplementation(() => undefined);
    Object.defineProperty(window, "scrollY", {
      value: 240,
      configurable: true,
    });

    window.history.replaceState(null, "", "/#/plants/plant-a");
    render(<App />);

    // The direct route boots the shell and a lazy workspace, as in App.test.tsx openGeography().
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    await screen.findByRole(
      "heading",
      { name: "Plants workspace" },
      { timeout: 5000 },
    );
    expect(screen.getByTestId("plant-route-state")).toHaveTextContent(
      "id:plant-a|type:all|create:false",
    );
    expect(plantMounts).toHaveBeenCalledTimes(1);

    const user = userEvent.setup();

    // Same-section navigation via shell nav ("Plants") updates route without remounting.
    await openSection(user, "Plants");
    await waitFor(() => {
      expect(screen.getByTestId("plant-route-state")).toHaveTextContent(
        "id:none|type:all|create:false",
      );
    });
    expect(plantMounts).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);

    // Same-section navigation to a record via hashchange updates initialId without remounting.
    window.history.pushState(null, "", "#/plants/plant-b");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await waitFor(() => {
      expect(screen.getByTestId("plant-route-state")).toHaveTextContent(
        "id:plant-b|type:all|create:false",
      );
    });
    expect(plantMounts).toHaveBeenCalledTimes(1);

    // Same-section filter update applies without remounting.
    window.history.pushState(null, "", "#/plants?type=group");
    window.dispatchEvent(
      new PopStateEvent("popstate", { state: { resetDirectory: true } }),
    );
    await waitFor(() => {
      expect(screen.getByTestId("plant-route-state")).toHaveTextContent(
        "id:none|type:group|create:false",
      );
    });
    expect(plantMounts).toHaveBeenCalledTimes(1);

    // Same-section creation link keeps collectionPageParent and does not remount.
    await user.click(screen.getByRole("link", { name: "New plant link" }));
    await waitFor(() => {
      expect(screen.getByTestId("plant-route-state")).toHaveTextContent(
        "id:none|type:all|create:true",
      );
    });
    expect(window.history.state).toMatchObject({
      collectionPageParent: "#/plants",
    });
    expect(plantMounts).toHaveBeenCalledTimes(1);

    // Same-section command palette navigation opens the record without remounting.
    await user.click(
      screen.getAllByRole("button", { name: "Search and commands" })[0],
    );
    const paletteInput = await screen.findByRole("combobox");
    await user.type(paletteInput, "Hoya");
    const hoyaOption = await screen.findByRole("option", {
      name: /Hoya bella/i,
    });
    await user.click(hoyaOption);
    await waitFor(() => {
      expect(screen.getByTestId("plant-route-state")).toHaveTextContent(
        "id:plant-b|type:all|create:false",
      );
    });
    expect(plantMounts).toHaveBeenCalledTimes(1);

    // Browser Back updates the route without remounting.
    window.history.back();
    await waitFor(() => {
      expect(screen.getByTestId("plant-route-state")).toHaveTextContent(
        "id:none|type:all|create:true",
      );
    });
    expect(plantMounts).toHaveBeenCalledTimes(1);
  });
});
