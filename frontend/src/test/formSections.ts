import { expect } from "vitest";
import { screen } from "@testing-library/react";

/** Forms show every section at once: a named region that must already be visible. */
export function expectFormSection(name: string) {
  expect(screen.getByRole("region", { name })).toBeVisible();
}
