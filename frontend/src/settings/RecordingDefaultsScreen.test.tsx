import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { RecordingDefaultsScreen } from "./RecordingDefaultsScreen";

const settingsPath = "/api/v1/application-settings";
const previewPath = "/api/v1/acquisitions/accession-preview";
let auth: AuthContextValue;
let settings: Record<string, unknown>;
let puts: Record<string, unknown>[];
/** Answers the next PUT instead of saving it. */
let refusal: Response | null;
let failReads: boolean;

beforeEach(async () => {
  auth = (await acquireTestAuth({ csrfToken: "csrf-test" })).auth;
  settings = {
    public_qr_base_url: "https://flora.example",
    default_label_preset: "small",
    accession_template: "{year}-{seq:04}",
    default_currency: null,
  };
  puts = [];
  refusal = null;
  failReads = false;
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        if (refusal) return Promise.resolve(refusal);
        const value = JSON.parse(init.body as string) as typeof settings;
        puts.push(value);
        settings = value;
      } else if (failReads)
        return Promise.resolve(new Response(null, { status: 503 }));
      if (path === settingsPath)
        return Promise.resolve(Response.json(settings));
      if (path === previewPath)
        return Promise.resolve(
          Response.json({
            next_accession_number: settings.accession_template
              ? "2026-0042"
              : null,
          }),
        );
      return Promise.resolve(new Response(null, { status: 404 }));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = () =>
  render(
    <AuthContext.Provider value={auth}>
      <RecordingDefaultsScreen />
    </AuthContext.Provider>,
  );
const currency = () =>
  screen.findByRole("combobox", { name: "Default currency" });
const template = () =>
  screen.findByRole("textbox", { name: "Accession number template" });
const save = (name: string) =>
  screen.getByRole("button", { name: `Save ${name}` });

test("both defaults say they apply to this server", async () => {
  show();
  expect(await currency()).toHaveValue("");
  expect(
    within(await currency())
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["None", "EUR", "USD", "GBP", "CHF", "Other…"]);
  expect(screen.getAllByText("This server")).toHaveLength(4);
  expect(screen.getByText("Next number: 2026-0042")).toBeVisible();
});

test("Activity group saves schedule Done default and growing season months", async () => {
  settings.schedule_done_records_journal = true;
  settings.growing_season_months = [3, 4, 5, 6, 7, 8, 9, 10];
  const user = userEvent.setup();
  show();
  const toggle = await screen.findByRole("checkbox", {
    name: /Log in Journal on Done/i,
  });
  expect(toggle).toBeChecked();
  await user.click(toggle);
  expect(await screen.findByText("Done behaviour saved.")).toBeVisible();
  expect(puts[0]).toMatchObject({ schedule_done_records_journal: false });

  const novChip = screen.getByRole("button", { name: "Nov" });
  expect(novChip).toHaveAttribute("aria-pressed", "false");
  await user.click(novChip);
  await user.click(save("growing season"));
  expect(await screen.findByText("Growing season saved.")).toBeVisible();
  expect(puts[1]).toMatchObject({
    growing_season_months: [3, 4, 5, 6, 7, 8, 9, 10, 11],
  });
});

test("a common currency is saved without touching the other settings", async () => {
  const user = userEvent.setup();
  show();
  await user.selectOptions(await currency(), "CHF");
  expect(puts).toEqual([]);
  await user.click(save("default currency"));
  expect(await screen.findByText("Default currency saved.")).toBeVisible();
  expect(puts).toEqual([
    {
      public_qr_base_url: "https://flora.example",
      default_label_preset: "small",
      accession_template: "{year}-{seq:04}",
      default_currency: "CHF",
    },
  ]);
  await user.selectOptions(await currency(), "None");
  await user.click(save("default currency"));
  await waitFor(() => {
    expect(puts[1]).toMatchObject({ default_currency: null });
  });
});

test("another currency needs three letters and is then offered by name", async () => {
  const user = userEvent.setup();
  show();
  await user.selectOptions(await currency(), "Other…");
  const code = screen.getByRole("textbox", { name: "Currency code" });
  await user.type(code, "s1");
  await user.click(save("default currency"));
  expect(screen.getByRole("alert")).toHaveTextContent(/three capital letters/);
  expect(code).toHaveAttribute("aria-invalid", "true");
  expect(code).toHaveAccessibleDescription(/three capital letters/);
  expect(code).toHaveFocus();
  expect(puts).toEqual([]);

  await user.clear(code);
  await user.type(code, "sek");
  await user.click(save("default currency"));
  await screen.findByText("Default currency saved.");
  expect(puts[0]).toMatchObject({ default_currency: "SEK" });
  expect(await currency()).toHaveValue("SEK");
  expect(screen.queryByRole("textbox", { name: "Currency code" })).toBeNull();
});

test("the template shows an example while it changes and the next number once saved", async () => {
  const user = userEvent.setup();
  show();
  const field = await template();
  await user.clear(field);
  expect(
    screen.getByText("No template: numbers are typed by hand."),
  ).toBeVisible();
  await user.type(field, "FB{{year}/{{seq:03}");
  expect(
    screen.getByText(`Example: FB${String(new Date().getFullYear())}/001`),
  ).toBeVisible();
  await user.click(save("accession number template"));
  expect(
    await screen.findByText(
      "Accession number template saved. Next number: 2026-0042",
    ),
  ).toBeVisible();
  expect(puts[0]).toMatchObject({
    accession_template: "FB{year}/{seq:03}",
    default_label_preset: "small",
  });
});

test("a refused template keeps the text and explains the rules", async () => {
  const user = userEvent.setup();
  show();
  const field = await template();
  await user.clear(field);
  await user.type(field, "{{seq}{{seq}");
  refusal = Response.json({ detail: [] }, { status: 422 });
  await user.click(save("accession number template"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/^Use one {seq}/);
  expect(field).toHaveValue("{seq}{seq}");
  expect(field).toHaveAttribute("aria-invalid", "true");

  refusal = Response.json({ detail: "Forbidden" }, { status: 403 });
  await user.click(save("accession number template"));
  await waitFor(() => {
    expect(screen.getByRole("alert")).toHaveTextContent(/^Only the owner/);
  });
});

test("a failed read can be retried", async () => {
  const user = userEvent.setup();
  failReads = true;
  show();
  await screen.findByText("Could not load the recording defaults.");
  failReads = false;
  await user.click(screen.getByRole("button", { name: /again|retry/i }));
  expect(await currency()).toBeVisible();
});

test("the read-only demo cannot change them", async () => {
  auth = (await acquireTestAuth({ session: { demo_readonly: true } })).auth;
  show();
  expect(await currency()).toBeDisabled();
  expect(await template()).toBeDisabled();
  expect(
    screen.getByRole("checkbox", { name: /Log in Journal on Done/i }),
  ).toBeDisabled();
  expect(screen.queryByRole("button", { name: /^Save /i })).toBeNull();
  for (const chip of screen.getAllByRole("button")) {
    expect(chip).toBeDisabled();
  }
});
