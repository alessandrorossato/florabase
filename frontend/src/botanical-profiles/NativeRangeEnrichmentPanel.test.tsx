import type { ComponentProps } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { NativeRangeEnrichmentPanel } from "./NativeRangeEnrichmentPanel";

let auth: AuthContextValue;
function renderPanel(props: ComponentProps<typeof NativeRangeEnrichmentPanel>) {
  return render(
    <AuthContext.Provider value={auth}>
      <NativeRangeEnrichmentPanel {...props} />
    </AuthContext.Provider>,
  );
}
beforeEach(async () => {
  auth = (await acquireTestAuth({ csrfToken: "csrf" })).auth;
});
const identityId = "01900000-0000-7000-8000-000000000099";
const bo = "01900000-0000-7000-8000-000000000001";
const pe = "01900000-0000-7000-8000-000000000002";
const it = "01900000-0000-7000-8000-000000000003";
const taxon = {
  external_id: "100",
  name: "Fixture species",
  authorship: "A.Author",
  rank: "Species",
  status: "Accepted",
  accepted_id: "100",
  accepted_name: "Fixture species",
  powo_id: "",
  reviewed: "Y",
};
const second = { ...taxon, external_id: "102", accepted_id: "102" };
const source = {
  provider: "kew_wcvp",
  version: "16",
  archive_url: "https://sftp.kew.org/pub/data-repositories/WCVP/wcvp.zip",
  checksum: "a".repeat(64),
  license: "https://creativecommons.org/licenses/by/3.0/",
  citation: "Kew fixture citation",
  retrieved_at: "2026-10-09T00:00:00Z",
  coverage: "complete",
};
const link = {
  version: identityId,
  taxon,
  source,
  stale: false,
  confirmed_at: "2026-10-09T00:00:00Z",
};
const proposal = {
  id: identityId,
  created_at: "2026-10-09T00:00:00Z",
  applied_at: null,
  format_version: 1,
  link_version: identityId,
  identity_snapshot: {},
  destination_version: 3,
  current_ids: [it],
  source,
  taxon,
  retrieved_at: "2026-10-09T00:00:00Z",
  crosswalk_version: "reviewed-crosswalk-v1",
  choices: [
    {
      place_id: bo,
      name: "Bolivia",
      path: "South America → Bolivia",
      code: "BO",
      change: "ADD",
      assertions: ["1"],
    },
    {
      place_id: pe,
      name: "Peru",
      path: "South America → Peru",
      code: "PE",
      change: "ADD",
      assertions: ["2"],
    },
    {
      place_id: it,
      name: "Italy",
      path: "Europe → Italy",
      code: "IT",
      change: "CURRENT-ONLY",
      assertions: [],
    },
  ],
  assertions: [
    {
      assertion_id: "1",
      original: {
        area: "Bolivia",
        area_code_l3: "BOL",
        introduced: "0",
        extinct: "0",
        location_doubtful: "0",
        region_code_l2: "83",
      },
      status: "native",
      mapping: "equivalent",
      note: "Exact mapping",
      place_ids: [bo],
    },
    {
      assertion_id: "3",
      original: {
        area: "Bulgaria",
        area_code_l3: "BUL",
        introduced: "1",
        extinct: "0",
        location_doubtful: "0",
        region_code_l2: "13",
      },
      status: "introduced",
      mapping: "equivalent",
      note: "Context only",
      place_ids: [],
    },
    {
      assertion_id: "4",
      original: {
        area: "Italy",
        area_code_l3: "ITA",
        introduced: "0",
        extinct: "0",
        location_doubtful: "0",
        region_code_l2: "13",
      },
      status: "native",
      mapping: "partial",
      note: "Cannot round to Italy",
      place_ids: [],
    },
  ],
};
function requestUrl(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}
function requestBody(body: BodyInit | null | undefined): string {
  if (typeof body !== "string") throw new Error("Expected JSON request body");
  return body;
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(
  options: {
    available?: boolean;
    linked?: boolean;
    failure?: number;
    withdrawn?: boolean;
  } = {},
) {
  const applied = vi.fn();
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const path = requestUrl(input);
      if (path.endsWith("/source"))
        return Promise.resolve(
          json({
            available: options.available ?? true,
            source: options.available === false ? null : source,
            link: options.linked === false ? null : link,
            message: "Snapshot unavailable",
          }),
        );
      if (path.includes("/taxa?"))
        return Promise.resolve(
          json([
            { ...taxon, link_target: taxon },
            { ...taxon, external_id: "101", status: "Unplaced" },
            { ...second, link_target: second },
          ]),
        );
      if (path.endsWith("/link")) return Promise.resolve(json(link));
      if (path.endsWith("/proposals") && init?.method === "POST")
        return Promise.resolve(
          options.failure === 503
            ? json({ detail: {} }, 503)
            : json(proposal, 201),
        );
      if (path.endsWith("/proposals"))
        return Promise.resolve(
          json(
            options.withdrawn
              ? [
                  {
                    ...proposal,
                    choices: [
                      ...proposal.choices,
                      {
                        place_id: "cr",
                        name: "Costa Rica",
                        path: "Central America → Costa Rica",
                        code: "CR",
                        change: "ADD",
                        assertions: ["cos"],
                      },
                    ],
                  },
                ]
              : [],
          ),
        );
      if (path.endsWith("/apply"))
        return Promise.resolve(
          options.withdrawn && requestBody(init?.body).includes('"cr"')
            ? json({ detail: { code: "native_range_mapping_withdrawn" } }, 409)
            : options.failure === 409
              ? json({ detail: {} }, 409)
              : json({
                  proposal_id: identityId,
                  applied_at: "2026-10-09T01:00:00Z",
                  added: [bo],
                  kept: [it],
                  destination_version: 4,
                }),
        );
      throw new Error(`Unexpected request ${path}`);
    });
  renderPanel({ identityId, onApplied: applied });
  return { fetch, applied, user: userEvent.setup() };
}

test("opening a native range does not fetch or write provider state", () => {
  const { fetch } = setup();
  expect(fetch).not.toHaveBeenCalled();
});
test("exact taxon selection distinguishes duplicates and synonym and requires confirmation", async () => {
  const { fetch, user } = setup({ linked: false });
  await user.click(
    screen.getByRole("button", { name: "Check trusted source" }),
  );
  await user.type(
    await screen.findByLabelText(/WCVP scientific name/),
    "Fixture",
  );
  await user.click(screen.getByRole("button", { name: "Search WCVP taxa" }));
  const choices = await screen.findAllByRole("radio");
  expect(choices).toHaveLength(3);
  expect(choices[1]).toBeDisabled();
  await user.click(choices[2]);
  expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(
    false,
  );
  await user.click(screen.getByRole("button", { name: "Confirm this taxon" }));
  await screen.findByText(/Kew name confirmed/);
  // The places to review follow at once, without another button.
  expect(screen.getByRole("checkbox", { name: /ADD: Bolivia/ })).toBeChecked();
  const call = fetch.mock.calls.find(([, init]) => init?.method === "PUT");
  expect(JSON.parse(requestBody(call?.[1]?.body))).toEqual({
    external_id: "102",
    checksum: source.checksum,
  });
});
test("selective Apply is confirmed, keeps manual ranges and exposes source limitations", async () => {
  const { fetch, applied, user } = setup();
  await user.click(
    screen.getByRole("button", { name: "Check trusted source" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Retrieve source proposal" }),
  );
  await user.click(await screen.findByRole("checkbox", { name: /ADD: Peru/ }));
  expect(
    screen.getByRole("checkbox", { name: /CURRENT-ONLY: Italy/ }),
  ).toBeDisabled();
  await user.click(screen.getByText(/Original source evidence/));
  expect(screen.getByText(/Introduced — context only/)).toBeVisible();
  expect(screen.getByText(/UNMAPPED SOURCE/)).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Apply reviewed changes" }),
  );
  expect(
    fetch.mock.calls.some(([url]) => requestUrl(url).endsWith("/apply")),
  ).toBe(false);
  expect(
    screen.getByText(
      /Add 1 selected range. Keep the existing range. Remove none./,
    ),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Confirm Apply" }));
  await screen.findByText(/Applied 1 addition. Kept 1 existing range./);
  const call = fetch.mock.calls.find(([url]) =>
    requestUrl(url).endsWith("/apply"),
  );
  expect(JSON.parse(requestBody(call?.[1]?.body))).toEqual({
    selected_place_ids: [bo],
  });
  expect(applied).toHaveBeenCalledOnce();
});
test("stale Apply shows a focused conflict and does not refresh canonical ranges as success", async () => {
  const { applied, user } = setup({ failure: 409 });
  await user.click(
    screen.getByRole("button", { name: "Check trusted source" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Retrieve source proposal" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Apply reviewed changes" }),
  );
  await user.click(screen.getByRole("button", { name: "Confirm Apply" }));
  const error = await screen.findByRole("alert");
  await waitFor(() => {
    expect(error).toHaveFocus();
  });
  expect(error).toHaveTextContent(/changed/);
  expect(applied).not.toHaveBeenCalled();
});
test("withdrawn Costa Rica choice can be deselected and the safe subset retried", async () => {
  const { fetch, applied, user } = setup({ withdrawn: true });
  await user.click(
    screen.getByRole("button", { name: "Check trusted source" }),
  );
  await user.click(await screen.findByText(/Recent retained proposals/));
  await user.click(screen.getByRole("button", { name: /Review pending/ }));
  const costaRica = await screen.findByRole("checkbox", {
    name: /ADD: Costa Rica/,
  });
  const bolivia = screen.getByRole("checkbox", { name: /ADD: Bolivia/ });
  expect(costaRica).not.toBeChecked();
  expect(bolivia).not.toBeChecked();
  await user.click(costaRica);
  await user.click(bolivia);
  await user.click(
    screen.getByRole("button", { name: "Apply reviewed changes" }),
  );
  await user.click(screen.getByRole("button", { name: "Confirm Apply" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /Deselect Costa Rica and retry/,
  );
  expect(applied).not.toHaveBeenCalled();

  await user.click(costaRica);
  await user.click(
    screen.getByRole("button", { name: "Apply reviewed changes" }),
  );
  await user.click(screen.getByRole("button", { name: "Confirm Apply" }));
  await waitFor(() => {
    expect(applied).toHaveBeenCalledOnce();
  });
  const calls = fetch.mock.calls.filter(([url]) =>
    requestUrl(url).endsWith("/apply"),
  );
  expect(JSON.parse(requestBody(calls.at(-1)?.[1]?.body))).toEqual({
    selected_place_ids: [bo],
  });
});
test("source failure retains current workflow and gives retryable feedback", async () => {
  const { user, applied } = setup({ failure: 503 });
  await user.click(
    screen.getByRole("button", { name: "Check trusted source" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Retrieve source proposal" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /recorded ranges and previous evidence remain/,
  );
  expect(applied).not.toHaveBeenCalled();
});
test("missing snapshot does not prevent viewing recorded ranges", async () => {
  const { user } = setup({ available: false });
  await user.click(
    screen.getByRole("button", { name: "Check trusted source" }),
  );
  expect(
    await screen.findByText(/Recorded ranges remain usable/),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Search WCVP taxa" }),
  ).not.toBeInTheDocument();
});

test("defaults to v16 and requires an explicit choice and confirmation when switching to v15", async () => {
  const v15 = {
    ...source,
    version: "15",
    archive_url:
      "https://sftp.kew.org/pub/data-repositories/WCVP/Archive/wcvp_v15.zip",
    checksum: "b".repeat(64),
  };
  let currentLink = link;
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const url = new URL(requestUrl(input), "http://localhost");
      const selectedSource =
        url.searchParams.get("version") === "15" ? v15 : source;
      if (url.pathname.endsWith("/source"))
        return Promise.resolve(
          json({ available: true, source: selectedSource, link: currentLink }),
        );
      if (url.pathname.endsWith("/taxa")) {
        expect(url.searchParams.get("version")).toBe("15");
        return Promise.resolve(json([{ ...taxon, link_target: taxon }]));
      }
      if (url.pathname.endsWith("/link")) {
        expect(selectedSource.version).toBe("15");
        expect(JSON.parse(requestBody(init?.body))).toEqual({
          external_id: "100",
          checksum: v15.checksum,
        });
        currentLink = { ...link, source: v15 };
        return Promise.resolve(json(currentLink));
      }
      if (url.pathname.endsWith("/proposals"))
        return Promise.resolve(
          json(
            init?.method === "POST"
              ? { ...proposal, source: selectedSource }
              : [],
          ),
        );
      throw new Error(`Unexpected ${url.href}`);
    });
  const user = userEvent.setup();
  renderPanel({ identityId, onApplied: vi.fn() });
  await user.click(
    screen.getByRole("button", { name: "Check trusted source" }),
  );
  const selector = await screen.findByLabelText("WCVP source version");
  expect(selector).toHaveValue("16");
  expect(
    screen.getByRole("option", { name: "WCVP v16 (default)" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "WCVP v15" })).toBeInTheDocument();
  expect(
    new URL(requestUrl(fetch.mock.calls[0][0]), "http://localhost").search,
  ).toBe("");
  await screen.findByRole("button", { name: "Retrieve source proposal" });
  await user.selectOptions(selector, "15");
  await screen.findByText(/Kew WCVP v15 · source/);
  expect(
    screen.queryByRole("button", { name: "Retrieve source proposal" }),
  ).not.toBeInTheDocument();
  expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(
    false,
  );
  await user.type(screen.getByLabelText(/WCVP scientific name/), "Fixture");
  await user.click(screen.getByRole("button", { name: "Search WCVP taxa" }));
  await user.click(await screen.findByRole("radio"));
  expect(screen.getByText(/, WCVP v15 · 100/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Confirm this taxon" }));
  expect(await screen.findByText(/Frozen Kew WCVP v15/)).toBeInTheDocument();
  const writes = fetch.mock.calls.filter(
    ([, init]) => init?.method === "PUT" || init?.method === "POST",
  );
  expect(writes).toHaveLength(2);
  expect(writes.every(([url]) => requestUrl(url).endsWith("?version=15"))).toBe(
    true,
  );
});

test("missing default v16 keeps frozen v15 history inspectable without silent fallback", async () => {
  const v15Source = {
    ...source,
    version: "15",
    archive_url:
      "https://sftp.kew.org/pub/data-repositories/WCVP/Archive/wcvp_v15.zip",
  };
  const v15Link = { ...link, source: v15Source };
  const v15Proposal = {
    ...proposal,
    source: v15Source,
    applied_at: "2026-10-09T01:00:00Z",
  };
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = new URL(requestUrl(input), "http://localhost");
    if (url.pathname.endsWith("/source"))
      return Promise.resolve(
        json({
          available: false,
          source: null,
          link: v15Link,
          message: "Snapshot unavailable",
        }),
      );
    if (url.pathname.endsWith("/proposals"))
      return Promise.resolve(json([v15Proposal]));
    throw new Error(`Unexpected ${url.href}`);
  });
  const user = userEvent.setup();
  renderPanel({ identityId, onApplied: vi.fn() });
  await user.click(
    screen.getByRole("button", { name: "Check trusted source" }),
  );
  expect(screen.getByLabelText("WCVP source version")).toHaveValue("16");
  expect(
    new URL(requestUrl(fetch.mock.calls[0][0]), "http://localhost").search,
  ).toBe("");
  await screen.findByText(/Snapshot unavailable/);
  expect(screen.getByText(/Confirmed taxon:/)).toHaveTextContent("WCVP v15");
  await user.click(await screen.findByText(/Recent retained proposals/));
  await user.click(
    screen.getByRole("button", { name: /Fixture species.*Applied/ }),
  );
  expect(await screen.findByText(/Frozen Kew WCVP v15/)).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Apply reviewed changes" }),
  ).not.toBeInTheDocument();
});

test("preparing WCVP v16 source displays background preparation notice without manual operator prompt", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = new URL(requestUrl(input), "http://localhost");
    if (url.pathname.endsWith("/source"))
      return Promise.resolve(
        json({
          available: false,
          preparing: true,
          source: null,
          link: null,
          message: "Reference data is being prepared in the background.",
        }),
      );
    if (url.pathname.endsWith("/proposals")) return Promise.resolve(json([]));
    throw new Error(`Unexpected ${url.href}`);
  });
  const user = userEvent.setup();
  renderPanel({ identityId, onApplied: vi.fn() });
  await user.click(
    screen.getByRole("button", { name: "Check trusted source" }),
  );
  const notice = await screen.findByText(
    /Reference data is being prepared in the background/,
  );
  expect(notice).toBeVisible();
  expect(notice).toHaveTextContent(/Recorded ranges remain usable/);
  expect(notice).not.toHaveTextContent(/Ask your installation operator/);
});

function setupNames(
  taxa: unknown[],
  props: { scientificName: string },
  options: {
    linked?: boolean;
    hold?: Promise<unknown>;
    choices?: unknown[];
  } = {},
) {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const path = requestUrl(input);
      if (path.endsWith("/source"))
        return Promise.resolve(
          json({
            available: true,
            source,
            link: options.linked ? link : null,
          }),
        );
      if (path.includes("/taxa?"))
        return (options.hold ?? Promise.resolve()).then(() => json(taxa));
      if (path.endsWith("/link")) return Promise.resolve(json(link));
      if (path.endsWith("/proposals"))
        return Promise.resolve(
          json(
            init?.method === "POST"
              ? { ...proposal, choices: options.choices ?? proposal.choices }
              : [],
          ),
        );
      throw new Error(`Unexpected request ${path}`);
    });
  renderPanel({ identityId, startOpen: true, onApplied: vi.fn(), ...props });
  return { fetch, user: userEvent.setup() };
}

test("opens on the plant's name, searched, with its one accepted record chosen", async () => {
  const other = { ...taxon, external_id: "900", name: "Other species" };
  const { fetch } = setupNames(
    [
      { ...taxon, link_target: taxon },
      {
        ...taxon,
        external_id: "101",
        status: "Illegitimate",
        link_target: other,
      },
    ],
    { scientificName: "Fixture species" },
  );
  const choices = await screen.findAllByRole("radio");
  expect(screen.getByLabelText(/WCVP scientific name/)).toHaveValue(
    "Fixture species",
  );
  expect(choices[0]).toBeChecked();
  expect(choices[1]).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Confirm this taxon" }),
  ).toBeVisible();
  expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(
    false,
  );
});

test("a name that Kew does not accept links the accepted one", async () => {
  const accepted = { ...taxon, external_id: "900", name: "Other species" };
  const { fetch, user } = setupNames(
    [
      {
        ...taxon,
        external_id: "101",
        status: "Synonym",
        link_target: accepted,
      },
    ],
    { scientificName: "Fixture species" },
  );
  expect(await screen.findByRole("radio")).toBeChecked();
  expect(
    screen.getByText(/links the accepted name: Other species/),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Confirm this taxon" }));
  await screen.findByText(/Kew name confirmed/);
  const call = fetch.mock.calls.find(([, init]) => init?.method === "PUT");
  expect(JSON.parse(requestBody(call?.[1]?.body))).toMatchObject({
    external_id: "900",
  });
});

test("says what to do when no result can be linked", async () => {
  setupNames([{ ...taxon, status: "Unplaced", link_target: null }], {
    scientificName: "Fixture species",
  });
  expect(await screen.findByRole("radio")).toBeDisabled();
  expect(screen.getByText(/Nothing here can be linked/)).toBeVisible();
});

test("proposes Kew's hybrid spelling and says what was found", async () => {
  const hybrid = {
    ...taxon,
    name: "Citrus × limon",
    authorship: "(L.) Osbeck",
  };
  const other = { ...second, name: "Citrus limonia", authorship: "" };
  const { user } = setupNames(
    [
      { ...hybrid, link_target: hybrid },
      { ...other, link_target: other },
    ],
    { scientificName: "Citrus limon" },
  );
  expect((await screen.findAllByRole("radio"))[0]).toBeChecked();
  expect(
    screen.getByText("1 result. Chosen: Citrus × limon (L.) Osbeck"),
  ).toHaveAttribute("role", "status");
  expect(screen.getAllByRole("radio")).toHaveLength(1);
  await user.click(
    screen.getByRole("button", {
      name: "Show 1 name that starts the same way",
    }),
  );
  expect(screen.getAllByRole("radio")).toHaveLength(2);
  expect(screen.getByLabelText(/WCVP scientific name/)).toHaveFocus();
});

test("explains an accepted name of a rank that cannot be linked", async () => {
  setupNames([{ ...taxon, rank: "Genus", link_target: null }], {
    scientificName: "Fixture",
  });
  expect(await screen.findByText(/Only species, subspecies/)).toBeVisible();
});

test("an empty search also says what to do", async () => {
  setupNames([], { scientificName: "Fixture species" });
  expect(await screen.findByText(/Nothing here can be linked/)).toBeVisible();
});

test("does not search by itself when a name is already confirmed", async () => {
  const { fetch } = setupNames(
    [],
    { scientificName: "Fixture species" },
    { linked: true },
  );
  await screen.findByRole("button", { name: "Retrieve source proposal" });
  expect(
    fetch.mock.calls.some(([url]) => requestUrl(url).includes("/taxa?")),
  ).toBe(false);
});

test("what the owner types wins over a slower automatic search", async () => {
  let release: (value: unknown) => void = () => undefined;
  const hold = new Promise((resolve) => (release = resolve));
  const { fetch, user } = setupNames(
    [{ ...taxon, link_target: taxon }],
    { scientificName: "Fixture species" },
    { hold },
  );
  const field = await screen.findByLabelText(/WCVP scientific name/);
  await waitFor(() => {
    expect(
      fetch.mock.calls.some(([url]) => requestUrl(url).includes("/taxa?")),
    ).toBe(true);
  });
  await user.type(field, " two");
  release(null);
  await hold;
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(field).toHaveValue("Fixture species two");
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
});

test("a confirmed name without places says so and closes the search results", async () => {
  const { user } = setupNames(
    [{ ...taxon, link_target: taxon }],
    { scientificName: "Fixture species" },
    { choices: [] },
  );
  await user.click(
    await screen.findByRole("button", { name: "Confirm this taxon" }),
  );
  expect(
    await screen.findByText(/Kew gives no place to add here/),
  ).toBeVisible();
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
});

test("an older server without link targets still lets accepted names be chosen", async () => {
  const { fetch, user } = setupNames(
    [
      taxon,
      {
        ...taxon,
        external_id: "101",
        status: "Synonym",
        accepted_id: "900",
        accepted_name: "Other species",
      },
      { ...taxon, external_id: "102", accepted_id: "102", rank: "Genus" },
    ],
    { scientificName: "Fixture species" },
  );
  const choices = await screen.findAllByRole("radio");
  expect(choices[0]).toBeChecked();
  expect(choices[1]).toBeDisabled();
  expect(choices[2]).toBeDisabled();
  expect(
    screen.getByText(/Search for its accepted name: Other species/),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Confirm this taxon" }));
  await screen.findByText(/Kew name confirmed/);
  const call = fetch.mock.calls.find(([, init]) => init?.method === "PUT");
  expect(JSON.parse(requestBody(call?.[1]?.body))).toMatchObject({
    external_id: "100",
  });
});
