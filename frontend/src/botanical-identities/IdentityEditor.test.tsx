import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import {
  addBotanicalNativeRange,
  getBotanicalProfile,
  listBotanicalNativeRanges,
} from "../botanical-profiles/api";
import { expectInvalidField } from "../components/form/formTestHelpers";
import { listGeographicPlaces } from "../geographic-places/api";
import { acquireTestAuth } from "../test/auth";
import {
  getBotanicalIdentityCover,
  updateBotanicalIdentity,
  type BotanicalIdentityResponse,
} from "./api";
import { IdentityEditor } from "./IdentityEditor";

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  updateBotanicalIdentity: vi.fn(),
  getBotanicalIdentityCover: vi.fn(),
}));
vi.mock("../botanical-profiles/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../botanical-profiles/api")>()),
  addBotanicalNativeRange: vi.fn(),
  getBotanicalProfile: vi.fn(),
  getWcvpProfileEnrichment: vi.fn(() => Promise.resolve(null)),
  listBotanicalNativeRanges: vi.fn(),
}));
vi.mock("../botanical-profiles/NativeRangeEnrichmentPanel", () => ({
  NativeRangeEnrichmentPanel: () => null,
}));
vi.mock("../geographic-places/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../geographic-places/api")>()),
  listGeographicPlaces: vi.fn(),
}));

let auth: AuthContextValue;
beforeEach(async () => {
  auth = (await acquireTestAuth({ csrfToken: "csrf" })).auth;
  vi.mocked(getBotanicalIdentityCover).mockResolvedValue(null);
  vi.mocked(getBotanicalProfile).mockResolvedValue({
    description: "Aromatic herb.",
  } as Awaited<ReturnType<typeof getBotanicalProfile>>);
  vi.mocked(listBotanicalNativeRanges).mockResolvedValue([]);
  vi.mocked(listGeographicPlaces).mockResolvedValue([
    {
      id: "georgia",
      name: "Georgia",
      display_path: "Asia / Georgia",
      retired_at: null,
    },
  ] as Awaited<ReturnType<typeof listGeographicPlaces>>);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const identity = {
  id: "identity",
  scientific_name: "Ocimum basilicum",
  display_label: "Ocimum basilicum",
  cultivar_name: "Genovese",
  common_names: [],
} as unknown as BotanicalIdentityResponse;

function open(props: Partial<Parameters<typeof IdentityEditor>[0]> = {}) {
  const onSaved = vi.fn(() => Promise.resolve());
  const onEditStateChange = vi.fn();
  render(
    <AuthContext.Provider value={auth}>
      <IdentityEditor
        identity={identity}
        csrfToken="csrf"
        initialPart="identity"
        onSaved={onSaved}
        onClose={vi.fn()}
        onEditStateChange={onEditStateChange}
        {...props}
      />
    </AuthContext.Provider>,
  );
  return { onSaved, onEditStateChange, user: userEvent.setup() };
}

const part = (name: RegExp) => screen.getByRole("button", { name });

test("shows one part at a time, keeps unsaved values and marks where they are", async () => {
  const { onEditStateChange, user } = open();
  expect(part(/^Identity/)).toHaveAttribute("aria-current", "true");
  await user.type(screen.getByLabelText("Cultivar"), " compact");
  expect(part(/^Identity Unsaved$/)).toBeVisible();
  expect(onEditStateChange).toHaveBeenLastCalledWith(true, false);

  await user.click(part(/^Reference/));
  const description = await screen.findByLabelText("Description");
  expect(description).toBeVisible();
  expect(screen.getByLabelText("Cultivar")).not.toBeVisible();
  await user.type(description, " Tender.");
  expect(part(/^Reference Unsaved$/)).toBeVisible();

  await user.click(part(/^Identity/));
  expect(screen.getByLabelText("Cultivar")).toHaveValue("Genovese compact");
  await user.click(
    screen.getByRole("button", { name: "Reset identity changes" }),
  );
  expect(part(/^Identity$/)).toBeVisible();
  expect(part(/^Reference Unsaved$/)).toBeVisible();
});

test("opens at the asked part and takes focus there", async () => {
  open({ initialPart: "native-range" });
  expect(part(/^Native range$/)).toHaveAttribute("aria-current", "true");
  await waitFor(() => {
    expect(screen.getByRole("dialog")).toContainElement(
      document.activeElement as HTMLElement,
    );
  });
});

test("a suggested spelling is an unsaved change until it is saved", async () => {
  const { onSaved, user } = open({
    suggestion: { scientific_name: "Ocimum × africanum", cultivar_name: null },
  });
  expect(screen.getByLabelText("Scientific name")).toHaveValue(
    "Ocimum × africanum",
  );
  expect(screen.getByLabelText("Cultivar")).toHaveValue("");
  expect(part(/^Identity Unsaved$/)).toBeVisible();
  const updated = {
    ...identity,
    scientific_name: "Ocimum × africanum",
    cultivar_name: null,
  };
  vi.mocked(updateBotanicalIdentity).mockResolvedValue(updated);
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => {
    expect(onSaved).toHaveBeenCalledWith(updated);
  });
  expect(await screen.findByText("Botanical identity saved.")).toBeVisible();
});

test("every refused name is shown at its field, a blank one before any request", async () => {
  const { user } = open();
  const name = screen.getByLabelText("Scientific name");
  await user.clear(name);
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await expectInvalidField(name, "Enter a value.");
  expect(updateBotanicalIdentity).not.toHaveBeenCalled();

  vi.mocked(updateBotanicalIdentity).mockRejectedValueOnce(
    new ApiError(422, null, {
      detail: [
        {
          loc: ["body", "trade_name"],
          msg: "Value error, Value must not contain control characters",
          type: "value_error",
        },
        {
          loc: ["body", "common_names", 0, "name"],
          msg: "Value error, Value must not be blank",
          type: "value_error",
        },
      ],
    }),
  );
  await user.type(name, "Ocimum");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await expectInvalidField(
    screen.getByLabelText("Trade name"),
    "Value must not contain control characters",
  );
  await expectInvalidField(
    screen.getByLabelText("Common name"),
    "Value must not be blank",
    { focused: false },
  );

  vi.mocked(updateBotanicalIdentity).mockRejectedValueOnce(
    new ApiError(422, null, { detail: "Read-only collection" }),
  );
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  const top = await screen.findByText("Read-only collection");
  await waitFor(() => {
    expect(top.closest(".form-layout__summary")).toHaveFocus();
  });

  vi.mocked(updateBotanicalIdentity).mockRejectedValueOnce(
    new ApiError(409, null, {
      detail: { code: "botanical_identity_conflict", message: "exists" },
    }),
  );
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await expectInvalidField(name, /Another botanical identity already uses/);
});

test("a native range needs a place and shows a refusal at the picker", async () => {
  const { user } = open({ initialPart: "native-range" });
  await user.click(
    await screen.findByRole("button", { name: "Manage native range" }),
  );
  await user.click(screen.getByRole("button", { name: "Add place" }));
  const place = screen.getByLabelText("Geographic place");
  await expectInvalidField(place, "Enter a value.");
  expect(addBotanicalNativeRange).not.toHaveBeenCalled();

  vi.mocked(addBotanicalNativeRange).mockRejectedValueOnce(
    new ApiError(409, null, {
      detail: { code: "botanical_native_range_exists", message: "exists" },
    }),
  );
  await user.type(place, "Georgia");
  await user.click(await screen.findByRole("option", { name: /Georgia/ }));
  await user.click(screen.getByRole("button", { name: "Add place" }));
  await expectInvalidField(place, /That geographic place is already/i);
});
