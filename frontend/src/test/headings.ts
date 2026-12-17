import { expect } from "vitest";

/** Visible heading levels in document order, hidden and dialog content excluded. */
export function headingLevels(root: ParentNode = document): number[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"),
  )
    .filter(
      (heading) =>
        !heading.closest(
          "[hidden], [aria-hidden='true'], dialog:not([open]), [inert]",
        ),
    )
    .map((heading) => Number(heading.tagName.slice(1)));
}

/** SHELL-A11Y-001 UX-44: one h1 first, and no level is skipped on the way down. */
export function expectHeadingOrder(
  root: ParentNode = document.querySelector("main") ?? document.body,
) {
  const levels = headingLevels(root);
  expect(levels[0]).toBe(1);
  expect(levels.filter((level) => level === 1)).toHaveLength(1);
  const skips = levels.filter(
    (level, index) => index > 0 && level > (levels[index - 1] ?? 0) + 1,
  );
  const outline = Array.from(
    root.querySelectorAll("h1, h2, h3, h4, h5, h6"),
  ).map(
    (heading) =>
      `${heading.tagName} ${heading.textContent} <${heading.className}>`,
  );
  expect({ outline, skips }).toEqual({ outline, skips: [] });
}
