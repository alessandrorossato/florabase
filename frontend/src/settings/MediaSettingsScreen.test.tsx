import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";

import { MediaSettingsScreen } from "./MediaSettingsScreen";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

test("explains that external images are always stored locally with no licence or toggle inputs", () => {
  render(<MediaSettingsScreen />);
  expect(screen.getByRole("heading", { name: "Media" })).toBeVisible();
  expect(
    screen.getByText(/External image URLs are always downloaded and stored/),
  ).toBeVisible();
  expect(
    screen.getByText(/remains visible read-only in media details/),
  ).toBeVisible();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/attribution/i)).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/licence/i)).not.toBeInTheDocument();
});

test("the per-device photo size defaults to Standard and is remembered", async () => {
  const user = userEvent.setup();
  render(<MediaSettingsScreen />);
  expect(screen.getByRole("heading", { name: "This device" })).toBeVisible();
  const select = screen.getByRole("combobox", {
    name: "Photo size when taking or adding photos",
  });
  expect(select).toHaveValue("standard");
  await user.selectOptions(select, "Small (1600 px)");
  expect(window.localStorage.getItem("florabase.photoSize")).toBe("small");
  cleanup();
  render(<MediaSettingsScreen />);
  expect(
    screen.getByRole("combobox", {
      name: "Photo size when taking or adding photos",
    }),
  ).toHaveValue("small");
});
