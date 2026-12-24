import { answerDiscard, clickOutside } from "../test/discard";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { BotanicalIdentityFilter } from "../harvests/BotanicalIdentityFilter";
import { AnnouncerProvider } from "../components/announcer/AnnouncerProvider";
import { setRecordRoute } from "../components/recordNavigation";
import { SavedViews } from "./SavedViews";
import * as api from "./api";
import { defaultViewHash } from "./state";
import { useDirectoryView } from "./useDirectoryView";

const id = "01900000-0000-7000-8000-000000000001";
let auth: AuthContextValue;
beforeEach(async () => {
  auth = (
    await acquireTestAuth({ session: { user_id: id }, csrfToken: "csrf" })
  ).auth;
});
function view(overrides: Partial<api.SavedView> = {}): api.SavedView {
  return {
    id,
    name: "Basil view",
    surface: "seed_lots",
    state_version: 1,
    state: { q: "basil", lifecycle: "history" },
    created_at: "2026-10-06T10:00:00Z",
    updated_at: "2026-10-06T10:00:00Z",
    compatibility: "supported",
    ...overrides,
  };
}
function wrap(content: ReactNode) {
  return render(
    <AuthContext.Provider value={auth}>
      <AnnouncerProvider>{content}</AnnouncerProvider>
    </AuthContext.Provider>,
  );
}
function Directory() {
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(false);
  const state = useDirectoryView("seed_lots", () => {
    setPage(0);
    setSelected(false);
  });
  return (
    <>
      <label>
        Search seeds
        <input
          value={state.state.q}
          onChange={(event) => {
            state.update("q", event.currentTarget.value);
          }}
        />
      </label>
      <button
        onClick={() => {
          state.update("lifecycle", "history");
        }}
      >
        History
      </button>
      <button
        onClick={() => {
          state.replace({
            q: "",
            lifecycle: "active",
            identity_id: "",
            sort: "",
          });
        }}
      >
        Clear filters
      </button>
      <button
        onClick={() => {
          setPage(80);
          setSelected(true);
        }}
      >
        Next page and select
      </button>
      <p>
        Offset {page} · {selected ? "Selected" : "No selection"}
      </p>
      <SavedViews surface="seed_lots" state={state.savedState} />
    </>
  );
}
beforeEach(() => {
  window.history.replaceState(null, "", "#/seeds");
  vi.spyOn(api, "listSavedViews").mockResolvedValue([]);
  vi.spyOn(api, "createSavedView").mockResolvedValue(view());
  vi.spyOn(api, "updateSavedView").mockResolvedValue(view());
  vi.spyOn(api, "deleteSavedView").mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const tabs = () =>
  screen.getByRole("navigation", { name: "Saved views: Seed lots" });
const openActions = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole("button", { name: "View actions" }));
};

test("without views and filters there is no row; filters alone offer Save as view", async () => {
  const user = userEvent.setup();
  wrap(<Directory />);
  await waitFor(() => {
    expect(api.listSavedViews).toHaveBeenCalled();
  });
  expect(screen.queryByRole("navigation")).toBeNull();
  await user.type(
    screen.getByRole("textbox", { name: "Search seeds" }),
    "basil",
  );
  expect(
    within(tabs()).getByRole("link", { name: "Active seed lots" }),
  ).not.toHaveAttribute("aria-current");
  await user.click(screen.getByRole("button", { name: "Save as view" }));
  const dialog = screen.getByRole("dialog", { name: "Save as view" });
  expect(within(dialog).getByLabelText("View name")).toHaveFocus();
  await user.click(
    within(dialog).getByRole("button", { name: "Save as view" }),
  );
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "Enter a name",
  );
  await user.type(within(dialog).getByLabelText("View name"), "Basil view");
  const saved = view({ state: { q: "basil" } });
  vi.mocked(api.createSavedView).mockResolvedValue(saved);
  vi.mocked(api.listSavedViews).mockResolvedValue([saved]);
  await user.click(
    within(dialog).getByRole("button", { name: "Save as view" }),
  );
  expect(api.createSavedView).toHaveBeenCalledWith(
    {
      name: "Basil view",
      surface: "seed_lots",
      state_version: 1,
      state: { q: "basil" },
    },
    "csrf",
    auth.capability,
  );
  const link = await screen.findByRole("link", { name: "Basil view" });
  expect(link).toHaveAttribute("aria-current", "true");
  // The button that opened the dialog is gone, so focus goes to the new view.
  expect(link).toHaveFocus();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save as view" })).toBeNull();
  expect(await screen.findByText("View saved.")).toBeInTheDocument();
});

test("conflict feedback stays in focused dialog and Escape returns focus", async () => {
  const user = userEvent.setup();
  window.history.replaceState(null, "", "#/seeds?q=basil");
  vi.mocked(api.createSavedView).mockRejectedValue(
    new ApiError(409, null, { detail: "conflict" }),
  );
  wrap(<Directory />);
  const trigger = screen.getByRole("button", { name: "Save as view" });
  await user.click(trigger);
  const dialog = screen.getByRole("dialog");
  await user.type(within(dialog).getByLabelText("View name"), "Basil view");
  await user.click(
    within(dialog).getByRole("button", { name: "Save as view" }),
  );
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "already exists",
  );
  await user.keyboard("{Escape}");
  await answerDiscard(user, "keep");
  clickOutside(dialog);
  await answerDiscard(user, "discard");
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  clickOutside(screen.getByRole("dialog"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("opening uses normal canonical URL, resets page and selection, refresh/history restore filters", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listSavedViews).mockResolvedValue([view()]);
  const rendered = wrap(<Directory />);
  await user.click(
    screen.getByRole("button", { name: "Next page and select" }),
  );
  const link = await screen.findByRole("link", { name: "Basil view" });
  expect(
    within(tabs()).getByRole("link", { name: "Active seed lots" }),
  ).toHaveAttribute("aria-current", "true");
  await user.click(link);
  expect(window.location.hash).toBe("#/seeds?q=basil&lifecycle=history");
  expect(screen.getByRole("textbox", { name: "Search seeds" })).toHaveValue(
    "basil",
  );
  expect(screen.getByText("Offset 0 · No selection")).toBeVisible();
  expect(link).toHaveAttribute("aria-current", "true");
  expect(api.updateSavedView).not.toHaveBeenCalled();
  rendered.unmount();
  wrap(<Directory />); // Browser refresh re-enters the ordinary parser.
  expect(screen.getByRole("textbox", { name: "Search seeds" })).toHaveValue(
    "basil",
  );
  act(() => {
    window.history.back();
  });
  await waitFor(() => {
    expect(screen.getByRole("textbox", { name: "Search seeds" })).toHaveValue(
      "",
    );
  });
  act(() => {
    window.history.forward();
  });
  await waitFor(() => {
    expect(screen.getByRole("textbox", { name: "Search seeds" })).toHaveValue(
      "basil",
    );
  });
});

test("the view in use stays the subject of the menu while its filters change", async () => {
  const user = userEvent.setup();
  window.history.replaceState(null, "", "#/seeds?q=basil&lifecycle=history");
  vi.mocked(api.listSavedViews).mockResolvedValue([view()]);
  wrap(<Directory />);
  expect(
    await screen.findByRole("link", { name: "Basil view" }),
  ).toHaveAttribute("aria-current", "true");
  await openActions(user);
  expect(screen.queryByRole("button", { name: /^Update/ })).toBeNull();
  await user.keyboard("{Escape}");
  await user.clear(screen.getByRole("textbox", { name: "Search seeds" }));
  await user.type(
    screen.getByRole("textbox", { name: "Search seeds" }),
    "mint",
  );
  expect(api.updateSavedView).not.toHaveBeenCalled();
  expect(screen.getByRole("link", { name: "Basil view" })).not.toHaveAttribute(
    "aria-current",
  );
  await openActions(user);
  await user.click(screen.getByRole("button", { name: "Rename “Basil view”" }));
  let dialog = screen.getByRole("dialog");
  expect(within(dialog).getByLabelText("View name")).toHaveValue("Basil view");
  await user.clear(within(dialog).getByLabelText("View name"));
  await user.type(within(dialog).getByLabelText("View name"), "Fresh mint");
  const renamed = view({ name: "Fresh mint" });
  vi.mocked(api.updateSavedView).mockResolvedValue(renamed);
  vi.mocked(api.listSavedViews).mockResolvedValue([renamed]);
  await user.click(
    within(dialog).getByRole("button", { name: "Rename Saved View" }),
  );
  await waitFor(() => {
    expect(api.updateSavedView).toHaveBeenCalledWith(
      id,
      { name: "Fresh mint" },
      "csrf",
      auth.capability,
    );
  });
  await screen.findByRole("link", { name: "Fresh mint" });
  await openActions(user);
  await user.click(
    screen.getByRole("button", {
      name: "Update “Fresh mint” with current filters",
    }),
  );
  dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText(/Replace the saved filters/)).toBeVisible();
  await user.click(
    within(dialog).getByRole("button", { name: "Update Saved View" }),
  );
  await waitFor(() => {
    expect(api.updateSavedView).toHaveBeenCalledWith(
      id,
      { state_version: 1, state: { q: "mint", lifecycle: "history" } },
      "csrf",
      auth.capability,
    );
  });
});

test("Manage views lists a view this version cannot open; delete asks and keeps records", async () => {
  const user = userEvent.setup();
  vi.mocked(api.listSavedViews).mockResolvedValue([
    view({ state_version: 9, compatibility: "unsupported_version" }),
  ]);
  wrap(<Directory />);
  await openActions(user);
  expect(screen.queryByRole("link", { name: "Basil view" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Manage views" }));
  await user.click(
    await screen.findByRole("button", { name: "Open Basil view" }),
  );
  expect(
    screen.getByText(/unsupported or incompatible saved state/),
  ).toBeVisible();
  expect(window.location.hash).toBe("#/seeds");
  await user.click(screen.getByRole("button", { name: "Delete Basil view" }));
  expect(api.deleteSavedView).not.toHaveBeenCalled();
  const dialog = screen.getByRole("dialog", { name: "Delete Saved View" });
  expect(
    within(dialog).getByText(/Collection and reference items are kept/),
  ).toBeVisible();
  vi.mocked(api.listSavedViews).mockResolvedValue([]);
  await user.click(
    within(dialog).getByRole("button", { name: "Delete Saved View" }),
  );
  expect(await screen.findByText(/No Saved Views yet/)).toBeVisible();
  expect(api.deleteSavedView).toHaveBeenCalledWith(id, "csrf", auth.capability);
  expect(
    screen.queryByRole("button", { name: "Open Basil view" }),
  ).not.toBeInTheDocument();
});

test("Global Search has no default entry, because without a search it is Today", async () => {
  window.history.replaceState(null, "", "#/dashboard?q=leaf");
  vi.mocked(api.listSavedViews).mockResolvedValue([
    view({ surface: "global_search", name: "Leaves", state: { q: "leaf" } }),
  ]);
  wrap(<SavedViews surface="global_search" state={{ q: "leaf" }} />);
  const link = await screen.findByRole("link", { name: "Leaves" });
  expect(link).toHaveAttribute("aria-current", "true");
  expect(screen.getAllByRole("link")).toEqual([link]);
});

test("each default entry opens its own list, not an overview page", () => {
  expect(defaultViewHash("geography")).toBe("#/geography/places");
  expect(defaultViewHash("stored_material")).toBe(
    "#/harvests?tab=stored-material",
  );
  expect(defaultViewHash("global_search")).toBe("#/dashboard");
});

test("stale exact identity remains visible and clearable", () => {
  wrap(<BotanicalIdentityFilter choices={[]} value={id} onChange={vi.fn()} />);
  expect(
    screen.getByRole("combobox", { name: "Botanical identity" }),
  ).toHaveValue(`Unavailable botanical identity · ${id}`);
  expect(
    screen.getByRole("button", { name: "Clear botanical identity filter" }),
  ).toBeVisible();
});

test("every page of views is read, and a failed load can be retried", async () => {
  const user = userEvent.setup();
  const first = Array.from({ length: 100 }, (_, index) =>
    view({
      id: `01900000-0000-7000-8000-${String(index).padStart(12, "0")}`,
      name: `View ${String(index)}`,
      state: { q: `q${String(index)}` },
    }),
  );
  vi.mocked(api.listSavedViews)
    .mockRejectedValueOnce(new Error("Temporary failure"))
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce([
      view({ id: "01900000-0000-7000-8000-000000000100", name: "Last view" }),
    ]);
  wrap(<Directory />);
  await user.click(
    await screen.findByRole("button", { name: "Retry Saved Views" }),
  );
  expect(await screen.findByRole("link", { name: "Last view" })).toBeVisible();
  expect(screen.getByRole("link", { name: "View 0" })).toBeInTheDocument();
  expect(api.listSavedViews).toHaveBeenNthCalledWith(
    3,
    "seed_lots",
    auth.capability,
    expect.any(AbortSignal),
    100,
  );
});

test("detail return preserves directory filters, task state, and refreshable URL", async () => {
  const user = userEvent.setup();
  window.history.replaceState(null, "", "#/seeds?q=basil&lifecycle=history");
  const rendered = wrap(<Directory />);
  await user.click(
    screen.getByRole("button", { name: "Next page and select" }),
  );
  act(() => {
    setRecordRoute(`#/seeds/${id}`);
  });
  act(() => {
    setRecordRoute("#/seeds", true);
  });
  expect(window.location.hash).toBe("#/seeds?q=basil&lifecycle=history");
  expect(screen.getByText("Offset 80 · Selected")).toBeVisible();
  rendered.unmount();
  wrap(<Directory />);
  expect(screen.getByRole("textbox", { name: "Search seeds" })).toHaveValue(
    "basil",
  );
});

test("a read-only demo opens views but offers no editing", async () => {
  vi.mocked(api.listSavedViews).mockResolvedValue([view()]);
  if (auth.state.status !== "authenticated") throw new Error("signed out");
  render(
    <AuthContext.Provider
      value={{
        ...auth,
        state: {
          ...auth.state,
          session: { ...auth.state.session, demo_readonly: true },
        },
      }}
    >
      <SavedViews surface="seed_lots" state={{ q: "mint" }} />
    </AuthContext.Provider>,
  );
  expect(await screen.findByRole("link", { name: "Basil view" })).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
});

test("logout-failed blocks SavedViews CSRF mutations and suspends background reads", async () => {
  vi.mocked(api.listSavedViews).mockResolvedValue([view()]);
  const createSpy = vi.spyOn(api, "createSavedView");
  const updateSpy = vi.spyOn(api, "updateSavedView");
  const deleteSpy = vi.spyOn(api, "deleteSavedView");
  const logoutFailedAuth: AuthContextValue = {
    ...auth,
    state: {
      status: "logout-failed",
      session: {
        user_id: id,
        login_name: "owner",
        display_name: "Owner",
        owner: true,
        canonical_origin: "http://localhost:15174",
        demo_readonly: false,
      },
      csrfToken: "stale-logout-csrf",
      message: "Sign out failed.",
    },
  };
  render(
    <AuthContext.Provider value={logoutFailedAuth}>
      <SavedViews surface="seed_lots" state={{ q: "basil" }} />
    </AuthContext.Provider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  // While sign-out has failed, nothing is read and no control can change a view.
  expect(screen.queryByRole("button", { name: "Save as view" })).toBeNull();
  expect(screen.queryByRole("button", { name: "View actions" })).toBeNull();
  expect(api.listSavedViews).not.toHaveBeenCalled();
  expect(createSpy).not.toHaveBeenCalled();
  expect(updateSpy).not.toHaveBeenCalled();
  expect(deleteSpy).not.toHaveBeenCalled();
});
