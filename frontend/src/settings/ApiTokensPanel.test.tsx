import { AnnouncerProvider } from "../components/announcer/AnnouncerProvider";
import {
  cleanup,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

import { App } from "../App";

const session = {
  user_id: "01900000-0000-7000-8000-000000000001",
  login_name: "owner",
  owner: true,
  display_name: "Owner",
  canonical_origin: "https://florabase.example",
};
const existing = {
  id: "01900000-0000-7000-8000-000000000031",
  name: "Nightly backup",
  scope: "read",
  token_hint: "fbt_ab12",
  created_at: "2026-12-01T10:00:00Z",
  expires_at: "2027-03-01T10:00:00Z",
  last_used_at: null,
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function pathname(input: RequestInfo | URL) {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.pathname
      : input.url;
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

test("Account lists API tokens, shows a new secret once, warns about never, and revokes", async () => {
  window.history.replaceState(null, "", "#/account");
  let tokens: unknown[] = [existing];
  const created: { body?: unknown } = {};
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path = pathname(input);
    if (path.endsWith("/session")) return Promise.resolve(json(session));
    if (path.endsWith("/csrf"))
      return Promise.resolve(json({ csrf_token: "csrf-web" }));
    if (path.endsWith("/auth/tokens") && init?.method === "POST") {
      expect(new Headers(init.headers).get("X-CSRF-Token")).toBe("csrf-web");
      created.body = JSON.parse(init.body as string);
      const item = {
        ...existing,
        id: "01900000-0000-7000-8000-000000000032",
        name: "Importer",
        scope: "read_write",
        token_hint: "fbt_zz99",
        expires_at: null,
      };
      tokens = [item, existing];
      return Promise.resolve(
        json({ ...item, token: "fbt_zz99-the-only-copy" }, 201),
      );
    }
    if (path.endsWith("/auth/tokens"))
      return Promise.resolve(json({ items: tokens }));
    if (path.includes("/auth/tokens/") && init?.method === "DELETE") {
      expect(new Headers(init.headers).get("X-CSRF-Token")).toBe("csrf-web");
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (path.endsWith("/device-sessions"))
      return Promise.resolve(json({ items: [] }));
    return Promise.resolve(json([]));
  });

  const user = userEvent.setup();
  render(<App />, { wrapper: AnnouncerProvider });
  const panel = (
    await screen.findByRole("heading", { name: "API tokens" })
  ).closest("section");
  if (!(panel instanceof HTMLElement)) throw new Error("API tokens panel");
  const scoped = within(panel);
  expect(await scoped.findByText("Nightly backup")).toBeVisible();
  expect(scoped.getByText(/Never used/)).toBeVisible();

  await user.click(scoped.getByRole("button", { name: "Create token" }));
  expect(
    scoped.getByText(
      "Give the token a name, such as the script that will use it.",
    ),
  ).toBeVisible();

  await user.type(scoped.getByLabelText(/Name/), "Importer");
  await user.selectOptions(scoped.getByLabelText("Access"), "read_write");
  await user.selectOptions(scoped.getByLabelText("Expires after"), "never");
  expect(scoped.getByText(/keeps working until you revoke it/)).toBeVisible();
  await user.click(scoped.getByRole("button", { name: "Create token" }));

  expect(created.body).toEqual({
    name: "Importer",
    scope: "read_write",
    expires_in_days: null,
  });
  expect(
    await scoped.findByDisplayValue("fbt_zz99-the-only-copy"),
  ).toBeVisible();
  expect(
    scoped.getByText("Copy this token now. It will not be shown again."),
  ).toBeVisible();
  await user.click(scoped.getByRole("button", { name: "Done" }));
  expect(
    scoped.queryByDisplayValue("fbt_zz99-the-only-copy"),
  ).not.toBeInTheDocument();
  expect((await scoped.findAllByText(/Never expires/)).length).toBeGreaterThan(
    0,
  );

  await user.click(
    scoped.getByRole("button", { name: "Revoke Nightly backup" }),
  );
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: "Revoke" }));
  expect(await scoped.findByText('Revoked "Nightly backup".')).toBeVisible();
  await waitFor(() => {
    expect(document.querySelector("[data-announcer]")).toHaveTextContent(
      'Revoked "Nightly backup".',
    );
  });
  expect(scoped.queryByText("Nightly backup")).not.toBeInTheDocument();
});
