import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const sources = import.meta.glob<string>("../**/*.{ts,tsx}", {
  eager: true,
  import: "default",
  query: "?raw",
});

/** Every address of the generated API declarations, in parts. */
const known = Array.from(
  readFileSync("src/api/schema.d.ts", "utf8").matchAll(
    /^ {4}"\/api\/v1\/([^"]+)": \{/gm,
  ),
  ([, path = ""]) => path.split("/"),
);

/** `written` can be the start of an address; `*` stands for what a template fills in. */
function exists(written: string): boolean {
  const parts = written.replace(/\/$/, "").split("/");
  return known.some(
    (path) =>
      parts.length <= path.length &&
      parts.every(
        (part, index) =>
          part === "*" || part === path[index] || path[index]?.startsWith("{"),
      ),
  );
}

it("every API address written in the app exists in the backend", () => {
  expect(known.length).toBeGreaterThan(200);
  expect(exists("botanical-identities/*/taxonomy/link")).toBe(true);
  expect(exists("botanical-identities/*/taxonomy-link")).toBe(false);

  const missing = Object.entries(sources)
    .filter(([file]) => !/\.test\.|schema\.d\.ts$/.test(file))
    .flatMap(([file, text]) =>
      Array.from(
        text
          .replace(/\$\{[^{}]*\}/g, "*")
          .matchAll(/["'`]\/api\/v1\/([\w*/-]+)/g),
        // A template right after a word is a query string.
        ([, path = ""]) => ({ file, path: path.replace(/(\w)\*$/, "$1") }),
      ),
    )
    .filter(({ path }) => !exists(path));
  expect(missing).toEqual([]);
});
