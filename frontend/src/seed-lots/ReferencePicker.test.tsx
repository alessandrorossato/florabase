import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

import { botanicalIdentityChoice } from "../botanical-identities/names";
import { TaskDialog } from "../components/TaskDialog";
import { ReferencePicker } from "./ReferencePicker";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("a stale blur callback cannot close a refocused picker", () => {
  vi.useFakeTimers();
  render(
    <>
      <ReferencePicker
        label="Botanical identity"
        choices={[]}
        value=""
        onChange={() => undefined}
        onCreate={() => undefined}
        createLabel="Create identity"
        openOnFocus
      />
      <input aria-label="Lot label" />
    </>,
  );

  const picker = screen.getByRole("combobox", {
    name: "Botanical identity",
  });
  fireEvent.focus(picker);
  expect(picker).toHaveAttribute("aria-expanded", "true");

  fireEvent.blur(picker);
  fireEvent.focus(picker);
  expect(picker).toHaveAttribute("aria-expanded", "true");

  act(() => {
    vi.runAllTimers();
  });
  expect(picker).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: "Create identity" })).toBeVisible();
});

test("focus can move from the input to a picker action", () => {
  vi.useFakeTimers();
  render(
    <ReferencePicker
      label="Botanical identity"
      choices={[]}
      value=""
      onChange={() => undefined}
      onCreate={() => undefined}
      createLabel="Create identity"
    />,
  );

  const picker = screen.getByRole("combobox", {
    name: "Botanical identity",
  });
  fireEvent.click(picker);
  const create = screen.getByRole("button", { name: "Create identity" });
  fireEvent.blur(picker, { relatedTarget: create });
  fireEvent.focus(create);

  act(() => {
    vi.runAllTimers();
  });
  expect(picker).toHaveAttribute("aria-expanded", "true");
  expect(create).toBeVisible();
});

test("focus stays within the picker and closes after it leaves", () => {
  render(
    <>
      <ReferencePicker
        label="Botanical identity"
        choices={[{ id: "identity", label: "Passiflora edulis" }]}
        value=""
        onChange={() => undefined}
        onCreate={() => undefined}
        createLabel="Create identity"
      />
      <input aria-label="Lot label" />
    </>,
  );

  const picker = screen.getByRole("combobox", {
    name: "Botanical identity",
  });
  const outside = screen.getByRole("textbox", { name: "Lot label" });
  fireEvent.click(picker);
  const option = screen.getByRole("option", { name: "Passiflora edulis" });
  const create = screen.getByRole("button", { name: "Create identity" });
  expect(option.querySelector("button")).toBeNull();

  fireEvent.blur(picker, { relatedTarget: create });
  fireEvent.focus(create);
  expect(picker).toHaveAttribute("aria-expanded", "true");

  fireEvent.blur(create, { relatedTarget: outside });
  fireEvent.focus(outside);
  expect(picker).toHaveAttribute("aria-expanded", "false");
});

test("Escape closes the menu from an internal action", () => {
  render(
    <ReferencePicker
      label="Botanical identity"
      choices={[]}
      value=""
      onChange={() => undefined}
      onCreate={() => undefined}
      createLabel="Create identity"
    />,
  );

  const picker = screen.getByRole("combobox", {
    name: "Botanical identity",
  });
  fireEvent.click(picker);
  const create = screen.getByRole("button", { name: "Create identity" });
  fireEvent.keyDown(create, { key: "Escape" });

  expect(picker).toHaveFocus();
  expect(picker).toHaveAttribute("aria-expanded", "false");
});

test("required reference state remains exposed after selection; optional references stay optional", () => {
  const props = {
    label: "Botanical identity",
    choices: [{ id: "identity", label: "Passiflora edulis" }],
    onChange: () => undefined,
  };
  const { rerender } = render(<ReferencePicker {...props} value="" required />);
  expect(
    screen.getByRole("combobox", { name: "Botanical identity" }),
  ).toBeRequired();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  rerender(<ReferencePicker {...props} value="identity" required />);
  expect(
    screen.getByRole("combobox", { name: "Botanical identity" }),
  ).toHaveAttribute("aria-required", "true");
  expect(screen.getByLabelText("Botanical identity")).toHaveValue(
    "Passiflora edulis",
  );
  rerender(<ReferencePicker {...props} value="identity" />);
  expect(
    screen.getByRole("combobox", { name: "Botanical identity" }),
  ).not.toBeRequired();
});

test("listbox keyboard navigation selects a reference and preserves input focus and ARIA state", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <ReferencePicker
      label="Storage location"
      choices={[
        { id: "shelf", label: "Indoor shelf" },
        { id: "bed", label: "Garden bed" },
        { id: "frame", label: "Cold frame" },
      ]}
      value=""
      onChange={onChange}
    />,
  );
  const control = screen.getByRole("combobox", { name: "Storage location" });
  await user.click(control);
  const list = screen.getByRole("listbox");
  expect(control).toHaveAttribute("aria-controls", list.id);
  expect(control).toHaveAttribute("aria-expanded", "true");
  await user.keyboard("{ArrowDown}");
  expect(control).toHaveAttribute("aria-activedescendant", `${list.id}-bed`);
  await user.keyboard("{ArrowUp}");
  expect(control).toHaveAttribute("aria-activedescendant", `${list.id}-shelf`);
  await user.keyboard("{Enter}");
  expect(onChange).toHaveBeenCalledExactlyOnceWith("shelf");
  expect(control).toHaveFocus();
  expect(control).toHaveAttribute("aria-expanded", "false");
  expect(control).not.toHaveAttribute("aria-activedescendant");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
});

test("openOnFocus can defer the menu until an explicit click", async () => {
  const user = userEvent.setup();
  render(
    <ReferencePicker
      label="Storage location"
      choices={[{ id: "shelf", label: "Indoor shelf" }]}
      value=""
      onChange={() => undefined}
      openOnFocus={false}
    />,
  );
  const control = screen.getByRole("combobox", {
    name: "Storage location",
  });
  fireEvent.focus(control);
  expect(control).toHaveAttribute("aria-expanded", "false");
  await user.click(control);
  expect(control).toHaveAttribute("aria-expanded", "true");
});

test("controlled value changes keep the visible label aligned", async () => {
  const choices = [
    { id: "shelf", label: "Indoor shelf" },
    { id: "bed", label: "Garden bed" },
  ];
  const { rerender } = render(
    <ReferencePicker
      label="Storage location"
      choices={choices}
      value=""
      onChange={() => undefined}
    />,
  );
  const control = screen.getByRole("combobox", {
    name: "Storage location",
  });

  rerender(
    <ReferencePicker
      label="Storage location"
      choices={choices}
      value="shelf"
      onChange={() => undefined}
    />,
  );
  expect(control).toHaveValue("Indoor shelf");

  rerender(
    <ReferencePicker
      label="Storage location"
      choices={choices}
      value="bed"
      onChange={() => undefined}
    />,
  );
  expect(control).toHaveValue("Garden bed");

  rerender(
    <ReferencePicker
      label="Storage location"
      choices={choices}
      value=""
      onChange={() => undefined}
    />,
  );
  await waitFor(() => {
    expect(control).toHaveValue("");
  });
});

test("choices arriving after a controlled value populate the picker without clearing it", () => {
  const { rerender } = render(
    <ReferencePicker
      label="Supplier"
      choices={[]}
      value="supplier"
      onChange={() => undefined}
    />,
  );
  const control = screen.getByRole("combobox", { name: "Supplier" });
  expect(control).toHaveValue("");
  rerender(
    <ReferencePicker
      label="Supplier"
      choices={[{ id: "supplier", label: "Nursery" }]}
      value="supplier"
      onChange={() => undefined}
    />,
  );
  expect(control).toHaveValue("Nursery");
});

test("a re-rendered choices array preserves a typed query with an empty value", async () => {
  const user = userEvent.setup();
  const { rerender } = render(
    <ReferencePicker
      label="Supplier"
      choices={[{ id: "supplier", label: "Nursery" }]}
      value=""
      onChange={() => undefined}
    />,
  );
  const control = screen.getByRole("combobox", { name: "Supplier" });
  await user.click(control);
  await user.type(control, "Nur");
  expect(control).toHaveValue("Nur");
  rerender(
    <ReferencePicker
      label="Supplier"
      choices={[
        { id: "supplier", label: "Nursery" },
        { id: "seller", label: "Seller" },
      ]}
      value=""
      onChange={() => undefined}
    />,
  );
  await waitFor(() => {
    expect(control).toHaveValue("Nur");
  });
});

test("Escape dismisses an open picker before its enclosing task and option selection restores focus", async () => {
  const user = userEvent.setup();
  const outerEscape = vi.fn();
  const change = vi.fn();
  render(
    <div onKeyDown={outerEscape}>
      <ReferencePicker
        label="Supplier"
        choices={[{ id: "supplier", label: "Garden exchange" }]}
        value=""
        onChange={change}
      />
    </div>,
  );
  const control = screen.getByRole("combobox", { name: "Supplier" });
  await user.click(control);
  await user.keyboard("{Escape}");
  expect(control).toHaveAttribute("aria-expanded", "false");
  expect(control).toHaveFocus();
  expect(outerEscape).not.toHaveBeenCalled();
  await user.keyboard("{ArrowDown}");
  const option = screen.getByRole("option", { name: "Garden exchange" });
  expect(option.querySelector("button")).toBeNull();
  await user.click(option);
  expect(change).toHaveBeenCalledExactlyOnceWith("supplier");
  expect(control).toHaveFocus();
  expect(control).toHaveAttribute("aria-expanded", "false");
});

test("Escape and native cancel dismiss ReferencePicker before closing its parent TaskDialog", async () => {
  const user = userEvent.setup();
  const closeDialog = vi.fn();
  render(
    <TaskDialog title="Edit plant" onClose={closeDialog}>
      <ReferencePicker
        label="Botanical identity"
        choices={[{ id: "id-1", label: "Aloe vera" }]}
        value=""
        onChange={() => undefined}
      />
    </TaskDialog>,
  );

  const control = screen.getByRole("combobox", { name: "Botanical identity" });
  await user.click(control);
  expect(control).toHaveAttribute("aria-expanded", "true");

  // First Escape closes only the picker layer and keeps focus on the combobox.
  await user.keyboard("{Escape}");
  expect(control).toHaveAttribute("aria-expanded", "false");
  expect(control).toHaveFocus();
  expect(closeDialog).not.toHaveBeenCalled();

  // Reopen and simulate native dialog cancel event while the picker is open.
  await user.click(control);
  expect(control).toHaveAttribute("aria-expanded", "true");
  const dialog = document.querySelector("dialog");
  expect(dialog).not.toBeNull();
  const cancelEvent = new Event("cancel", { cancelable: true });
  act(() => {
    dialog?.dispatchEvent(cancelEvent);
  });
  expect(cancelEvent.defaultPrevented).toBe(true);
  expect(control).toHaveAttribute("aria-expanded", "false");
  expect(closeDialog).not.toHaveBeenCalled();

  // Next Escape with the picker closed dismisses the parent TaskDialog.
  await user.keyboard("{Escape}");
  expect(closeDialog).toHaveBeenCalledTimes(1);
});

test("focusing a picker does not auto-open it; typing, ArrowDown or click opens it (UX-22)", async () => {
  const user = userEvent.setup();
  render(
    <ReferencePicker
      label="Botanical identity"
      choices={[{ id: "id-1", label: "Aloe vera" }]}
      value=""
      onChange={() => undefined}
    />,
  );
  const control = screen.getByRole("combobox", { name: "Botanical identity" });
  act(() => {
    control.focus();
  });
  expect(control).toHaveFocus();
  expect(control).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

  await user.keyboard("{ArrowDown}");
  expect(control).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("listbox")).toBeVisible();

  await user.keyboard("{Escape}");
  expect(control).toHaveAttribute("aria-expanded", "false");

  await user.type(control, "Al");
  expect(control).toHaveAttribute("aria-expanded", "true");
});

test("listbox inside a dialog portals to the dialog and opens below unless viewport lacks room", async () => {
  const user = userEvent.setup();
  render(
    <TaskDialog title="Add order" onClose={() => undefined}>
      <div style={{ overflowY: "auto", height: "80px" }}>
        <ReferencePicker
          label="Supplier"
          choices={[
            { id: "sup-1", label: "Rare Seeds" },
            { id: "sup-2", label: "Local Nursery" },
          ]}
          value=""
          onChange={() => undefined}
        />
      </div>
    </TaskDialog>,
  );

  const dialog = screen.getByRole("dialog", { name: "Add order" });
  const control = within(dialog).getByRole("combobox", { name: "Supplier" });
  const rectSpy = vi.spyOn(control, "getBoundingClientRect").mockReturnValue({
    x: 40,
    y: 120,
    top: 120,
    bottom: 164,
    left: 40,
    right: 340,
    width: 300,
    height: 44,
    toJSON: () => ({}),
  });

  await user.click(control);
  const listbox = within(dialog).getByRole("listbox");
  const menu = listbox.closest(".reference-menu");
  expect(menu).not.toBeNull();
  expect(menu?.parentElement).toBe(dialog);
  expect(menu).toHaveAttribute("data-placement", "below");
  expect(listbox.querySelector("button")).toBeNull();

  // Move field near the bottom of the viewport so only above has room.
  rectSpy.mockReturnValue({
    x: 40,
    y: window.innerHeight - 60,
    top: window.innerHeight - 60,
    bottom: window.innerHeight - 16,
    left: 40,
    right: 340,
    width: 300,
    height: 44,
    toJSON: () => ({}),
  });
  fireEvent.scroll(window);
  await waitFor(() => {
    expect(menu).toHaveAttribute("data-placement", "above");
  });
  rectSpy.mockRestore();
});

test("botanical identity choices match common names accent- and case-insensitively and show preferred common name", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const choices = [
    botanicalIdentityChoice(
      {
        id: "id-citrus",
        display_label: "Citrus × limon",
        scientific_name: "Citrus × limon",
        common_name: "Lemon",
        common_names: [
          { name: "Lemon", language: "en", is_preferred: true },
          { name: "Limone", language: "it", is_preferred: true },
          { name: "Cédrat", language: "fr", is_preferred: false },
        ],
      },
      "en",
    ),
    botanicalIdentityChoice(
      {
        id: "id-ficus",
        display_label: "Ficus carica",
        scientific_name: "Ficus carica",
        common_name: "Common fig",
        common_names: [
          { name: "Common fig", language: "en", is_preferred: true },
        ],
      },
      "en",
    ),
  ];

  render(
    <ReferencePicker
      label="Botanical identity"
      choices={choices}
      value=""
      onChange={onChange}
    />,
  );
  const control = screen.getByRole("combobox", { name: "Botanical identity" });
  await user.click(control);
  await user.type(control, "cedrat");

  const options = screen.getAllByRole("option");
  expect(options).toHaveLength(1);
  expect(options[0]).toHaveTextContent("Citrus × limon");
  expect(options[0]).toHaveTextContent("Lemon");

  await user.click(options[0]);
  expect(onChange).toHaveBeenLastCalledWith("id-citrus");
});

test("menu placement uses the visual viewport offset, not only its height", async () => {
  const user = userEvent.setup();
  const viewport = Object.assign(new EventTarget(), {
    offsetTop: 300,
    offsetLeft: 20,
    height: 400,
    width: 360,
  });
  const savedViewport = Object.getOwnPropertyDescriptor(
    window,
    "visualViewport",
  );
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: viewport,
  });
  try {
    render(
      <ReferencePicker
        label="Supplier"
        choices={[{ id: "sup-1", label: "Rare Seeds" }]}
        value=""
        onChange={() => undefined}
      />,
    );
    const control = screen.getByRole("combobox", { name: "Supplier" });
    // Visible area is y 300..700; a field at 320..364 has room below it.
    vi.spyOn(control, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 320,
      top: 320,
      bottom: 364,
      left: 0,
      right: 300,
      width: 300,
      height: 44,
      toJSON: () => ({}),
    });

    await user.click(control);
    const menu = screen.getByRole("listbox").closest(".reference-menu");
    expect(menu).toHaveAttribute("data-placement", "below");
    expect(menu).toHaveStyle({ top: "368px", left: "28px" });
  } finally {
    if (savedViewport)
      Object.defineProperty(window, "visualViewport", savedViewport);
    else Reflect.deleteProperty(window, "visualViewport");
  }
});

test("typing that changes the result count keeps the popover open", async () => {
  const user = userEvent.setup();
  const proto = HTMLElement.prototype;
  const openPopovers = new WeakSet<Element>();
  const showPopover = vi.fn(function (this: HTMLElement) {
    openPopovers.add(this);
  });
  const hidePopover = vi.fn(function (this: HTMLElement) {
    openPopovers.delete(this);
  });
  const originalMatches = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "matches",
  )?.value as (this: Element, selector: string) => boolean;
  const saved = {
    showPopover: Object.getOwnPropertyDescriptor(proto, "showPopover"),
    hidePopover: Object.getOwnPropertyDescriptor(proto, "hidePopover"),
  };
  Object.assign(proto, { showPopover, hidePopover });
  const matchesSpy = vi
    .spyOn(Element.prototype, "matches")
    .mockImplementation(function (this: Element, selector: string) {
      if (selector === ":popover-open") return openPopovers.has(this);
      return originalMatches.call(this, selector);
    });
  try {
    render(
      <ReferencePicker
        label="Supplier"
        choices={[
          { id: "sup-1", label: "Rare Seeds" },
          { id: "sup-2", label: "Local Nursery" },
        ]}
        value=""
        onChange={() => undefined}
      />,
    );
    const control = screen.getByRole("combobox", { name: "Supplier" });
    await user.click(control);
    expect(showPopover).toHaveBeenCalledTimes(1);

    await user.type(control, "rare");
    // jsdom hides [popover] content from role queries; count options directly.
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(1);
    await user.clear(control);
    await user.type(control, "zzz");
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);

    expect(hidePopover).not.toHaveBeenCalled();
    expect(showPopover).toHaveBeenCalledTimes(1);
  } finally {
    matchesSpy.mockRestore();
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(proto, key, descriptor);
      else Reflect.deleteProperty(proto, key);
    }
  }
});
