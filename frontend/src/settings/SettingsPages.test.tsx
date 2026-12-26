import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AppearanceSettings } from "../appearance/AppearanceSettings";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { AutomaticSourcesPanel } from "../enrichment-sources/AutomaticSourcesPanel";
import { CommandPalette } from "../shell/CommandPalette";
import {
  allDestinations,
  visibleWorkspace,
  workspaceOf,
  workspaces,
  type Section,
} from "../shell/navigation";
import { WorkbenchShell } from "../shell/WorkbenchShell";
import { acquireTestAuth } from "../test/auth";
import { expectHeadingOrder } from "../test/headings";
import { AboutScreen } from "./AboutScreen";
import { CommonNamesLanguagePanel } from "./CommonNamesLanguagePanel";
import { LabelSettingsScreen } from "./LabelSettingsScreen";
import { MediaSettingsScreen } from "./MediaSettingsScreen";
import { SettingsOverview } from "./SettingsOverview";

const native = vi.hoisted(() => vi.fn(() => false));
vi.mock("../mobile/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../mobile/runtime")>()),
  isNativeShell: native,
}));

let auth: AuthContextValue;
let answers: Record<string, unknown>;
let puts: unknown[];
beforeEach(async () => {
  auth = (await acquireTestAuth()).auth;
  puts = [];
  answers = {
    "/api/v1/application-settings": {
      public_qr_base_url: "https://flora.example",
      default_label_preset: "small",
    },
    "/api/v1/enrichment-sources": [
      { key: "wfo", kind: "local", enabled: true, availability: "available" },
    ],
    "/api/v1/enrichment-sources/online": {
      enabled: false,
      languages: ["en"],
    },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = (
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.pathname
            : input.url
      ).split("?", 1)[0];
      if (init?.method === "PUT" && typeof init.body === "string") {
        const value: unknown = JSON.parse(init.body);
        puts.push(value);
        answers[path] = value;
      }
      return Promise.resolve(
        path in answers
          ? Response.json(answers[path])
          : new Response(null, { status: 404 }),
      );
    }),
  );
});
afterEach(() => {
  cleanup();
  native.mockReturnValue(false);
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

/** Acquiring a session ends the previous one, so only demo tests call this. */
async function openDemo() {
  auth = (await acquireTestAuth({ session: { demo_readonly: true } })).auth;
}
const show = (element: ReactElement) =>
  render(<AuthContext.Provider value={auth}>{element}</AuthContext.Provider>);

/** The row of a setting, found from its visible label. */
function row(label: string) {
  const element = screen
    .getByText(label, { selector: ".setting-row__label" })
    .closest<HTMLElement>(".setting-row");
  if (!element) throw new Error(`No row for ${label}`);
  return within(element);
}

const groups = [
  ["Account", ["Account"]],
  ["Appearance", ["Appearance"]],
  ["Data and media", ["Photo storage", "Recording defaults"]],
  ["Printing and labels", ["QR destination"]],
  ["Import and export", ["Import / Export"]],
  ["Sources and help", ["Data sources", "Help", "About"]],
] as const;
const demoGroups = [groups[1], groups[5]];

function overviewGroups() {
  return screen.getAllByRole("heading", { level: 2 }).map((heading) => [
    heading.textContent,
    within(screen.getByRole("region", { name: heading.textContent }))
      .getAllByRole("link")
      .map((link) => link.textContent),
  ]);
}

test("the overview lists every Settings page in its group", () => {
  show(<SettingsOverview />);
  expect(
    screen.getByRole("heading", { level: 1, name: "Settings" }),
  ).toBeVisible();
  expectHeadingOrder();
  expect(overviewGroups()).toEqual(groups);
  expect(screen.getByRole("link", { name: "Appearance" })).toHaveAttribute(
    "href",
    "#/settings",
  );
  expect(screen.getByRole("link", { name: "Photo storage" })).toHaveAttribute(
    "href",
    "#/media-settings",
  );
  expect(fetch).not.toHaveBeenCalled();
});

test("on a tablet the overview starts with You and this app, which holds sign out", () => {
  window.matchMedia = vi.fn(
    (query: string) =>
      ({ matches: query.includes("min-width: 48.01rem") }) as MediaQueryList,
  );
  show(<SettingsOverview />);
  const first = screen.getAllByRole("link")[0];
  expect(first).toHaveAttribute("href", "#/you");
  expect(first).toHaveTextContent(/^You and this app/);
  expect(overviewGroups()).toEqual(groups);
});

test("the demo overview leaves out hidden pages and shows no empty group", async () => {
  await openDemo();
  show(<SettingsOverview />);
  expect(overviewGroups()).toEqual(demoGroups);
});

function shell(section: Section, hash: string, demoReadOnly = false) {
  show(
    <WorkbenchShell
      section={section}
      hash={hash}
      signedInAs="Owner"
      signingOut={false}
      demoReadOnly={demoReadOnly}
      onSignOut={vi.fn()}
      onNavigate={vi.fn()}
    >
      <main />
    </WorkbenchShell>,
  );
  return within(screen.getByRole("navigation", { name: "Primary navigation" }));
}

test.each([
  [false, groups],
  [true, demoGroups],
])(
  "the side panel shows the same groups (demo: %s)",
  async (readOnly, expected) => {
    if (readOnly) await openDemo();
    const nav = shell("settings", "#/settings", readOnly);
    const lists = nav.getAllByRole("list").slice(1);
    expect(
      lists.map((list) => [
        list.getAttribute("aria-label"),
        within(list)
          .getAllByRole("link")
          .map((link) => link.textContent),
      ]),
    ).toEqual(expected);
    expect(nav.getByRole("link", { name: "Overview" })).toBeVisible();
  },
);

test("every page marks exactly one item of its side panel", () => {
  for (const workspace of workspaces)
    for (const item of workspace.destinations) {
      const nav = shell(item.section, `#/${item.section}`);
      expect(
        nav
          .getAllByRole("link")
          .filter((link) => link.getAttribute("aria-current") === "page")
          .map((link) => link.textContent),
      ).toEqual([item.label]);
      cleanup();
    }
});

test("label printing belongs to Collection", () => {
  expect(workspaceOf("labels").id).toBe("collection");
  expect(workspaceOf("label-settings").id).toBe("settings");
});

test.each([false, true])(
  "the command palette shows no name twice (demo: %s)",
  async (readOnly) => {
    if (readOnly) await openDemo();
    show(<CommandPalette onClose={vi.fn()} onNavigate={vi.fn()} />);
    const names = screen
      .getAllByRole("option")
      .map((option) => option.querySelector(".wb-palette__label")?.textContent);
    expect(names).toContain("Print labels");
    expect(names).toContain("Settings overview");
    expect(names.includes("Photo storage")).toBe(!readOnly);
    expect(names.includes("Recording defaults")).toBe(!readOnly);
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  },
);

test("the demo filter only touches hidden sections", () => {
  const hidden = allDestinations()
    .map((item) => item.href)
    .filter(
      (href) => !allDestinations(true).some((item) => item.href === href),
    );
  expect(hidden).toEqual([
    "#/account",
    "#/media-settings",
    "#/recording-defaults",
    "#/label-settings",
    "#/import-export",
  ]);
  for (const workspace of workspaces)
    expect(visibleWorkspace(workspace, false)).toBe(workspace);
});

test.each([
  [false, "This browser"],
  [true, "This device"],
])("values in local storage say where they apply (app: %s)", (app, scope) => {
  native.mockReturnValue(app);
  show(
    <>
      <AppearanceSettings />
      <MediaSettingsScreen />
      <AboutScreen />
    </>,
  );
  for (const label of [
    "Colour palette",
    "Light or dark",
    "Photo size when taking or adding photos",
    'Show "What\'s new" after updates',
  ])
    expect(row(label).getByText(scope)).toBeVisible();
  expect(document.querySelectorAll(".setting-row")).toHaveLength(4);
  // The scope is also part of what assistive technology reads with the control.
  expect(
    screen.getByRole("combobox", {
      name: "Photo size when taking or adding photos",
    }),
  ).toHaveAccessibleDescription(new RegExp(`Applies to: ${scope}$`));
});

test("server settings say This server on every row", async () => {
  show(
    <>
      <AutomaticSourcesPanel readOnly={false} />
      <CommonNamesLanguagePanel />
    </>,
  );
  await screen.findByRole("checkbox", { name: /WFO/ });
  const rows = document.querySelectorAll<HTMLElement>(".setting-row");
  expect(rows).toHaveLength(4);
  for (const element of rows)
    expect(within(element).getByText("This server")).toBeVisible();
});

test("the QR destination is read, edited and saved for the whole server", async () => {
  const user = userEvent.setup();
  show(<LabelSettingsScreen />);
  expect(await screen.findByText("https://flora.example")).toBeVisible();
  expect(row("Public address").getByText("This server")).toBeVisible();
  expect(screen.getByRole("link", { name: "Print labels" })).toHaveAttribute(
    "href",
    "#/labels",
  );
  await user.click(screen.getByRole("button", { name: "Edit QR destination" }));
  const field = screen.getByRole("textbox", { name: "Public / QR base URL" });
  await user.clear(field);
  await user.type(field, "https://new.example");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("https://new.example")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("QR destination saved.");
  // The label size saved with it is kept.
  expect(puts).toEqual([
    {
      public_qr_base_url: "https://new.example",
      default_label_preset: "small",
    },
  ]);
});

test("a missing QR destination says so, and a failed read can be retried", async () => {
  const user = userEvent.setup();
  const saved = answers["/api/v1/application-settings"] as object;
  delete answers["/api/v1/application-settings"];
  show(<LabelSettingsScreen />);
  await screen.findByText("Could not load the QR destination.");
  answers["/api/v1/application-settings"] = {
    ...saved,
    public_qr_base_url: null,
  };
  await user.click(screen.getByRole("button", { name: /again|retry/i }));
  expect(await screen.findByText(/^Not set\./)).toBeVisible();
});

test("the demo can read the QR destination but not edit it", async () => {
  await openDemo();
  show(<LabelSettingsScreen />);
  await screen.findByText("https://flora.example");
  expect(screen.queryByRole("button")).toBeNull();
});
