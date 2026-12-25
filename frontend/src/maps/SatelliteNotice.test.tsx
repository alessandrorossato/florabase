import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { SatelliteNotice } from "./SatelliteNotice";

afterEach(cleanup);

test("says nothing while the images load", () => {
  render(<SatelliteNotice status="ok" onRetry={vi.fn()} />);
  expect(screen.queryByRole("status")).toBeNull();
});

test("offers a retry when the images are not available", async () => {
  const retry = vi.fn();
  render(<SatelliteNotice status="unavailable" onRetry={retry} />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Satellite images are not available right now.",
  );
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledOnce();
});

test("explains the plain map when the person is closer than the imagery goes", () => {
  render(<SatelliteNotice status="zoomed-in" onRetry={vi.fn()} />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Satellite images do not go this close. Zoom out to see them.",
  );
  expect(screen.queryByRole("button")).toBeNull();
});
