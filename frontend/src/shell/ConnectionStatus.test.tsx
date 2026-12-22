import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

import { AnnouncerProvider } from "../components/announcer/AnnouncerProvider";
import {
  FieldOutboxContext,
  type OutboxContextValue,
} from "../field-capture/outbox/context";
import { ConnectionStatus, type Connection } from "./ConnectionStatus";
import { useServerReachable } from "./useServerReachable";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const well: Connection = { problem: null, checking: false, onRetry: vi.fn() };
const follow = vi.fn();
function view(
  connection: Connection,
  outbox: { waitingCount?: number; flushing?: boolean } = {},
) {
  return (
    <AnnouncerProvider>
      <FieldOutboxContext.Provider
        value={
          {
            waitingCount: 0,
            flushing: false,
            pausedForAuth: false,
            ...outbox,
          } as OutboxContextValue
        }
      >
        <ConnectionStatus connection={connection} follow={follow} />
      </FieldOutboxContext.Provider>
    </AnnouncerProvider>
  );
}

test("nothing is drawn while the server answers and nothing waits", () => {
  render(view(well));
  expect(screen.queryByRole("button")).toBeNull();
});

test("offline is said once, explains itself, and keeps Retry connection and the outbox at hand", async () => {
  const user = userEvent.setup();
  const onRetry = vi.fn();
  const rendered = render(view(well));
  rendered.rerender(
    view({ problem: "limited", checking: false, onRetry }, { waitingCount: 2 }),
  );
  const button = screen.getByRole("button", { name: "Offline" });
  expect(button).toHaveAttribute("aria-expanded", "false");
  await waitFor(() => {
    expect(document.querySelector("[data-announcer]")).toHaveTextContent(
      /Offline mode/,
    );
  });
  await user.click(button);
  expect(screen.getByRole("group", { name: "Connection" })).toHaveTextContent(
    /Offline mode/,
  );
  expect(
    screen.getByRole("link", { name: "Waiting to send (2)" }),
  ).toHaveAttribute("href", "#/field-capture/outbox");
  await user.click(screen.getByRole("button", { name: "Retry connection" }));
  expect(onRetry).toHaveBeenCalledOnce();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("group", { name: "Connection" })).toBeNull();
  expect(button).toHaveFocus();

  rendered.rerender(view(well));
  expect(screen.queryByRole("button")).toBeNull();
  await waitFor(() => {
    expect(document.querySelector("[data-announcer]")).toHaveTextContent(
      "Connected to Florabase again.",
    );
  });
});

test("captures waiting show their number, and sending shows as sending", () => {
  const rendered = render(view(well, { waitingCount: 3 }));
  expect(screen.getByRole("button", { name: "3 waiting" })).toBeVisible();
  rendered.rerender(view(well, { waitingCount: 3, flushing: true }));
  expect(screen.getByRole("button", { name: "Sending" })).toBeVisible();
});

test("the server is asked again when the network changes and every 30 s while it does not answer", async () => {
  vi.useFakeTimers();
  let up = true;
  const fetch = vi.fn(() =>
    up
      ? Promise.resolve(new Response("{}"))
      : Promise.reject(new TypeError("down")),
  );
  vi.stubGlobal("fetch", fetch);
  const { result } = renderHook(() => useServerReachable(true));
  const flush = (ms = 0) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  await flush(120_000);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(result.current.reachable).toBe(true);
  up = false;
  act(() => {
    window.dispatchEvent(new Event("offline"));
  });
  await flush();
  expect(result.current).toMatchObject({ reachable: false, checking: false });
  up = true;
  await flush(30_000);
  expect(result.current.reachable).toBe(true);
  const calls = fetch.mock.calls.length;
  await flush(120_000);
  expect(fetch).toHaveBeenCalledTimes(calls);
});
