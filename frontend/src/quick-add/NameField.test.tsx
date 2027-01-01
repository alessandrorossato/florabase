import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { useState } from "react";
import { searchNames } from "../taxonomy/api";
import { ApiError, type ProtectedRequestCapability } from "../auth/api";
import type { BotanicalIdentityResponse } from "../botanical-identities/api";
import { QuickAddNameField, type NameChoice } from "./NameField";

vi.mock("../taxonomy/api", () => ({
  searchNames: vi.fn().mockResolvedValue([]),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const stubCapability = {} as ProtectedRequestCapability;

const citrusIdentity = {
  id: "id-citrus",
  scientific_name: "Citrus × limon",
  display_label: "Citrus × limon",
  common_name: "Lemon",
  common_names: [
    {
      id: "cn-1",
      name: "Lemon",
      language: "en",
      is_preferred: true,
      source: "manual",
    },
    {
      id: "cn-2",
      name: "Cédrat",
      language: "fr",
      is_preferred: false,
      source: "manual",
    },
  ],
} as unknown as BotanicalIdentityResponse;

function Harness({
  initialValue = "",
  onPicked,
}: {
  initialValue?: string;
  onPicked?: (choice: NameChoice) => void;
}) {
  const [value, setValue] = useState(initialValue);
  const [choice, setChoice] = useState<NameChoice>({ kind: "text" });
  return (
    <QuickAddNameField
      identities={[citrusIdentity]}
      capability={stubCapability}
      value={value}
      choice={choice}
      disabled={false}
      onChange={(nextValue, nextChoice) => {
        setValue(nextValue);
        setChoice(nextChoice);
        onPicked?.(nextChoice);
      }}
    />
  );
}

test("QuickAddNameField matches stored common names accent-insensitively and shows preferred common name", async () => {
  const user = userEvent.setup();
  const onPicked = vi.fn();
  render(<Harness onPicked={onPicked} />);

  const input = screen.getByRole("combobox", { name: "Scientific name" });
  await user.type(input, "cedrat");

  const option = screen.getByRole("option");
  expect(option).toHaveTextContent("Citrus × limon");
  expect(option).toHaveTextContent("Lemon");

  await user.click(option);
  expect(onPicked).toHaveBeenLastCalledWith({
    kind: "existing",
    identity: citrusIdentity,
  });
});

test("QuickAddNameField does not auto-open when focused on load (UX-22)", async () => {
  const user = userEvent.setup();
  render(<Harness initialValue="Citrus" />);

  const input = screen.getByRole("combobox", { name: "Scientific name" });
  act(() => {
    input.focus();
  });
  expect(input).toHaveFocus();
  expect(input).toHaveAttribute("aria-expanded", "false");

  await user.keyboard("{ArrowDown}");
  expect(input).toHaveAttribute("aria-expanded", "true");
});

test("WFO downtime keeps the typed name and local matches available", async () => {
  vi.mocked(searchNames).mockRejectedValueOnce(
    new ApiError(
      503,
      null,
      {
        detail: { code: "taxonomy_preparing", message: "Preparing" },
      },
      "req-quick",
    ),
  );
  render(<Harness initialValue="Citrus" />);
  expect(await screen.findByText("req-quick")).toBeVisible();
  expect(screen.getByRole("combobox", { name: "Scientific name" })).toHaveValue(
    "Citrus",
  );
  expect(
    screen.getByRole("link", { name: "Open Data sources" }),
  ).toHaveAttribute("href", "#/data-sources");
});
