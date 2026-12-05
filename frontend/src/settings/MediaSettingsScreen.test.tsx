import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { MediaSettingsScreen } from "./MediaSettingsScreen";

afterEach(() => {
  cleanup();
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
