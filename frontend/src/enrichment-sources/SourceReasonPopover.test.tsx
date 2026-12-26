import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { acquireTestAuth } from "../test/auth";
import { SourceReasonPopover } from "./SourceReasonPopover";

afterEach(cleanup);

it.each([
  [false, "#/identities/id-1?tab=edit&part=native-range&review=wcvp"],
  [true, "#/identities/id-1?tab=native-range"],
])(
  "leads to the Kew name choice (read only: %s)",
  async (readOnly, address) => {
    const { auth } = await acquireTestAuth({ csrfToken: "csrf" });
    render(
      <SourceReasonPopover
        identityId="id-1"
        sourceKey="wcvp"
        cell={{
          status: "needs_review",
          reason_code: "homonym_ambiguity",
          reason: null,
          checked_at: null,
          excluded: false,
          pending: false,
        }}
        checkedText=""
        readOnly={readOnly}
        csrfToken="csrf"
        capability={auth.capability}
        onRetried={vi.fn()}
      />,
    );
    await userEvent.setup().click(screen.getByRole("button"));
    expect(
      await screen.findByRole("link", { name: "Choose the Kew name" }),
    ).toHaveAttribute("href", address);
    expect(
      screen.getByText(/Kew lists this name more than once/),
    ).toBeVisible();
  },
);
