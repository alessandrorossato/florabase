import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { CommonNamesLanguagePanel } from "./CommonNamesLanguagePanel";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("CommonNamesLanguagePanel", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("previews unlabelled count and assigns chosen language in one click", async () => {
    const user = userEvent.setup();
    const acquired = await acquireTestAuth({
      session: {
        display_name: "Owner",
        canonical_origin: "https://flora.example",
      },
      csrfToken: "csrf-test-token",
    });

    let previewCalls = 0;
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input, init) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (
          url.endsWith("/api/v1/botanical-identities/common-names/unlabelled")
        ) {
          previewCalls += 1;
          return Promise.resolve(
            jsonResponse(
              previewCalls === 1
                ? { unlabelled_count: 3, affected_identities: 2 }
                : { unlabelled_count: 0, affected_identities: 0 },
            ),
          );
        }
        if (
          url.endsWith(
            "/api/v1/botanical-identities/common-names/unlabelled/assign-language",
          ) &&
          init?.method === "POST"
        ) {
          expect(
            JSON.parse(typeof init.body === "string" ? init.body : ""),
          ).toEqual({ language: "it" });
          return Promise.resolve(
            jsonResponse({
              language: "it",
              updated_count: 3,
              deduplicated_count: 0,
              affected_identities: 2,
            }),
          );
        }
        return Promise.resolve(jsonResponse({}, 404));
      });

    render(
      <AuthContext.Provider
        value={{ ...acquired.auth, sessionExpired: vi.fn() }}
      >
        <CommonNamesLanguagePanel />
      </AuthContext.Provider>,
    );

    await user.click(
      screen.getByRole("button", {
        name: "Preview unlabelled common names",
      }),
    );

    await screen.findByText(
      /3 unlabelled common names across 2 botanical identities/i,
    );

    await user.selectOptions(screen.getByLabelText("Language to assign"), "it");
    await user.click(
      screen.getByRole("button", {
        name: "Set language of unlabelled common names",
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Assigned IT to 3 common names.",
      );
    });
    await screen.findByText(
      "All common names already have a language assigned.",
    );
    expect(fetchMock).toHaveBeenCalled();
  });
});
