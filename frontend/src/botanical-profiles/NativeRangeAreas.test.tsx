import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

import { AuthContext } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { BotanicalNativeRangeManager } from "./BotanicalNativeRangeManager";
import type { RangeArea } from "./enrichment-api";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const base = "/api/v1/botanical-identities/id-1";
const ukraine: RangeArea = {
  key: "UKR",
  name: "Ukraine",
  countries: [{ place_id: "md", name: "Moldova" }],
  recorded: ["Ukraine (country)"],
  accepted: false,
};

async function openManager() {
  const { auth } = await acquireTestAuth({
    session: {
      user_id: "owner-1",
      display_name: "Owner",
      canonical_origin: "http://localhost:15174",
    },
    csrfToken: "csrf-token",
  });
  let areas = [ukraine];
  const writes: unknown[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path = input instanceof Request ? input.url : input.toString();
    const body: unknown =
      typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    if (body) writes.push(body);
    let answer: unknown = [];
    let status = 200;
    if (path === `${base}/native-range-enrichment/areas`) {
      if (init?.method === "PUT")
        areas = [
          { ...ukraine, accepted: (body as { accepted: boolean }).accepted },
        ];
      answer = areas;
    } else if (path === `${base}/native-range-enrichment/source`) {
      answer = { available: false, preparing: false };
    } else if (
      path === `${base}/profile/native-ranges` &&
      init?.method === "POST"
    ) {
      areas = [];
      status = 201;
      answer = {
        geographic_place_id: "md",
        geographic_place_name: "Moldova",
        geographic_place_path: "Europe / Moldova",
        coverage: null,
        source_areas: [],
      };
    }
    return Promise.resolve(
      new Response(JSON.stringify(answer), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  render(
    <AuthContext.Provider value={auth}>
      <BotanicalNativeRangeManager identityId="id-1" />
    </AuthContext.Provider>,
  );
  await screen.findByRole("heading", { name: "Areas to place (1)" });
  return { user: userEvent.setup(), writes };
}

test("an area can be left as it is, and opened again", async () => {
  const { user, writes } = await openManager();
  await user.click(
    screen.getByRole("button", { name: "Leave Ukraine as it is" }),
  );
  await waitFor(() => {
    expect(screen.getByRole("status")).toHaveFocus();
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "The recorded range did not change.",
  );
  expect(
    screen.getByRole("heading", { name: "Areas to place (0)" }),
  ).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Undo: open Ukraine again" }),
  );
  expect(
    await screen.findByRole("heading", { name: "Areas to place (1)" }),
  ).toBeVisible();
  expect(writes).toEqual([
    { key: "UKR", accepted: true },
    { key: "UKR", accepted: false },
  ]);
});

test("a country is added from the area and closes it", async () => {
  const { user, writes } = await openManager();
  await user.click(screen.getByRole("button", { name: "Add Moldova" }));
  expect(await screen.findByText("Europe / Moldova")).toBeVisible();
  await waitFor(() => {
    expect(
      screen.getByRole("heading", { name: "Areas to place (0)" }),
    ).toBeVisible();
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "Moldova was added to the native range.",
  );
  expect(screen.getByRole("status")).toHaveFocus();
  expect(writes).toEqual([{ geographic_place_id: "md" }]);
});

test("a slow list answer does not undo a later choice", async () => {
  const { user } = await openManager();
  const answer = vi.mocked(globalThis.fetch).getMockImplementation();
  if (!answer) throw new Error("fetch is not mocked");
  let release: (() => void) | undefined;
  vi.mocked(globalThis.fetch).mockImplementation((input, init) => {
    const path = input instanceof Request ? input.url : input.toString();
    if (path.endsWith("/areas") && init?.method !== "PUT")
      return new Promise((resolve) => {
        release = () => {
          resolve(
            new Response(JSON.stringify([ukraine]), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          );
        };
      });
    return answer(input, init);
  });
  await user.click(screen.getByRole("button", { name: "Add Moldova" }));
  await waitFor(() => {
    expect(release).toBeDefined();
  });
  await user.click(
    screen.getByRole("button", { name: "Leave Ukraine as it is" }),
  );
  await screen.findByRole("heading", { name: "Areas to place (0)" });
  await act(async () => {
    release?.();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(
    screen.getByRole("heading", { name: "Areas to place (0)" }),
  ).toBeVisible();
});
