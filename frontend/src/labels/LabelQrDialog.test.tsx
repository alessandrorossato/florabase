import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ApiError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { RecordActions } from "../components/detail/RecordHeader";
import { getApplicationSettings } from "../settings/api";
import { acquireTestAuth } from "../test/auth";
import { LabelQrDialog } from "./LabelQrDialog";

vi.mock("../settings/api", () => ({ getApplicationSettings: vi.fn() }));

const id = "01970000-0000-7000-8000-000000000001";
const harvestId = "01970000-0000-7000-8000-000000000002";
const sessionExpired = vi.fn();
let auth: AuthContextValue;

function settings(public_qr_base_url: string | null) {
  return { public_qr_base_url } as Awaited<
    ReturnType<typeof getApplicationSettings>
  >;
}
function show(props: Partial<Parameters<typeof LabelQrDialog>[0]> = {}) {
  const onClose = vi.fn();
  render(
    <AuthContext.Provider value={auth}>
      <LabelQrDialog
        kind="seed-lot"
        id={id}
        name="Basil 2026"
        onClose={onClose}
        {...props}
      />
    </AuthContext.Provider>,
  );
  return onClose;
}

beforeEach(async () => {
  auth = { ...(await acquireTestAuth()).auth, sessionExpired };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

test.each([
  ["seed-lot", undefined, `https://flora.example/#/seeds/${id}`],
  ["plant", undefined, `https://flora.example/#/plants/${id}`],
  ["plant-group", undefined, `https://flora.example/#/plant-groups/${id}`],
  [
    "stored-material",
    harvestId,
    `https://flora.example/#/harvests/${harvestId}?inventory=${id}`,
  ],
] as const)(
  "shows the label QR code of a %s",
  async (kind, harvest, destination) => {
    vi.mocked(getApplicationSettings).mockResolvedValue(
      settings("https://flora.example"),
    );
    show({ kind, harvestId: harvest });
    const code = await screen.findByRole("img", { name: /^QR to/ });
    expect(code.closest("[data-destination]")).toHaveAttribute(
      "data-destination",
      destination,
    );
    expect(screen.getByText("Basil 2026")).toBeVisible();
    expect(screen.getByRole("link", { name: "Print label" })).toHaveAttribute(
      "href",
      `#/labels?kind=${kind}&record=${id}`,
    );
  },
);

test("without a QR destination it links to the setting", async () => {
  vi.mocked(getApplicationSettings).mockResolvedValue(settings(null));
  const onClose = show();
  expect(
    await screen.findByRole("link", { name: "Set QR destination" }),
  ).toHaveAttribute("href", "#/labels?qr=edit");
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  screen.getByRole("button", { name: "Close" }).click();
  expect(onClose).toHaveBeenCalledOnce();
});

test("a failed load can be retried and an expired session signs out", async () => {
  const user = userEvent.setup();
  vi.mocked(getApplicationSettings)
    .mockRejectedValueOnce(new Error("offline"))
    .mockRejectedValueOnce(new ApiError(401));
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not load the QR code.",
  );
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  await vi.waitFor(() => {
    expect(sessionExpired).toHaveBeenCalledOnce();
  });
});

function Page() {
  const [open, setOpen] = useState(false);
  return (
    <AuthContext.Provider value={auth}>
      <RecordActions
        actions={[
          {
            id: "qr",
            label: "Show QR code",
            icon: "qr",
            quick: true,
            onSelect: () => {
              setOpen(true);
            },
          },
        ]}
      />
      {open && (
        <LabelQrDialog
          kind="plant"
          id={id}
          name="Basil"
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </AuthContext.Provider>
  );
}

test.each([
  ["wide screens show the button and the menu item", false],
  ["phones keep it in the Actions sheet", true],
])("%s", async (_, phone) => {
  const user = userEvent.setup();
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: phone && query === "(max-width: 48rem)",
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
  vi.mocked(getApplicationSettings).mockResolvedValue(
    settings("https://flora.example"),
  );
  render(<Page />);
  if (phone) {
    expect(
      screen.queryByRole("button", { name: "Show QR code" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Show QR code" }));
  } else {
    await user.click(screen.getByRole("button", { name: "Show QR code" }));
  }
  expect(await screen.findByRole("img", { name: /^QR to/ })).toBeVisible();
});
