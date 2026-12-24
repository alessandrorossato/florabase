import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { DeletedNotice } from "./DeletedNotice";
import { announceDeleted } from "./deletionMessage";
import { setRecordRoute } from "./recordNavigation";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "#/");
});

const go = (hash: string) => {
  act(() => {
    setRecordRoute(hash);
  });
};

test.each(["#/plants?q=basil", "#/dashboard"])(
  "a deletion is confirmed on %s, where the record closes to, until the person moves on",
  (landing) => {
    setRecordRoute("#/plants/one?tab=overview");
    render(<DeletedNotice />);
    expect(screen.getByTestId("deleted-notice")).toBeEmptyDOMElement();
    act(() => {
      announceDeleted("PL-1 deleted.");
    });
    go(landing);
    expect(screen.getByTestId("deleted-notice")).toHaveTextContent(
      "PL-1 deleted.",
    );
    // Filters change the address, not the page.
    go(`${landing.split("?")[0]}?q=fig`);
    expect(screen.getByTestId("deleted-notice")).toHaveTextContent(
      "PL-1 deleted.",
    );
    go("#/plants/two");
    expect(screen.getByTestId("deleted-notice")).toBeEmptyDOMElement();
    go(landing);
    expect(screen.getByTestId("deleted-notice")).toBeEmptyDOMElement();
  },
);

test("the message does not outlive the workspace", () => {
  const view = render(<DeletedNotice />);
  act(() => {
    announceDeleted("PL-1 deleted.");
  });
  view.unmount();
  render(<DeletedNotice />);
  expect(screen.getByTestId("deleted-notice")).toBeEmptyDOMElement();
});
