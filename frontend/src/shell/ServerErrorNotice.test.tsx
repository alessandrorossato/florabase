import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError, getSession } from "../auth/api";
import { ErrorState } from "../components/WorkspaceUI";
import { ServerErrorNotice } from "./ServerErrorNotice";
import { extractRequestId } from "./serverErrorNotice";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ServerErrorNotice and request ID capture", () => {
  it("extracts X-Request-ID from headers with body.request_id fallback", () => {
    expect(
      extractRequestId(new Headers({ "X-Request-ID": "req-header-12345" }), {
        request_id: "req-body-99999",
      }),
    ).toBe("req-header-12345");
    expect(
      extractRequestId(new Headers(), { request_id: "req-body-99999" }),
    ).toBe("req-body-99999");
    expect(extractRequestId(new Headers(), undefined)).toBeNull();
  });

  it("captures X-Request-ID on ApiError, displays the error reference on 5xx, and copies it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          detail: "Internal server error",
          request_id: "019c0000-0000-7000-8000-000000000001",
        }),
        {
          status: 500,
          headers: {
            "Content-Type": "application/json",
            "X-Request-ID": "019c0000-0000-7000-8000-000000000001",
          },
        },
      ),
    );

    render(<ServerErrorNotice />);
    expect(screen.queryByRole("alert")).toBeNull();

    let caught: unknown;
    await act(async () => {
      try {
        await getSession();
      } catch (error) {
        caught = error;
      }
    });

    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).status).toBe(500);
    expect((caught as ApiError).requestId).toBe(
      "019c0000-0000-7000-8000-000000000001",
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Error reference: 019c0000-0000-7000-8000-000000000001",
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy reference" }));
    expect(writeText).toHaveBeenCalledWith(
      "019c0000-0000-7000-8000-000000000001",
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Copied" }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders inline ErrorState request reference when provided", () => {
    const retry = vi.fn();
    render(
      <ErrorState onRetry={retry} requestId="req-inline-12345">
        Could not load records.
      </ErrorState>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Error reference: req-inline-12345",
    );
    expect(
      screen.getByRole("button", { name: "Copy reference" }),
    ).toBeEnabled();
  });
});
