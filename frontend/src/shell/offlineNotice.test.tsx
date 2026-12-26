import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { AnnouncerContext } from "../components/announcer/context";
import { acquireTestAuth } from "../test/auth";
import { OfflineNotice } from "./OfflineReading";

vi.mock("../cache/offlineCopies", () => ({
  useOfflineCopies: () => ({
    oldest: new Date(2026, 11, 20, 9, 30).getTime(),
    missing: false,
  }),
}));
afterEach(cleanup);

it("is read out when the connection goes, not once more when it is back", async () => {
  const { auth } = await acquireTestAuth();
  const announce = vi.fn();
  const notice = (value: AuthContextValue) => (
    <AnnouncerContext value={announce}>
      <AuthContext value={value}>
        <OfflineNotice onRetry={() => undefined} />
      </AuthContext>
    </AnnouncerContext>
  );
  const offline = {
    ...auth,
    state: { ...auth.state, status: "offline" },
  } as unknown as AuthContextValue;
  const { rerender } = render(notice(offline));
  expect(announce).toHaveBeenCalledOnce();
  rerender(notice(auth));
  expect(screen.getByText(/^Offline copy from/)).toBeVisible();
  expect(announce).toHaveBeenCalledOnce();
  rerender(notice(offline));
  expect(announce).toHaveBeenCalledTimes(2);
});
