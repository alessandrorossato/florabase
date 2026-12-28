import { expect, it } from "vitest";

import { readCollection } from "./contents";

async function askedPaths(hasRoutines: boolean): Promise<string[]> {
  const asked: string[] = [];
  await readCollection(
    (path) => {
      asked.push(path.split("?")[0]);
      return Promise.resolve(
        path.includes("/offline/details")
          ? { items: [], next_after: null }
          : [],
      );
    },
    () => Promise.resolve(),
    "2026-12-27",
    hasRoutines,
  );
  return asked;
}

it("asks for the routines only when the server has them", async () => {
  expect(await askedPaths(true)).toContain("/api/v1/schedule/routines");

  const older = await askedPaths(false);
  expect(older).not.toContain("/api/v1/schedule/routines");
  expect(older).toContain("/api/v1/schedule");
});
