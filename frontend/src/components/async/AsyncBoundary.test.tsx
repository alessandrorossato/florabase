import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ApiError } from "../../auth/api";
import { AuthContext, type AuthContextValue } from "../../auth/context";
import { acquireTestAuth } from "../../test/auth";
import { AnnouncerProvider } from "../announcer/AnnouncerProvider";
import { useAnnounce } from "../announcer/context";
import { AsyncBoundary } from "./AsyncBoundary";
import { Skeleton, SkeletonText } from "./Skeleton";
import { useAsyncResource } from "./useAsyncResource";

const sessionExpired = vi.fn();
let auth: AuthContextValue;
let reads: {
  key: string;
  give: (value: string) => void;
  fail: (error: Error) => void;
}[] = [];
beforeEach(async () => {
  auth = { ...(await acquireTestAuth()).auth, sessionExpired };
  reads = [];
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function Resource({ id }: { id: string }) {
  const { state, reload } = useAsyncResource({
    resourceKey: id,
    load: () =>
      new Promise<string>((give, fail) => {
        reads.push({ key: id, give, fail });
      }),
  });
  return (
    <main>
      <h1>Resource</h1>
      <button type="button" onClick={reload}>
        Read again
      </button>
      <AsyncBoundary
        state={state}
        onRetry={reload}
        loadingLabel="Loading resource…"
        skeleton={<SkeletonText />}
        errorMessage="Could not load."
      >
        {(value) => <p>{value}</p>}
      </AsyncBoundary>
    </main>
  );
}
const page = (id: string) => (
  <AuthContext.Provider value={auth}>
    <AnnouncerProvider>
      <Resource id={id} />
    </AnnouncerProvider>
  </AuthContext.Provider>
);
const settle = (change: () => void) =>
  act(async () => {
    change();
    await Promise.resolve();
  });

test("first load, refresh, failed refresh and recovery", async () => {
  const user = userEvent.setup();
  render(page("a"));
  expect(screen.getByRole("status")).toHaveTextContent("Loading resource…");
  await settle(() => {
    reads[0]?.give("Value 1");
  });
  expect(screen.getByText("Value 1")).toBeInTheDocument();
  expect(screen.queryByText("Loading resource…")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Read again" }));
  expect(screen.getByText("Value 1")).toBeInTheDocument();
  await settle(() => {
    reads[1]?.fail(new Error("down"));
  });
  expect(screen.getByText("Value 1")).toBeInTheDocument();
  const announcer = document.querySelector<HTMLElement>("[data-announcer]");
  await waitFor(() => {
    expect(announcer).toHaveTextContent(/may be out of date/);
  });

  // Retrying keeps the button, so the focus is not lost; success moves it to the heading.
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.getByRole("button", { name: "Retrying…" })).toHaveFocus();
  await settle(() => {
    reads[2]?.give("Value 2");
  });
  expect(screen.getByText("Value 2")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Retry/ })).toBeNull();
  expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
});

test("a new key drops the old value in the same render and ignores its late answer", async () => {
  const view = render(page("a"));
  await settle(() => {
    reads[0]?.give("Value of a");
  });
  view.rerender(page("b"));
  expect(screen.queryByText("Value of a")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("Loading resource…");
  view.rerender(page("c"));
  await settle(() => {
    reads.find((read) => read.key === "b")?.give("Value of b");
  });
  expect(screen.queryByText("Value of b")).toBeNull();
  await settle(() => {
    reads.find((read) => read.key === "c")?.give("Value of c");
  });
  expect(screen.getByText("Value of c")).toBeInTheDocument();
});

test("a first load that fails offers Retry; a 401 goes to the session flow", async () => {
  const user = userEvent.setup();
  render(page("a"));
  await settle(() => {
    reads[0]?.fail(new Error("down"));
  });
  expect(
    within(screen.getByRole("alert")).getByText("Could not load."),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  await settle(() => {
    reads[1]?.fail(new ApiError(401, "Expired"));
  });
  expect(sessionExpired).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("skeletons are hidden from assistive technology", () => {
  render(
    <Skeleton>
      <SkeletonText />
    </Skeleton>,
  );
  expect(document.querySelector(".ui-skeleton")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
});

test("the announcer region exists before any message and repeats an equal message", async () => {
  const user = userEvent.setup();
  function Speaker() {
    const announce = useAnnounce();
    return (
      <button
        type="button"
        onClick={() => {
          announce("Saved view removed");
        }}
      >
        Say
      </button>
    );
  }
  render(
    <AnnouncerProvider>
      <Speaker />
    </AnnouncerProvider>,
  );
  const region = document.querySelector("[data-announcer]");
  expect(region).toHaveAttribute("aria-live", "polite");
  expect(region).toBeEmptyDOMElement();
  const button = screen.getByRole("button", { name: "Say" });
  await user.click(button);
  await waitFor(() => {
    expect(region).toHaveTextContent("Saved view removed");
  });
  await user.click(button);
  expect(region).toBeEmptyDOMElement();
  await waitFor(() => {
    expect(region).toHaveTextContent("Saved view removed");
  });
});
