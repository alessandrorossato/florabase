import { useEffect, useState } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../../auth/context";
import { FormSections } from "../FormSections";
import { CreationReversal } from "../../propagation/CreationReversal";
import { PartialDateField } from "../../seed-lots/PartialDateField";
import { ReferencePicker } from "../../seed-lots/ReferencePicker";
import { acquireTestAuth } from "../../test/auth";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("KPI-NO-REMOUNT-001: explicit record-change resets without remounting", () => {
  it("resets FormSections active panel, PartialDateField incomplete draft, and ReferencePicker query without remounting", async () => {
    const formMounts = vi.fn();

    function TrackedHarness({ recordKey }: { recordKey: string }) {
      const [identityId, setIdentityId] = useState("");
      useEffect(() => {
        formMounts();
      }, []);
      return (
        <FormSections
          resetKey={recordKey}
          mode="edit"
          submit={<button type="submit">Save</button>}
          cancel={<button type="button">Cancel</button>}
          panels={[
            {
              id: "first",
              label: "First",
              content: (
                <>
                  <ReferencePicker
                    label="Identity"
                    value={identityId}
                    onChange={setIdentityId}
                    choices={[
                      { id: "id-1", label: "Hoya bella" },
                      { id: "id-2", label: "Monstera deliciosa" },
                    ]}
                  />
                  <PartialDateField
                    id="entry-date"
                    label="Entry date"
                    value={null}
                    onChange={() => undefined}
                    disabled={false}
                  />
                </>
              ),
            },
            {
              id: "second",
              label: "Second",
              content: <p>Second section content</p>,
            },
          ]}
        />
      );
    }

    const user = userEvent.setup();
    const view = render(<TrackedHarness recordKey="record-a" />);
    expect(formMounts).toHaveBeenCalledTimes(1);

    // Dirty the picker query, create an incomplete date draft (emitted value stays null),
    // and switch to the second tab.
    const picker = screen.getByRole("combobox", { name: /Identity/i });
    await user.type(picker, "Monst");
    expect(picker).toHaveValue("Monst");

    await user.selectOptions(
      screen.getByLabelText("Entry date precision"),
      "day",
    );
    const yearInput = screen.getByLabelText("Year");
    await user.type(yearInput, "2024");
    expect(yearInput).toHaveValue(2024);

    await user.click(screen.getByRole("tab", { name: "Second" }));
    expect(screen.getByRole("tab", { name: "Second" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Switching recordKey resets panel, picker query, and incomplete date draft WITHOUT remounting.
    view.rerender(<TrackedHarness recordKey="record-b" />);
    expect(formMounts).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("tab", { name: "First" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("combobox", { name: /Identity/i })).toHaveValue("");
    expect(screen.getByLabelText("Entry date precision")).toHaveValue("");
  });

  it("closes an open CreationReversal dialog and clears eligibility when switching records without a remount key", async () => {
    const auth: AuthContextValue = (
      await acquireTestAuth({ csrfToken: "csrf" })
    ).auth;
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            status: "safe",
            reasons: [],
            retained_observation_ids: [],
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      ),
    );

    const user = userEvent.setup();
    const view = render(
      <AuthContext.Provider value={auth}>
        <CreationReversal
          kind="plant"
          id="plant-a"
          lifecycle="active"
          revision="v1"
          onReversed={() => undefined}
        />
      </AuthContext.Provider>,
    );

    await user.click(screen.getByRole("button", { name: /Undo creation/i }));
    expect(await screen.findByRole("dialog")).toBeVisible();

    // Switching to plant-b without changing key closes the open dialog.
    view.rerender(
      <AuthContext.Provider value={auth}>
        <CreationReversal
          kind="plant"
          id="plant-b"
          lifecycle="active"
          revision="v1"
          onReversed={() => undefined}
        />
      </AuthContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});
