import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { DeletedNotice } from "./DeletedNotice";
import { announceDeleted } from "./deletionMessage";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "#/");
});

function open() {
  const view = render(<DeletedNotice address="" />);
  const go = (address: string) => {
    window.history.replaceState(null, "", address);
    view.rerender(<DeletedNotice address={address} />);
  };
  const remove = (from: string) => {
    act(() => {
      announceDeleted("PL-1 deleted.", from);
    });
  };
  return { ...view, go, remove };
}
const notice = () => screen.getByTestId("deleted-notice");

test("a deletion is confirmed on the page the record closes to, until the person moves on", () => {
  const { go, remove } = open();
  go("#/plants/one?tab=overview");
  expect(notice()).toBeEmptyDOMElement();
  remove("#/plants/one");
  go("#/plants");
  expect(notice()).toHaveTextContent("PL-1 deleted.");
  // Filters change the address, not the page.
  go("#/plants?q=fig");
  expect(notice()).toHaveTextContent("PL-1 deleted.");
  go("#/plants/two");
  expect(notice()).toBeEmptyDOMElement();
  go("#/plants");
  expect(notice()).toBeEmptyDOMElement();
});

test("a delete that ends after the person went back still goes away on the next page", () => {
  const { go, remove } = open();
  go("#/plants/one");
  go("#/plants");
  remove("#/plants/one");
  expect(notice()).toHaveTextContent("PL-1 deleted.");
  go("#/sowings");
  expect(notice()).toBeEmptyDOMElement();
});

test("the message does not outlive the workspace", () => {
  const { remove, unmount } = open();
  remove("#/plants/one");
  unmount();
  render(<DeletedNotice address="" />);
  expect(notice()).toBeEmptyDOMElement();
});
