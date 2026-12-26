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

async function openManager(
  first: RangeArea = ukraine,
  options: {
    others?: RangeArea[];
    failOn?: string;
    recorded?: string;
    stillOpen?: RangeArea[];
  } = {},
) {
  const { auth } = await acquireTestAuth({
    session: {
      user_id: "owner-1",
      display_name: "Owner",
      canonical_origin: "http://localhost:15174",
    },
    csrfToken: "csrf-token",
  });
  const listed = [first, ...(options.others ?? [])];
  let areas = listed;
  const writes: unknown[] = [];
  const stored: unknown[] = [];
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
      areas = options.stillOpen ?? [];
      const id = (body as { geographic_place_id: string }).geographic_place_id;
      status =
        id === options.failOn ? 503 : id === options.recorded ? 409 : 201;
      const name = listed
        .flatMap((area) => area.countries)
        .find((item) => item.place_id === id)?.name;
      answer = {
        geographic_place_id: id,
        geographic_place_name: name,
        geographic_place_path: `Europe / ${String(name)}`,
        coverage: null,
        source_areas: [],
      };
      if (status !== 503) stored.push(answer);
    } else if (path === `${base}/profile/native-ranges`) {
      answer = stored;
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
  await screen.findByRole("heading", {
    name: `Areas to place (${String(listed.length)})`,
  });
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

test("an area stays until Done, so more of its countries can be added", async () => {
  const { user, writes } = await openManager({
    key: "YUG",
    name: "NW. Balkan Pen.",
    countries: [
      { place_id: "hr", name: "Croatia" },
      { place_id: "rs", name: "Serbia" },
      { place_id: "si", name: "Slovenia" },
    ],
    recorded: [],
    accepted: false,
  });
  await user.click(screen.getByRole("button", { name: "Add Croatia" }));
  expect(await screen.findByText("Already recorded: Croatia")).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "Areas to place (1)" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Add Croatia" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Add Serbia" }));
  expect(
    await screen.findByText("Already recorded: Croatia, Serbia"),
  ).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Done with NW. Balkan Pen." }),
  );
  expect(
    screen.queryByRole("button", { name: "Add Slovenia" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "Areas to place (0)" }),
  ).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent(
    "NW. Balkan Pen. is done.",
  );
  expect(screen.getByRole("status")).toHaveFocus();
  expect(writes).toEqual([
    { geographic_place_id: "hr" },
    { geographic_place_id: "rs" },
  ]);
});

const balkans: RangeArea = {
  key: "YUG",
  name: "NW. Balkan Pen.",
  countries: [
    { place_id: "hr", name: "Croatia" },
    { place_id: "rs", name: "Serbia" },
  ],
  recorded: [],
  accepted: false,
};

test("all countries of one area are added with one press", async () => {
  const { user, writes } = await openManager(balkans);
  await user.click(
    screen.getByRole("button", { name: "Add all of NW. Balkan Pen." }),
  );
  expect(await screen.findByText("Europe / Croatia")).toBeVisible();
  expect(screen.getByText("Europe / Serbia")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Croatia, Serbia were added to the native range.",
  );
  await screen.findByRole("heading", { name: "Areas to place (0)" });
  expect(writes).toEqual([
    { geographic_place_id: "hr" },
    { geographic_place_id: "rs" },
  ]);
});

test("the countries of every area are added once each", async () => {
  const { user, writes } = await openManager(balkans, {
    others: [
      ukraine,
      { ...ukraine, key: "X", name: "X", countries: balkans.countries },
    ],
  });
  await user.click(
    screen.getByRole("button", {
      name: "Add all countries of these areas (3)",
    }),
  );
  await screen.findByRole("heading", { name: "Areas to place (0)" });
  expect(writes).toHaveLength(3);
});

test("a failure keeps what was already added and says so", async () => {
  const { user } = await openManager(balkans, { failOn: "rs" });
  await user.click(
    screen.getByRole("button", { name: "Add all of NW. Balkan Pen." }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(/could not save/);
  expect(screen.getByText("Europe / Croatia")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Croatia was added");
  expect(screen.getByRole("button", { name: "Add Serbia" })).toBeEnabled();
});

test("a renamed plant starts the Kew name search again with the new name", async () => {
  const { auth } = await acquireTestAuth({ csrfToken: "csrf-token" });
  const searches: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = new URL(
      input instanceof Request ? input.url : input.toString(),
      "http://localhost",
    );
    let answer: unknown = [];
    if (url.pathname.endsWith("/source"))
      answer = {
        available: true,
        preparing: false,
        link: null,
        source: {
          version: "16",
          archive_url: "https://example.org/wcvp.zip",
          license: "https://example.org/license",
          citation: "Kew",
          checksum: "a",
          coverage: "complete",
          retrieved_at: "2026-10-09T00:00:00Z",
        },
      };
    if (url.pathname.endsWith("/taxa"))
      searches.push(url.searchParams.get("q") ?? "");
    return Promise.resolve(
      new Response(JSON.stringify(answer), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  const manager = (name: string) => (
    <AuthContext.Provider value={auth}>
      <BotanicalNativeRangeManager
        identityId="id-1"
        scientificName={name}
        reviewWcvp
      />
    </AuthContext.Provider>
  );
  const { rerender } = render(manager("Old name"));
  const field = () => screen.findByLabelText(/WCVP scientific name/);
  expect(await field()).toHaveValue("Old name");
  await userEvent.setup().type(await field(), " typed");
  rerender(manager("New name"));
  await waitFor(async () => {
    expect(await field()).toHaveValue("New name");
  });
  await waitFor(() => {
    expect(searches).toContain("New name");
  });
});

test("a country recorded meanwhile does not stop the others", async () => {
  const { user, writes } = await openManager(balkans, { recorded: "hr" });
  await user.click(
    screen.getByRole("button", { name: "Add all of NW. Balkan Pen." }),
  );
  expect(await screen.findByText("Europe / Croatia")).toBeVisible();
  expect(screen.getByText("Europe / Serbia")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(writes).toHaveLength(2);
});

test("the button for every area leaves out an area already answered", async () => {
  const caucasus: RangeArea = {
    ...balkans,
    key: "TCS",
    name: "Transcaucasus",
    countries: [
      { place_id: "am", name: "Armenia" },
      { place_id: "ge", name: "Georgia" },
    ],
  };
  const { user, writes } = await openManager(balkans, {
    others: [ukraine, caucasus],
    stillOpen: [ukraine, caucasus],
  });
  await user.click(screen.getByRole("button", { name: "Add Croatia" }));
  // Serbia can still be added by itself, but it is no longer part of the general button.
  await user.click(
    await screen.findByRole("button", {
      name: "Add all countries of these areas (3)",
    }),
  );
  await waitFor(() => {
    expect(writes).toHaveLength(4);
  });
  expect(writes).not.toContainEqual({ geographic_place_id: "rs" });
  expect(
    await screen.findByRole("button", { name: "Add Serbia" }),
  ).toBeVisible();
});
